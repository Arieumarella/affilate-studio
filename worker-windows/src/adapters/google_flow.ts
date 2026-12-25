import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ClaimedJob } from '../api';
import type { WorkerConfig } from '../config';
import { concatClips, generateThumbnail, renderPreview720p } from '../media';
import { applyIndonesianVoiceoverAndSubtitles, parseVoiceoverPayload } from '../tts';
import { AuthRequiredError, type AdapterContext } from './types';
import { stripAudioTriggerWords } from './gemini_web';

const execFileAsync = promisify(execFile);

export interface GflowCommandOutput {
  status?: string;
  succeeded?: boolean;
  media_id?: string | null;
  project_id?: string | null;
  scene_id?: string | null;
  local_path?: string | null;
  output?: string | null;
  error_message?: string | null;
  failure_reasons?: string[];
  charged?: string | null;
  next_action?: string | null;
  operation_id?: string | null;
  route?: string | null;
  error?: {
    title?: string;
    detail?: string;
    charged?: string;
    next_action?: string;
    class?: string;
    exit_code?: number;
  };
  problem?: {
    title?: string;
    detail?: string;
    charged?: string;
    next_action?: string;
    remediation_hint?: string;
  };
}

export interface GflowRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  parsed: GflowCommandOutput | null;
}

export type GflowRunner = (
  args: string[],
  cfg: WorkerConfig,
) => Promise<GflowRunResult>;

/**
 * Extracts the last valid JSON object from gflow stdout/stderr (tolerating
 * warning lines and structured JSON log lines with nested objects).
 */
export function parseGflowJson(text: string): GflowCommandOutput | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as GflowCommandOutput;
  } catch {
    // Parse line-by-line from bottom (handles NDJSON structured logs with nested objects).
    const lines = trimmed.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line.startsWith('{')) continue;
      try {
        return JSON.parse(line) as GflowCommandOutput;
      } catch {
        // continue scanning
      }
    }
    // Fallback: balanced-brace scan from the end of text.
    let end = trimmed.lastIndexOf('}');
    while (end >= 0) {
      let depth = 0;
      let inStr = false;
      let escape = false;
      for (let i = end; i >= 0; i--) {
        const ch = trimmed[i];
        if (escape) {
          escape = false;
          continue;
        }
        if (inStr) {
          if (ch === '"') {
            let bs = 0;
            for (let j = i - 1; j >= 0 && trimmed[j] === '\\'; j--) bs++;
            if (bs % 2 === 0) inStr = false;
          }
          continue;
        }
        if (ch === '"') {
          inStr = true;
        } else if (ch === '}') {
          depth++;
        } else if (ch === '{') {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(trimmed.slice(i, end + 1)) as GflowCommandOutput;
            } catch {
              break;
            }
          }
        }
      }
      end = trimmed.lastIndexOf('}', end - 1);
    }
    return null;
  }
}

export async function defaultGflowRunner(
  args: string[],
  cfg: WorkerConfig,
): Promise<GflowRunResult> {
  fs.mkdirSync(cfg.gflowHome, { recursive: true });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GFLOW_CLI_HOME: cfg.gflowHome,
    GFLOW_CLI_EXIT_CODES: '2',
    GFLOW_CLI_BROWSER_VISIBILITY: cfg.gflowBrowserVisibility,
    PYTHONIOENCODING: 'utf-8',
  };

  try {
    const { stdout, stderr } = await execFileAsync(cfg.gflowBin, args, {
      env,
      timeout: cfg.gflowTimeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: false,
    });
    return {
      exitCode: 0,
      stdout: stdout || '',
      stderr: stderr || '',
      parsed: parseGflowJson(stdout || ''),
    };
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
      e.killed ? `killed(signal=${e.signal || 'timeout'})` : '',
      typeof e.code === 'string' ? `code=${e.code}` : '',
      e.message || '',
    ]
      .filter(Boolean)
      .join(' | ');
    const stderr = rawStderr.trim() ? rawStderr : fallbackMsg;
    const exitCode = typeof e.code === 'number' ? e.code : 1;
    return {
      exitCode,
      stdout,
      stderr,
      parsed: parseGflowJson(stdout) || parseGflowJson(stderr),
    };
  }
}

