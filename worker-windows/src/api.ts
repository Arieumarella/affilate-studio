import type { WorkerConfig } from './config';

export type WorkerStatusState =
  | 'OFFLINE'
  | 'IDLE_STANDBY'
  | 'STARTING'
  | 'RUNNING'
  | 'PAUSED_AUTH'
  | 'PAUSED_ERROR'
  | 'STOPPING';

export interface HeartbeatResponse {
  worker_id: string;
  status: WorkerStatusState;
  desired_action: 'START_BATCH' | 'RESUME' | 'STOP_GRACEFUL' | 'STOP_NOW' | null;
  max_jobs_per_run: number;
}

export interface ClaimedJob {
  id: number;
  content_item_id: number | null;
  keyword_id: number | null;
  job_type: 'research' | 'gemini_prompt' | 'flow_render' | 'upload';
  payload: Record<string, unknown>;
  attempts: number;
}

export interface RawCandidatePayload {
  platform: 'tiktok' | 'shopee';
  shop_name: string;
  title: string;
  category?: string;
  product_url: string;
  affiliate_url?: string;
  price?: number;
  commission_snapshot?: number;
  commission_pct: number;
  commission_xtra?: boolean;
  affiliate_active?: boolean;
  rating: number;
  review_count?: number;
  review_count_raw?: string;
  shop_rating?: number;
  shop_badge?: string;
  sold_total?: number;
  sold_total_raw?: string;
  sold_30d?: number;
  sold_30d_raw?: string;
  rank_position?: number;
  stock_ok?: boolean;
}

export interface RankedCandidateResult {
  rank: number;
  product_id: number;
  listing_id: number;
  platform: string;
  shop_name: string;
  title: string;
  product_url: string;
  affiliate_url: string | null;
  weighted_rating: number;
  velocity_per_day: number;
  velocity_source: string;
  selection_score: number;
  selection_reason: string;
}

export interface SubmitCandidatesResponse {
  keyword_id: number;
  ranked: RankedCandidateResult[];
  disqualified: Array<{
    input_index: number;
    title: string;
    product_url: string;
    reasons: string[];
  }>;
}

export interface ItemSceneContext {
  id: number;
  scene_no: number;
  mode: 'generate' | 'extend' | string;
  beat_summary_id: string | null;
  prompt_en: string | null;
  status: string;
  clip_local_path: string | null;
}

export interface ItemImageContext {
  id: number;
  slide_no: number;
  local_path: string;
  width: number | null;
  height: number | null;
  quality_score: number | null;
  is_selected?: boolean;
}

export interface ItemContextResponse {
  id: number;
  product_id: number;
  product_title: string;
  status: string;
  storyboard_input?: string | null;
  flow_project_url: string | null;
  primary_listing: {
    platform: string;
    shop_name: string | null;
  } | null;
  selected_image: ItemImageContext | null;
  images?: ItemImageContext[];
  scenes: ItemSceneContext[];
}

export class StudioApiClient {
  private readonly cfg: WorkerConfig;

