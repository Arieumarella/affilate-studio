import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ClaimedJob } from '../api';
import { loadPromptTemplate, type WorkerConfig } from '../config';
import { serializeVoiceoverPayload } from '../tts';
import { AuthRequiredError, type AdapterContext } from './types';

const execFileAsync = promisify(execFile);

export interface GeminiBridgeResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type GeminiBridgeRunner = (
  args: {
    promptFile: string;
    imagePaths: string[];
    cfg: WorkerConfig;
  },
) => Promise<GeminiBridgeResult>;

export interface ParsedGeminiScene {
  scene_no: number;
  mode: 'generate' | 'extend';
  beat_summary_id: string;
  prompt_en: string;
}

export interface ParsedGeminiOutput {
  scenes: ParsedGeminiScene[];
  hook_banner_id: string;
  voiceover_id: string;
  caption_tiktok: string;
  hashtags_tiktok: string;
  caption_shopee: string;
  hashtags_shopee: string;
}

export function renderGeminiPrompt(
  template: string,
  params: {
    productTitle: string;
    platform: string;
    shopName: string;
    physicalNotes?: string;
    performanceMemory?: string;
  },
): string {
  return template
    .replaceAll('{{PRODUCT_TITLE}}', params.productTitle || 'Produk')
    .replaceAll('{{PLATFORM}}', (params.platform || 'shopee').toUpperCase())
    .replaceAll('{{SHOP_NAME}}', params.shopName || 'Toko')
    .replaceAll('{{PHYSICAL_NOTES}}', params.physicalNotes || '-')
    .replaceAll('{{PERFORMANCE_MEMORY}}', params.performanceMemory?.trim() || '-');
}

export function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const cleaned = rawText
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();
  if (!cleaned) return null;

  try {
    const val = JSON.parse(cleaned);
    return val && typeof val === 'object' && !Array.isArray(val) ? val : null;
  } catch {
    // Prefer the last standalone JSON line (handles log lines containing `{...}` before JSON output).
    const lines = cleaned.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line.startsWith('{') || !line.endsWith('}')) continue;
      try {
        const val = JSON.parse(line);
        if (val && typeof val === 'object' && !Array.isArray(val)) return val;
      } catch {
        // continue scanning
      }
    }
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const val = JSON.parse(cleaned.slice(start, end + 1));
        return val && typeof val === 'object' && !Array.isArray(val) ? val : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Strips audio/music/speech trigger words from prompt_en because Google Flow's
 * PUBLIC_ERROR_AUDIO_FILTERED triggers even on negations like "no audio" or "no music",
 * or on subtle vocal/ambient cues.
 */