export function isSafePreSubmitTimeout(res: GflowRunResult): boolean {
  const text = [
    res.parsed?.problem?.detail,
    res.parsed?.error?.detail,
    res.parsed?.error_message,
    res.stderr,
    res.stdout,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return text.includes('nothing was clicked or submitted');
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAudioFilteredError(res: GflowRunResult): boolean {
  const raw = [
    res.parsed?.problem?.detail,
    res.parsed?.error?.detail,
    res.parsed?.error_message,
    res.parsed?.failure_reasons?.join(' '),
    res.stderr,
    res.stdout,
  ]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();
  return raw.includes('PUBLIC_ERROR_AUDIO_FILTERED');
}

function buildAudioSafeFallbackPrompt(prompt: string): string {
  const cleaned = stripAudioTriggerWords(prompt)
    .replace(/\b(happy|happily|smiling|excited|excitedly|warmly|enthusiastic|laugh|smile|mouth|lips|open\s+mouth)\b/gi, '')
    .replace(/\s+([,.;])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return `${cleaned} Calm still hands showing the product clearly in natural daylight.`;
}

function assertGflowSuccess(res: GflowRunResult, label: string): GflowCommandOutput {
  const parsed = res.parsed;
  const nestedError = parsed?.error;
  const nestedProblem = parsed?.problem;
  const nextAction =
    parsed?.next_action || nestedError?.next_action || nestedProblem?.next_action;
  const charged =
    parsed?.charged || nestedError?.charged || nestedProblem?.charged;

  // With GFLOW_CLI_EXIT_CODES=2, exit code 3 or next_action=reauth -> PAUSED_AUTH.
  if (res.exitCode === 3 || nextAction === 'reauth') {
    const detail =
      nestedError?.detail || nestedProblem?.detail || parsed?.error_message || '';
    throw new AuthRequiredError(
      `Sesi Google Flow belum login atau kedaluwarsa saat ${label}${detail ? `: ${detail}` : ''}. Jalankan login-gflow.bat atau cek GFLOW_PROFILE lalu klik "Sudah Beres, Lanjutkan".`,
    );
  }

  if (charged === 'maybe' || nextAction === 'reconcile') {
    const op = parsed?.operation_id || parsed?.media_id || 'unknown';
    const detail =
      nestedProblem?.detail ||
      nestedError?.detail ||
      parsed?.error_message ||
      parsed?.failure_reasons?.join(', ') ||
      res.stderr.trim() ||
      res.stdout.trim() ||
      '';
    const shortDetail = detail.length > 600 ? detail.slice(-600) : detail;
    const audioHint = detail.toUpperCase().includes('PUBLIC_ERROR_AUDIO_FILTERED')
      ? ' Tip: ini false-positive filter audio server Google Flow (code 3). Aktifkan "Return silent videos" di Pengaturan proyek flow.google.com (ikon gerigi kanan atas) atau coba ulang / ganti GFLOW_MODEL=veo-lite.'
      : '';
    throw new Error(
      `[NO_RETRY] ${label} timeout/ambigu di Google Flow (charged=maybe, operation_id=${op}).${shortDetail ? ` Detail: ${shortDetail}` : ''}${audioHint} Cek riwayat Flow dulu agar kredit tidak terpotong dua kali.`,
    );
  }

  if (res.exitCode !== 0 || parsed?.succeeded === false || parsed?.status === 'fail') {
    const reasons = parsed?.failure_reasons?.join(', ') || '';
    const detail =
      nestedProblem?.detail ||
      nestedError?.detail ||
      parsed?.error_message ||
      reasons ||
      res.stderr.trim() ||
      res.stdout.trim() ||
      `exit code ${res.exitCode}`;
    throw new Error(`gflow gagal saat ${label} (exit ${res.exitCode}): ${detail}`);
  }

  return parsed ?? { succeeded: true };
}

export function buildR2vArgs(params: {
  refImagePaths: string[];
  prompt: string;
  outFile: string;
  cfg: WorkerConfig;
  projectId?: string | null;
}): string[] {
  const args = ['video', 'r2v', params.prompt];
  for (const ref of params.refImagePaths) {
    args.push('--ref', ref);
  }
  args.push('--aspect', '9:16', '--model', params.cfg.gflowModel);
  if (params.cfg.gflowDuration) {
    args.push('--duration', params.cfg.gflowDuration);
  }
  args.push('--out-file', params.outFile, '--json');
  if (params.cfg.gflowProfile) {
    args.push('--profile', params.cfg.gflowProfile);
  }
  if (params.projectId) {
    args.push('--project', params.projectId);
  }
  if (params.cfg.gflowMaxCredits !== null) {
    args.push('--max-credits', String(params.cfg.gflowMaxCredits));
  }
  return args;
}

export function buildI2vArgs(params: {
  refImagePath: string;
  prompt: string;
  outFile: string;
  cfg: WorkerConfig;
  projectId?: string | null;
}): string[] {
  const args = [
    'video',
    'i2v',
    params.refImagePath,
    params.prompt,
    '--aspect',
    '9:16',
    '--model',
    params.cfg.gflowModel,
  ];
  if (params.cfg.gflowDuration) {
    args.push('--duration', params.cfg.gflowDuration);
  }
  args.push('--out-file', params.outFile, '--json');
  if (params.cfg.gflowProfile) {
    args.push('--profile', params.cfg.gflowProfile);
  }
  if (params.projectId) {
    args.push('--project', params.projectId);
  }
  if (params.cfg.gflowMaxCredits !== null) {
    args.push('--max-credits', String(params.cfg.gflowMaxCredits));
  }
  return args;
}

export function buildExtendArgs(params: {
  source: string;
  prompt: string;
  outFile: string;
  refImagePath?: string;
  includeRef?: boolean;
  cfg: WorkerConfig;
  projectId?: string | null;
}): string[] {
  const args = [
    'video',
    'extend',
    params.source,
    params.prompt,
    '--browser-visibility',
    params.cfg.gflowExtendVisibility,
    '--yes',
    '--out-file',
    params.outFile,
    '--json',
  ];
  // Do NOT attach --ref by default on migrated flow.google.com host:
  // gflow extends server-side from the source clip (which already carries the product),
  // whereas re-attaching --ref triggers ReferenceNotFoundError in Flow's media picker.
  if (params.includeRef && params.refImagePath) {
    args.push('--ref', params.refImagePath);
  }
  if (params.cfg.gflowProfile) {
    args.push('--profile', params.cfg.gflowProfile);
  }
  if (params.projectId) {
    args.push('--project', params.projectId);
  }
  if (params.cfg.gflowMaxCredits !== null) {
    args.push('--max-credits', String(params.cfg.gflowMaxCredits));
  }
  return args;
}

export function extractProjectIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = url.match(/project[/:]([0-9a-f-]{8,})/i);
  return match ? match[1] : null;
}

export class GoogleFlowCliAdapter {
  private readonly runner: GflowRunner;
  private readonly settleDelayMs: number;
  private readonly retryDelayMs: number;

  constructor(
    runner: GflowRunner = defaultGflowRunner,
    opts?: { settleDelayMs?: number; retryDelayMs?: number },
  ) {
    this.runner = runner;
    this.settleDelayMs = opts?.settleDelayMs ?? 6000;
    this.retryDelayMs = opts?.retryDelayMs ?? 10_000;
  }

  async handleFlowRender(
    job: ClaimedJob,
    ctx: AdapterContext,
  ): Promise<Record<string, unknown>> {
    const itemId = job.content_item_id ?? Number(job.payload.content_item_id ?? 0);
    if (!itemId) {
      throw new Error(`Job flow_render #${job.id} tidak memiliki content_item_id`);
    }

    const fromSceneNo = Math.max(1, Number(job.payload.from_scene_no ?? 1));
    const itemCtx = await ctx.api.getItemContext(itemId);

    if (!itemCtx.selected_image) {
      throw new Error(
        `Item #${itemId} tidak memiliki foto asli terpilih (product_images is_selected=1).`,
      );
    }
    if (itemCtx.scenes.length === 0) {
      throw new Error(`Item #${itemId} belum memiliki daftar scene.`);
    }

    const workDir = path.join(ctx.config.rawVideosDir, `item_${itemId}`);
    fs.mkdirSync(workDir, { recursive: true });

    // Download all real product reference images from STB (primary selected image first).
    const maxRefs = ctx.config.gflowMaxRefs || 3;
    const refImagePaths =
      typeof ctx.api.downloadAllRefImages === 'function'
        ? await ctx.api.downloadAllRefImages(itemId, itemCtx.images, workDir, maxRefs)
        : [await ctx.api.downloadRefImage(itemId, path.join(workDir, `ref_item_${itemId}`))];
    const refImagePath = refImagePaths[0];
    console.log(
      `[gflow] ${refImagePaths.length} foto referensi item #${itemId} siap (utama: ${refImagePath})`,
    );

    const sortedScenes = [...itemCtx.scenes].sort((a, b) => a.scene_no - b.scene_no);
    // When omni-1.2* is explicitly configured with a 10-15s single-clip duration, skip extend scenes.
    const durNum = Number.parseInt(ctx.config.gflowDuration || '', 10);
    const singleClipLong =
      ctx.config.gflowModel.toLowerCase().startsWith('omni-1.2') &&
      Number.isFinite(durNum) &&
      durNum >= 10 &&
      durNum <= 15;
    const scenesToRender = singleClipLong ? sortedScenes.slice(0, 1) : sortedScenes;
    let projectId = extractProjectIdFromUrl(itemCtx.flow_project_url);
    let lastMediaId: string | null = null;
    let lastClipPath: string | null = null;
    const clipPathsToConcat: string[] = [];
    const updatedScenes: Array<{
      scene_no: number;
      status: string;
      clip_local_path: string;
    }> = [];

    for (const sc of scenesToRender) {
      if (ctx.shouldStopNow()) {
        throw new Error('Dihentikan paksa oleh user saat render Google Flow.');
      }

      const clipPath = path.join(workDir, `scene_${sc.scene_no}.mp4`);
      if (sc.scene_no < fromSceneNo) {
        if (sc.clip_local_path && fs.existsSync(sc.clip_local_path)) {
          clipPathsToConcat.push(sc.clip_local_path);
          lastClipPath = sc.clip_local_path;
        } else if (fs.existsSync(clipPath)) {
          clipPathsToConcat.push(clipPath);
          lastClipPath = clipPath;
        }
        continue;
      }

      const rawPrompt = (sc.prompt_en || '').trim();
      if (!rawPrompt) {
        throw new Error(`Scene ${sc.scene_no} item #${itemId} tidak punya prompt_en.`);
      }
      // Always sanitize right before sending to Flow (covers older/retried DB items too).
      let prompt = stripAudioTriggerWords(rawPrompt);
      if (prompt !== rawPrompt) {
        console.log(`[gflow] Sanitasi kata pemicu filter audio pada Scene ${sc.scene_no}.`);
      }
      if (!prompt) {
        prompt = rawPrompt;
      }

      // Remove stale output from prior attempts so existsSync always verifies fresh output.
      if (fs.existsSync(clipPath)) {
        try {
          fs.unlinkSync(clipPath);
        } catch {
          // ignore cleanup failure
        }
      }

      let out: GflowCommandOutput;
      if (sc.scene_no === 1 || sc.mode === 'generate' || (!lastMediaId && !lastClipPath)) {
        const useR2v = ctx.config.gflowRenderMode !== 'i2v' && refImagePaths.length >= 1;
        const primaryMode = useR2v ? 'r2v' : 'i2v';
        let args = useR2v
          ? buildR2vArgs({
              refImagePaths,
              prompt,
              outFile: clipPath,
              cfg: ctx.config,
              projectId,
            })
          : buildI2vArgs({
              refImagePath,
              prompt,
              outFile: clipPath,
              cfg: ctx.config,
              projectId,
            });
        console.log(
          `[gflow] Scene ${sc.scene_no} (${primaryMode}${useR2v ? `, ${refImagePaths.length} foto ref` : ''}) mulai...`,
        );
        const maxAttempts = 3;
        let res: GflowRunResult | null = null;
        let fellBackToI2v = false;
        let audioFilteredRetried = false;
        const allowAudioRetry = (process.env.GFLOW_RETRY_AUDIO_FILTER ?? '1').trim() !== '0';
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (ctx.shouldStopNow()) {
            throw new Error('Dihentikan paksa oleh user saat render Google Flow.');
          }
          res = await this.runner(args, ctx.config);
          if (res.exitCode === 0) break;

          console.error(
            `[gflow] Raw stderr (${primaryMode} attempt ${attempt}/${maxAttempts}):`,
            res.stderr.slice(-1500),
          );
          console.error(
            `[gflow] Raw stdout (${primaryMode} attempt ${attempt}/${maxAttempts}):`,
            res.stdout.slice(-1500),
          );

          const rawText = [
            res.parsed?.problem?.detail,
            res.parsed?.error?.detail,
            res.parsed?.error_message,
            res.stderr,
            res.stdout,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          const charged =
            res.parsed?.charged ||
            res.parsed?.error?.charged ||
            res.parsed?.problem?.charged;
          const isUnsupportedR2v =
            useR2v &&
            !fellBackToI2v &&
            res.exitCode !== 3 &&
            charged !== 'maybe' &&
            (rawText.includes('does not support') ||
              rawText.includes('unsupported') ||
              rawText.includes('no such command') ||
              rawText.includes('reference-to-video') ||
              rawText.includes('reference limit') ||
              rawText.includes('duration control'));

          if (isUnsupportedR2v) {
            fellBackToI2v = true;
            console.warn(
              `[gflow] r2v belum didukung pada model/akun ini (0 kredit). Fallback 1× ke i2v dengan foto utama...`,
            );
            args = buildI2vArgs({
              refImagePath,
              prompt,
              outFile: clipPath,
              cfg: ctx.config,
              projectId,
            });
            continue;
          }

          if (
            allowAudioRetry &&
            !audioFilteredRetried &&
            attempt < maxAttempts &&
            res.exitCode !== 3 &&
            isAudioFilteredError(res)
          ) {
            audioFilteredRetried = true;
            const safePrompt = buildAudioSafeFallbackPrompt(prompt);
            console.warn(
              `[gflow] Flow menolak track audio (PUBLIC_ERROR_AUDIO_FILTERED, false-positive code 3). Coba ulang 1× otomatis dengan prompt visual murni yang disederhanakan...`,
            );
            args =
              useR2v && !fellBackToI2v
                ? buildR2vArgs({
                    refImagePaths,
                    prompt: safePrompt,
                    outFile: clipPath,
                    cfg: ctx.config,
                    projectId,
                  })
                : buildI2vArgs({
                    refImagePath,
                    prompt: safePrompt,
                    outFile: clipPath,
                    cfg: ctx.config,
                    projectId,
                  });
            if (this.retryDelayMs > 0) {
              await sleepMs(Math.min(this.retryDelayMs, 5000));
            }
            continue;
          }

          if (attempt < maxAttempts && isSafePreSubmitTimeout(res)) {
            console.warn(
              `[gflow] Halaman Flow lambat sebelum submit (0 kredit terpakai). Retry Scene ${sc.scene_no} (${attempt + 1}/${maxAttempts}) dalam ${Math.round(this.retryDelayMs / 1000)} detik...`,
            );
            if (this.retryDelayMs > 0) {
              await sleepMs(this.retryDelayMs);
            }
            continue;
          }
          break;
        }
        out = assertGflowSuccess(res!, `Scene ${sc.scene_no} (${fellBackToI2v ? 'i2v-fallback' : primaryMode})`);
      } else {
        const source = lastMediaId || lastClipPath!;
        const args = buildExtendArgs({
          source,
          prompt,
          outFile: clipPath,
          refImagePath,
          includeRef: ctx.config.gflowExtendWithRef,
          cfg: ctx.config,
          projectId,
        });
        console.log(`[gflow] Scene ${sc.scene_no} (extend dari ${source}) mulai...`);
        // Give Flow a brief moment to settle newly generated clips before opening editor.
        if (this.settleDelayMs > 0) {
          await sleepMs(this.settleDelayMs);
        }

        const maxAttempts = 3;
        let res: GflowRunResult | null = null;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (ctx.shouldStopNow()) {
            throw new Error('Dihentikan paksa oleh user saat render Google Flow.');
          }
          res = await this.runner(args, ctx.config);
          if (res.exitCode === 0) break;

          console.error(
            `[gflow] Raw stderr (extend attempt ${attempt}/${maxAttempts}):`,
            res.stderr.slice(-1500),
          );
          console.error(
            `[gflow] Raw stdout (extend attempt ${attempt}/${maxAttempts}):`,
            res.stdout.slice(-1500),
          );

          if (attempt < maxAttempts && isSafePreSubmitTimeout(res)) {
            console.warn(
              `[gflow] Editor Flow lambat sebelum submit (0 kredit terpakai). Retry Scene ${sc.scene_no} (${attempt + 1}/${maxAttempts}) dalam ${Math.round(this.retryDelayMs / 1000)} detik...`,
            );
            if (this.retryDelayMs > 0) {
              await sleepMs(this.retryDelayMs);
            }
            continue;
          }
          break;
        }
        out = assertGflowSuccess(res!, `Scene ${sc.scene_no} (extend)`);
      }

      if (out.project_id && !projectId) {
        projectId = out.project_id;
      }
      const producedPath = out.local_path || out.output || clipPath;
      if (!fs.existsSync(producedPath)) {
        throw new Error(
          `File hasil Scene ${sc.scene_no} tidak ditemukan di ${producedPath}`,
        );
      }

      // Omni extend can grow the clip in place under the same media_id.
      const grewInPlace =
        Boolean(lastMediaId) && Boolean(out.media_id) && out.media_id === lastMediaId;
      if (grewInPlace) {
        clipPathsToConcat.splice(0, clipPathsToConcat.length, producedPath);
      } else {
        clipPathsToConcat.push(producedPath);
      }

      lastMediaId = out.media_id ?? lastMediaId;
      lastClipPath = producedPath;
      updatedScenes.push({
        scene_no: sc.scene_no,
        status: 'DONE',
        clip_local_path: producedPath,
      });
    }

    if (clipPathsToConcat.length === 0) {
      throw new Error(`Tidak ada file klip video yang dihasilkan untuk item #${itemId}.`);
    }

    const combinedRawPath = path.join(workDir, `combined_job_${job.id}.mp4`);
    await concatClips(clipPathsToConcat, combinedRawPath, ctx.config.ffmpegPath);

    let videoForPreview = combinedRawPath;
    const voPayload = parseVoiceoverPayload(itemCtx.storyboard_input);
    if (ctx.config.enableIdVoiceover && (voPayload.voiceover_id || voPayload.hook_banner_id)) {
      const voicedPath = path.join(workDir, `voiced_job_${job.id}.mp4`);
      const voRes = await applyIndonesianVoiceoverAndSubtitles({
        inputVideo: combinedRawPath,
        outputVideo: voicedPath,
        text: voPayload.voiceover_id,
        hookBanner: voPayload.hook_banner_id,
        voice: ctx.config.idVoiceoverVoice || 'id-ID-GadisNeural',
        rate: ctx.config.idVoiceoverRate || '+14%',
        ttsBin: ctx.config.idVoiceoverBin || 'uv',
        ffmpegPath: ctx.config.ffmpegPath,
        workDir,
        bgmDir: ctx.config.bgmDir,
        bgmVolume: ctx.config.bgmVolume,
      });
      if (voRes.applied) {
        console.log(
          `[tts] Voiceover, hook banner & subtitle ID berhasil ditempel${voRes.usedBgm ? ' (+ BGM)' : ''}.`,
        );
        videoForPreview = voicedPath;
      } else {
        console.warn(
          `[tts] Lewati voiceover/subtitle (${voRes.reason || 'gagal'}). Tetap pakai video asli Flow.`,
        );
      }
    }

    const previewPath = path.join(workDir, `preview720p_job_${job.id}.mp4`);
    const thumbPath = path.join(workDir, `thumb_job_${job.id}.jpg`);
    await renderPreview720p(
      videoForPreview,
      previewPath,
      ctx.config.ffmpegPath,
      ctx.config.gflowStripAudio !== false && !ctx.config.enableIdVoiceover,
    );
    await generateThumbnail(previewPath, thumbPath, ctx.config.ffmpegPath);

    const previewBase64 = fs.readFileSync(previewPath).toString('base64');
    const thumbBase64 = fs.readFileSync(thumbPath).toString('base64');

    return {
      job_id: job.id,
      success: true,
      flow_project_url: projectId ? `flow://project/${projectId}` : itemCtx.flow_project_url,
      preview_video: {
        filename: `preview_${itemId}_${job.id}.mp4`,
        content_base64: previewBase64,
      },
      thumb_image: {
        filename: `thumb_${itemId}_${job.id}.jpg`,
        content_base64: thumbBase64,
      },
      scenes: updatedScenes,
    };
  }
}