  constructor(cfg: WorkerConfig) {
    this.cfg = cfg;
  }

  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = {
      Authorization: `Bearer ${this.cfg.workerToken}`,
    };
    if (this.cfg.cfAccessClientId && this.cfg.cfAccessClientSecret) {
      h['CF-Access-Client-Id'] = this.cfg.cfAccessClientId;
      h['CF-Access-Client-Secret'] = this.cfg.cfAccessClientSecret;
    }
    return h;
  }

  private headers(): Record<string, string> {
    return {
      ...this.authHeaders(),
      'Content-Type': 'application/json',
    };
  }

  private isRetryableStatus(status: number): boolean {
    return status === 429 || status === 502 || status === 503 || status === 504;
  }

  private isRetryableNetworkErr(err: unknown): boolean {
    const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
    return /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|UND_ERR|network|socket hang up/i.test(
      msg,
    );
  }

  private async fetchWithRetry(
    url: string,
    init: RequestInit,
    retries: number,
    label: string,
  ): Promise<Response> {
    const backoffs = [2000, 4000, 8000, 15000, 20000];
    let lastErr: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const resp = await fetch(url, init);
        if (resp.ok || !this.isRetryableStatus(resp.status) || attempt === retries) {
          return resp;
        }
        const delayMs = backoffs[Math.min(attempt, backoffs.length - 1)];
        console.warn(
          `[api] ${label} HTTP ${resp.status}. Coba ulang ${attempt + 1}/${retries} dalam ${Math.round(delayMs / 1000)}s...`,
        );
        await new Promise((r) => setTimeout(r, delayMs));
      } catch (err) {
        lastErr = err;
        if (!this.isRetryableNetworkErr(err) || attempt === retries) {
          throw err;
        }
        const delayMs = backoffs[Math.min(attempt, backoffs.length - 1)];
        const detail = err instanceof Error ? err.message : String(err);
        console.warn(
          `[api] ${label} gangguan jaringan (${detail}). Coba ulang ${attempt + 1}/${retries} dalam ${Math.round(delayMs / 1000)}s...`,
        );
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    throw lastErr ?? new Error(`${label} gagal setelah ${retries} percobaan ulang.`);
  }

  private async postJson<T>(
    endpoint: string,
    body: unknown,
    retries = 0,
  ): Promise<T> {
    const url = `${this.cfg.studioApiUrl}${endpoint}`;
    const resp = await this.fetchWithRetry(
      url,
      {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(body),
      },
      retries,
      `POST ${endpoint}`,
    );
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`POST ${endpoint} gagal (HTTP ${resp.status}): ${text}`);
    }
    return (await resp.json()) as T;
  }

  async getItemContext(itemId: number): Promise<ItemContextResponse> {
    const url = `${this.cfg.studioApiUrl}/api/worker/items/${itemId}/context`;
    const resp = await this.fetchWithRetry(
      url,
      {
        method: 'GET',
        headers: this.authHeaders(),
      },
      3,
      `GET item context #${itemId}`,
    );
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`GET item context #${itemId} gagal (HTTP ${resp.status}): ${text}`);
    }
    return (await resp.json()) as ItemContextResponse;
  }

  async getPerformanceSummary(): Promise<{ total_logs: number; prompt_context: string }> {
    const url = `${this.cfg.studioApiUrl}/api/worker/performance-summary`;
    try {
      const resp = await fetch(url, {
        method: 'GET',
        headers: this.authHeaders(),
      });
      if (!resp.ok) {
        return { total_logs: 0, prompt_context: '' };
      }
      const data = (await resp.json()) as {
        total_logs?: number;
        prompt_context?: string;
      };
      return {
        total_logs: Number(data.total_logs || 0),
        prompt_context: String(data.prompt_context || ''),
      };
    } catch {
      return { total_logs: 0, prompt_context: '' };
    }
  }

  async downloadRefImage(
    itemId: number,
    destPath: string,
    opts?: { imageId?: number; slide?: number },
  ): Promise<string> {
    const params = new URLSearchParams({ kind: 'ref' });
    if (opts?.imageId) params.set('image_id', String(opts.imageId));
    else if (opts?.slide) params.set('slide', String(opts.slide));
    const url = `${this.cfg.studioApiUrl}/api/worker/media/${itemId}?${params.toString()}`;
    const resp = await this.fetchWithRetry(
      url,
      {
        method: 'GET',
        headers: this.authHeaders(),
      },
      3,
      `GET ref media #${itemId}`,
    );
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(
        `Download foto referensi #${itemId} gagal (HTTP ${resp.status}): ${text}`,
      );
    }
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    const ext = ct.includes('png') ? '.png' : ct.includes('webp') ? '.webp' : '.jpg';
    const finalPath = destPath.endsWith(ext) ? destPath : `${destPath}${ext}`;
    const buf = Buffer.from(await resp.arrayBuffer());
    const fs = await import('node:fs');
    const path = await import('node:path');
    fs.mkdirSync(path.dirname(finalPath), { recursive: true });
    fs.writeFileSync(finalPath, buf);
    return finalPath;
  }

  /**
   * Downloads up to `maxRefs` real product reference photos (primary selected image first).
   * Falls back cleanly to single primary image when older STB ignores image_id/slide query params.
   */
  async downloadAllRefImages(
    itemId: number,
    images: ItemImageContext[] | undefined,
    destDir: string,
    maxRefs: number,
  ): Promise<string[]> {
    const path = await import('node:path');
    const limit = Math.max(1, maxRefs);
    const ordered = [...(images || [])].sort((a, b) => {
      if (Boolean(a.is_selected) !== Boolean(b.is_selected)) {
        return a.is_selected ? -1 : 1;
      }
      return a.slide_no - b.slide_no;
    });

    const out: string[] = [];
    for (const img of ordered.slice(0, limit)) {
      try {
        const dest = path.join(destDir, `ref_item_${itemId}_s${img.slide_no}`);
        const saved = await this.downloadRefImage(itemId, dest, { imageId: img.id });
        out.push(saved);
      } catch {
        // ignore individual slide download errors and keep remaining valid photos
      }
    }
    if (out.length === 0) {
      const single = await this.downloadRefImage(
        itemId,
        path.join(destDir, `ref_item_${itemId}`),
      );
      out.push(single);
    }
    return out;
  }

  heartbeat(params: {
    status: WorkerStatusState;
    current_job_id?: number | null;
    last_error_code?: string | null;
    last_error_msg?: string | null;
  }): Promise<HeartbeatResponse> {
    return this.postJson<HeartbeatResponse>('/api/worker/heartbeat', {
      worker_id: this.cfg.workerId,
      status: params.status,
      current_job_id: params.current_job_id ?? null,
      last_error_code: params.last_error_code ?? null,
      last_error_msg: params.last_error_msg ?? null,
    });
  }

  async claimJob(): Promise<ClaimedJob | null> {
    const res = await this.postJson<{ job: ClaimedJob | null }>(
      '/api/worker/claim',
      {
        worker_id: this.cfg.workerId,
      },
      2,
    );
    return res.job ?? null;
  }

  submitCandidates(
    keywordId: number,
    candidates: RawCandidatePayload[],
  ): Promise<SubmitCandidatesResponse> {
    return this.postJson<SubmitCandidatesResponse>(
      '/api/worker/candidates',
      {
        keyword_id: keywordId,
        worker_id: this.cfg.workerId,
        candidates,
      },
      3,
    );
  }

  completeJob(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    // Critical: retry transient Wi-Fi/Cloudflare drops so finished Flow renders aren't lost
    // and failed jobs don't get stuck LOCKED in STB SQLite.
    return this.postJson<Record<string, unknown>>(
      '/api/worker/complete',
      {
        worker_id: this.cfg.workerId,
        ...payload,
      },
      5,
    );
  }
}