export function stripAudioTriggerWords(promptEn: string): string {
  const words =
    '(?:audio|sound|sounds|noise|noises|speech|spoken|voiceover|voice-over|voice|voices|talking|talk|speaking|speak|singing|sing|song|songs|lyrics|music|musical|melody|hum|humming|whisper|whispering|chatting|conversation|dialogue|narration|narrator|laughing|laughter|cheering|applause|clapping|ambient|room\\s+tone|background\\s+noise|microphone|podcast|radio)';
  return promptEn
    .replace(new RegExp(`\\b(?:no|without|zero|free\\s+of)\\s+(?:background\\s+)?${words}\\b,?\\s*`, 'gi'), '')
    .replace(new RegExp(`\\b${words}\\b`, 'gi'), '')
    .replace(/\s+([,.;])/g, '$1')
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function parseAndValidateGeminiJson(rawText: string): ParsedGeminiOutput {
  if (/ATURAN WAJIB:/i.test(rawText) && /DATA PRODUK:/i.test(rawText)) {
    throw new Error('Gemini mengulang teks prompt (echo), bukan JSON hasil.');
  }

  const obj = extractJsonObject(rawText);
  if (!obj) {
    throw new Error('Output Gemini tidak berisi JSON valid.');
  }

  const rawScenes = obj.scenes;
  if (!Array.isArray(rawScenes) || rawScenes.length === 0) {
    throw new Error('JSON Gemini tidak memiliki array "scenes".');
  }

  const isPlaceholder = (s: string): boolean => {
    const t = s.trim();
    return (
      !t ||
      t === '...' ||
      (t.startsWith('<') && t.endsWith('>')) ||
      t === 'Vertical 9:16 candid everyday smartphone video...'
    );
  };

  const scenes: ParsedGeminiScene[] = rawScenes.map((entry, idx) => {
    const sc = (entry || {}) as Record<string, unknown>;
    const sceneNo = Number(sc.scene_no) || idx + 1;
    const rawPromptEn = String(sc.prompt_en || '').trim();
    if (isPlaceholder(rawPromptEn)) {
      throw new Error(`Scene ${sceneNo} dari Gemini tidak memiliki prompt_en asli.`);
    }
    const promptEn = stripAudioTriggerWords(rawPromptEn);
    if (!promptEn) {
      throw new Error(`Scene ${sceneNo} prompt_en kosong setelah sanitasi.`);
    }
    return {
      scene_no: sceneNo,
      mode: sceneNo === 1 ? 'generate' : 'extend',
      beat_summary_id: String(sc.beat_summary_id || '').trim() || `Scene ${sceneNo}`,
      prompt_en: promptEn,
    };
  });

  const captionTiktok = String(obj.caption_tiktok || '').trim();
  const hashtagsTiktok = String(obj.hashtags_tiktok || '').trim();
  const captionShopee = String(obj.caption_shopee || '').trim();
  const hashtagsShopee = String(obj.hashtags_shopee || '').trim();

  if (isPlaceholder(captionTiktok) || isPlaceholder(captionShopee)) {
    throw new Error('JSON Gemini wajib mengisi caption_tiktok dan caption_shopee asli.');
  }

  return {
    scenes,
    hook_banner_id: String(obj.hook_banner_id || '').trim(),
    voiceover_id: String(obj.voiceover_id || '').trim(),
    caption_tiktok: captionTiktok,
    hashtags_tiktok: hashtagsTiktok || '#tiktokshop',
    caption_shopee: captionShopee,
    hashtags_shopee: hashtagsShopee || '#shopeevideo',
  };
}

export async function defaultGeminiBridgeRunner(params: {
  promptFile: string;
  imagePaths: string[];
  cfg: WorkerConfig;
}): Promise<GeminiBridgeResult> {
  const scriptPath = path.resolve(__dirname, '../../scripts/gemini_bridge.py');
  const bin = params.cfg.geminiBridgeBin || 'uv';
  const isUv = path.basename(bin).toLowerCase().startsWith('uv');

  const pythonVersion = (process.env.GEMINI_PYTHON_VERSION || '3.12').trim();
  const args: string[] = isUv
    ? [
        'run',
        '--no-project',
        ...(pythonVersion ? ['--python', pythonVersion] : []),
        '--with',
        'gemini-webapi',
        'python',
        scriptPath,
      ]
    : [scriptPath];

  args.push('--cookies', params.cfg.geminiCookiesFile, '--prompt-file', params.promptFile);
  for (const img of params.imagePaths) {
    args.push('--image', img);
  }
  if (params.cfg.geminiModel) {
    args.push('--model', params.cfg.geminiModel);
  }

  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      timeout: params.cfg.geminiTimeoutMs,
      maxBuffer: 8 * 1024 * 1024,
    });
    return { exitCode: 0, stdout: stdout || '', stderr: stderr || '' };
  } catch (err) {
    const e = err as {
      code?: number | string;
      killed?: boolean;
      signal?: string;
      stdout?: string;
      stderr?: string;
      message?: string;
    };
    const stdout = typeof e.stdout === 'string' ? e.stdout : '';
    const rawStderr = typeof e.stderr === 'string' ? e.stderr : '';
    const fallbackMsg = [
      e.killed ? `killed(signal=${e.signal || 'unknown'})` : '',
      typeof e.code === 'string' ? `code=${e.code}` : '',
      e.message || '',
    ]
      .filter(Boolean)
      .join(' | ');
    return {
      exitCode: typeof e.code === 'number' ? e.code : 1,
      stdout,
      stderr: rawStderr.trim() ? rawStderr : fallbackMsg,
    };
  }
}

