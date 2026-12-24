import type {
  AutoPickConfig,
  ContentItem,
  KeywordRow,
  ListCandidatesResponse,
  PerformanceListResponse,
  PerformanceLog,
  PerformancePlatform,
  WorkerAction,
  WorkerStatus,
} from './types';

const TOKEN_STORAGE_KEY = 'affiliate_studio_admin_token';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function getStoredToken(): string {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token: string): void {
  try {
    if (token.trim()) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token.trim());
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function apiFetch<T>(
  path: string,
  token: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(path, {
    ...options,
    headers,
  });

  if (!resp.ok) {
    let code: string | undefined;
    let message = `HTTP ${resp.status}`;
    try {
      const data = await resp.json();
      if (typeof data?.error === 'string') code = data.error;
      if (typeof data?.message === 'string') message = data.message;
    } catch {
      // keep default message
    }
    throw new ApiError(resp.status, message, code);
  }

  if (resp.status === 204) {
    return undefined as T;
  }
  return (await resp.json()) as T;
}

export function checkHealth(): Promise<{ status: string; service: string }> {
  return apiFetch('/api/health', '');
}

export function getWorkerStatus(token: string): Promise<WorkerStatus> {
  return apiFetch<WorkerStatus>('/api/worker/status', token);
}

export function controlWorker(
  token: string,
  action: WorkerAction,
  maxJobsPerRun?: number,
): Promise<{ worker_id: string; desired_action: string; max_jobs_per_run: number }> {
  return apiFetch('/api/worker/control', token, {
    method: 'POST',
    body: JSON.stringify({
      action,
      max_jobs_per_run: maxJobsPerRun,
    }),
  });
}

export function listCandidates(
  token: string,
  keyword?: string,
  limit = 100,
): Promise<ListCandidatesResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (keyword && keyword !== '__ALL__') params.set('keyword', keyword);
  return apiFetch<ListCandidatesResponse>(`/api/candidates?${params.toString()}`, token);
}

export function enqueueCandidates(
  token: string,
  items: Array<{
    candidate_id: number;
    video_count: number;
    scenario_hints: string[];
  }>,
): Promise<{
  created_items: number[];
  created_jobs: number[];
  skipped: Array<{ candidate_id: number; title?: string; reason: string }>;
}> {
  return apiFetch('/api/candidates/enqueue', token, {
    method: 'POST',
    body: JSON.stringify({ items }),
  });
}

export function deleteCandidate(
  token: string,
  id: number,
): Promise<{ deleted: boolean; id: number }> {
  return apiFetch(`/api/candidates/${id}`, token, {
    method: 'DELETE',
  });
}

export function listKeywords(token: string, status?: string): Promise<KeywordRow[]> {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  return apiFetch<KeywordRow[]>(`/api/keywords${q}`, token);
}

export function createKeyword(
  token: string,
  payload: {
    keyword: string;
    niche?: string;
    platform_target: 'tiktok' | 'shopee' | 'both';
    source?: 'manual';
  },
): Promise<KeywordRow> {
  return apiFetch<KeywordRow>('/api/keywords', token, {
    method: 'POST',
    body: JSON.stringify({ ...payload, source: payload.source ?? 'manual' }),
  });
}

export function listItems(token: string, status?: string): Promise<ContentItem[]> {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  return apiFetch<ContentItem[]>(`/api/items${q}`, token);
}

export function getItem(token: string, id: number): Promise<ContentItem> {
  return apiFetch<ContentItem>(`/api/items/${id}`, token);
}

export function patchItem(
  token: string,
  id: number,
  payload: {
    caption_tiktok?: string;
    hashtags_tiktok?: string;
    caption_shopee?: string;
    hashtags_shopee?: string;
    review_note?: string;
    scenes?: Array<{
      scene_no: number;
      beat_summary_id?: string;
      prompt_en?: string;
    }>;
  },
): Promise<ContentItem> {
  return apiFetch<ContentItem>(`/api/items/${id}`, token, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function itemAction(
  token: string,
  id: number,
  payload:
    | { action: 'approve' }
    | { action: 'regen'; from_scene_no: number; review_note: string }
    | { action: 'reject'; reason: string; cooldown_days: number }
    | { action: 'cancel' }
    | { action: 'retry' },
): Promise<Record<string, unknown>> {
  return apiFetch(`/api/items/${id}/action`, token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function getAutoPickSettings(token: string): Promise<AutoPickConfig> {
  return apiFetch<AutoPickConfig>('/api/settings/auto-pick', token);
}

export function updateAutoPickSettings(
  token: string,
  cfg: AutoPickConfig,
): Promise<AutoPickConfig> {
  return apiFetch<AutoPickConfig>('/api/settings/auto-pick', token, {
    method: 'PUT',
    body: JSON.stringify(cfg),
  });
}

export function listPerformance(token: string, limit = 100): Promise<PerformanceListResponse> {
  return apiFetch<PerformanceListResponse>(`/api/performance?limit=${limit}`, token);
}

export function createPerformance(
  token: string,
  payload: {
    content_item_id?: number | null;
    product_title: string;
    platform: PerformancePlatform;
    hook_note?: string;
    views: number;
    clicks: number;
    orders: number;
    commission_idr: number;
    recorded_date?: string;
  },
): Promise<PerformanceLog> {
  return apiFetch<PerformanceLog>('/api/performance', token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function importPerformanceCsv(
  token: string,
  csv: string,
): Promise<{ inserted: number; skipped: number; errors: string[] }> {
  return apiFetch('/api/performance/import', token, {
    method: 'POST',
    body: JSON.stringify({ csv, source: 'csv' }),
  });
}

export function deletePerformance(
  token: string,
  id: number,
): Promise<{ deleted: boolean; id: number }> {
  return apiFetch(`/api/performance/${id}`, token, {
    method: 'DELETE',
  });
}

export async function fetchMediaBlob(
  token: string,
  itemId: number,
  kind: 'video' | 'ref' | 'thumb',
  signal?: AbortSignal,
): Promise<Blob> {
  const resp = await fetch(`/api/media/${itemId}?kind=${kind}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
    signal,
  });
  if (!resp.ok) {
    throw new ApiError(resp.status, `Media ${kind} tidak tersedia (HTTP ${resp.status})`);
  }
  return await resp.blob();
}