const TRANSIENT_NET_ERROR_RE =
  /curl:\s*\((?:6|7|18|28|35|52|55|56)\)|ConnectionError|Connection was reset|Connection reset|Recv failure|SSLError|SSL_ERROR|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|timed out|TimeoutError|TIMEOUT|Response not ready|\[Recovery\]|Temporary failure|Network is unreachable|killed\(signal=/i;

export function isTransientNetworkError(detail: string): boolean {
  return TRANSIENT_NET_ERROR_RE.test(detail);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class GeminiWebApiAdapter {
  private readonly runner: GeminiBridgeRunner;

  constructor(runner: GeminiBridgeRunner = defaultGeminiBridgeRunner) {
    this.runner = runner;
  }

  async handleGeminiPrompt(
    job: ClaimedJob,
    ctx: AdapterContext,
  ): Promise<Record<string, unknown>> {
    const itemId = job.content_item_id ?? Number(job.payload.content_item_id ?? 0);
    if (!itemId) {
      throw new Error(`Job gemini_prompt #${job.id} tidak memiliki content_item_id.`);
    }

    const itemCtx = await ctx.api.getItemContext(itemId);
    if (!itemCtx.selected_image) {
      throw new Error(`Item #${itemId} belum memiliki foto asli terpilih (is_selected=1).`);
    }

    const workDir = path.join(ctx.config.rawVideosDir, `item_${itemId}`);
    fs.mkdirSync(workDir, { recursive: true });
    const maxRefs = ctx.config.gflowMaxRefs || 3;
    const refImagePaths =
      typeof ctx.api.downloadAllRefImages === 'function'
        ? await ctx.api.downloadAllRefImages(itemId, itemCtx.images, workDir, maxRefs)
        : [await ctx.api.downloadRefImage(itemId, path.join(workDir, `ref_item_${itemId}`))];
    console.log(
      `[gemini] Mengirim ${refImagePaths.length} foto asli produk item #${itemId} ke Gemini...`,
    );

    const perfSummary =
      typeof ctx.api.getPerformanceSummary === 'function'
        ? await ctx.api.getPerformanceSummary()
        : { total_logs: 0, prompt_context: '' };

    const template = loadPromptTemplate(ctx.config.configDir);
    let basePrompt = renderGeminiPrompt(template, {
      productTitle: itemCtx.product_title,
      platform: itemCtx.primary_listing?.platform || 'shopee',
      shopName: itemCtx.primary_listing?.shop_name || 'Toko',
      performanceMemory: perfSummary.prompt_context,
    });

    const variantIndex = Number(job.payload.variant_index ?? 0);
    const variantTotal = Number(job.payload.variant_total ?? 0);
    const scenarioHint = String(job.payload.scenario_hint ?? '').trim();
    if (scenarioHint) {
      basePrompt += `\n\nARAHAN SKENARIO KHUSUS (WAJIB DIIKUTI):\n- ${scenarioHint}\n- Tetap patuhi seluruh aturan di atas (natural Indonesia, tanpa suara/hook/poster, produk 100% autentik).`;
    } else if (variantTotal > 1 && variantIndex >= 1) {
      const styleExamples = [
        'suasana pagi santai di dapur/meja kerja rumah Indonesia dengan cahaya jendela lembut',
        'pengambilan agak dekat fokus tangan orang Indonesia mendemonstrasikan fungsi utama produk secara tenang',
        'suasana sore/santai di ruang tamu/teras rumah Indonesia dengan sudut kamera sedikit berbeda',
        'konteks pemakaian cepat sehari-hari di rumah/kamar kos Indonesia yang rapi',
        'sudut pandang natural dari samping yang menonjolkan detail material dan ukuran asli produk',
      ];
      const suggested = styleExamples[(variantIndex - 1) % styleExamples.length];
      basePrompt += `\n\nARAHAN VARIASI VIDEO (${variantIndex} dari ${variantTotal}):\n- Ini adalah variasi video ke-${variantIndex} untuk produk yang sama. Buat skenario, lokasi, sudut kamera, dan aktivitas yang BERBEDA dari variasi lainnya.\n- Gunakan nuansa: ${suggested}.\n- Tetap patuhi seluruh aturan di atas (natural Indonesia, tanpa suara/hook/poster, produk 100% autentik).`;
    }

    const promptFile = path.join(workDir, `gemini_prompt_${job.id}.txt`);
    const maxAttempts = 3;
    const maxNetRetries = 3;
    const netBackoffsMs = [5000, 12000, 25000];
    let netRetriesUsed = 0;
    let lastError: Error | null = null;
    let activePrompt = basePrompt;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      fs.writeFileSync(promptFile, activePrompt, 'utf8');
      console.log(
        `[gemini] Meminta prompt Pro untuk item #${itemId} (attempt ${attempt}/${maxAttempts})...`,
      );
      const res = await this.runner({
        promptFile,
        imagePaths: refImagePaths,
        cfg: ctx.config,
      });

      const envelope = extractJsonObject(res.stdout);
      if (res.exitCode === 3 || envelope?.error_code === 'AUTH_REQUIRED') {
        const msg = String(envelope?.error || 'Sesi Gemini Web belum login / kedaluwarsa.');
        throw new AuthRequiredError(msg);
      }
      if (res.exitCode !== 0 || envelope?.ok !== true) {
        const stderrTail = res.stderr.trim().slice(-800);
        const stdoutTail = res.stdout.trim().slice(-400);
        const detail = String(
          envelope?.error || stderrTail || stdoutTail || `exit ${res.exitCode}`,
        );
        if (
          isTransientNetworkError(detail) &&
          netRetriesUsed < maxNetRetries &&
          !ctx.shouldStopNow()
        ) {
          const delayMs = netBackoffsMs[netRetriesUsed] ?? 15000;
          netRetriesUsed += 1;
          console.warn(
            `[gemini] Gangguan jaringan (${detail.slice(0, 120)}). Coba ulang otomatis ${netRetriesUsed}/${maxNetRetries} dalam ${Math.round(delayMs / 1000)}s...`,
          );
          await sleep(delayMs);
          if (ctx.shouldStopNow()) {
            throw new Error('Dibatalkan oleh STOP_NOW saat menunggu retry jaringan Gemini.');
          }
          attempt -= 1;
          continue;
        }
        throw new Error(`gemini_webapi gagal (exit ${res.exitCode}): ${detail}`);
      }

      const responseText = String(envelope.text || '');
      try {
        const parsed = parseAndValidateGeminiJson(responseText);
        console.log(
          `[gemini] Prompt OK (model=${String(envelope.model_used || 'default')}, scenes=${parsed.scenes.length})`,
        );
        const packedVoiceover = serializeVoiceoverPayload({
          voiceover_id: parsed.voiceover_id,
          hook_banner_id: parsed.hook_banner_id,
        });
        return {
          job_id: job.id,
          success: true,
          gemini_chat_url: String(envelope.url || 'https://gemini.google.com/app'),
          voiceover_id: packedVoiceover || undefined,
          caption_tiktok: parsed.caption_tiktok,
          hashtags_tiktok: parsed.hashtags_tiktok,
          caption_shopee: parsed.caption_shopee,
          hashtags_shopee: parsed.hashtags_shopee,
          scenes: parsed.scenes,
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxAttempts) {
          console.warn(
            `[gemini] JSON tidak valid (${lastError.message}). Meminta perbaikan otomatis...`,
          );
          activePrompt = `PERINGATAN: Balasan sebelumnya bukan JSON valid (${lastError.message}). JANGAN salin/ulangi instruksi di bawah! Balas LANGSUNG hanya 1 objek JSON murni (diawali { dan diakhiri }).\n\n${basePrompt}`;
        }
      }
    }

    throw lastError ?? new Error('Gagal mem-parse output JSON dari Gemini Web.');
  }
}
