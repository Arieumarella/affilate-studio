import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ClaimedJob } from '../api';
import type { WorkerConfig } from '../config';
import { concatClips, generateThumbnail, renderPreview720p } from '../media';
import { AuthRequiredError, type AdapterContext } from './types';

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
 * Extracts the last valid JSON object from gflow stdout (tolerating any
 * warning lines printed before the JSON envelope).
 */
export function parseGflowJson(stdout: string): GflowCommandOutput | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as GflowCommandOutput;
  } catch {
    const start = trimmed.lastIndexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as GflowCommandOutput;
      } catch {
        return null;
      }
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
      stdout?: string;
      stderr?: string;
      message?: string;
    };
    const stdout = typeof e.stdout === 'string' ? e.stdout : '';
    const stderr = typeof e.stderr === 'string' ? e.stderr : e.message || '';
    const exitCode = typeof e.code === 'number' ? e.code : 1;
    return {
      exitCode,
      stdout,
      stderr,
      parsed: parseGflowJson(stdout),
    };
  }
}

function assertGflowSuccess(res: GflowRunResult, label: string): GflowCommandOutput {
  // With GFLOW_CLI_EXIT_CODES=2, exit code 3 = AuthMissing / AuthExpired.
  if (res.exitCode === 3) {
    throw new AuthRequiredError(
      `Sesi Google Flow belum login atau kedaluwarsa saat ${label}. Jalankan login-gflow.bat lalu klik "Sudah Beres, Lanjutkan".`,
    );
  }

  const parsed = res.parsed;
  if (parsed?.charged === 'maybe' || parsed?.next_action === 'reconcile') {
    const op = parsed.operation_id || parsed.media_id || 'unknown';
    throw new Error(
      `[NO_RETRY] ${label} timeout/ambigu di Google Flow (charged=maybe, operation_id=${op}). Cek riwayat Flow dulu agar kredit tidak terpotong dua kali.`,
    );
  }

  if (res.exitCode !== 0 || parsed?.succeeded === false || parsed?.status === 'fail') {
    const reasons = parsed?.failure_reasons?.join(', ') || '';
    const detail =
      parsed?.error_message ||
      reasons ||
      res.stderr.trim() ||
      res.stdout.trim() ||
      `exit code ${res.exitCode}`;
    throw new Error(`gflow gagal saat ${label} (exit ${res.exitCode}): ${detail}`);
  }

  return parsed ?? { succeeded: true };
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
    '--out-file',
    params.outFile,
    '--json',
  ];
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
  refImagePath: string;
  cfg: WorkerConfig;
  projectId?: string | null;
}): string[] {
  const args = [
    'video',
    'extend',
    params.source,
    params.prompt,
    '--aspect',
    '9:16',
    '--ref',
    params.refImagePath,
    '--yes',
    '--out-file',
    params.outFile,
    '--json',
  ];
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

  constructor(runner: GflowRunner = defaultGflowRunner) {
    this.runner = runner;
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

    // Download the exact original product reference image from STB.
    const refImagePath = await ctx.api.downloadRefImage(
      itemId,
      path.join(workDir, `ref_item_${itemId}`),
    );
    console.log(`[gflow] Foto referensi item #${itemId} siap: ${refImagePath}`);

    const sortedScenes = [...itemCtx.scenes].sort((a, b) => a.scene_no - b.scene_no);
    let projectId = extractProjectIdFromUrl(itemCtx.flow_project_url);
    let lastMediaId: string | null = null;
    let lastClipPath: string | null = null;
    const clipPathsToConcat: string[] = [];
    const updatedScenes: Array<{
      scene_no: number;
      status: string;
      clip_local_path: string;
    }> = [];

    for (const sc of sortedScenes) {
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

      const prompt = (sc.prompt_en || '').trim();
      if (!prompt) {
        throw new Error(`Scene ${sc.scene_no} item #${itemId} tidak punya prompt_en.`);
      }

      let out: GflowCommandOutput;
      if (sc.scene_no === 1 || sc.mode === 'generate' || (!lastMediaId && !lastClipPath)) {
        const args = buildI2vArgs({
          refImagePath,
          prompt,
          outFile: clipPath,
          cfg: ctx.config,
          projectId,
        });
        console.log(`[gflow] Scene ${sc.scene_no} (i2v) mulai...`);
        const res = await this.runner(args, ctx.config);
        out = assertGflowSuccess(res, `Scene ${sc.scene_no} (i2v)`);
      } else {
        const source = lastMediaId || lastClipPath!;
        const args = buildExtendArgs({
          source,
          prompt,
          outFile: clipPath,
          refImagePath,
          cfg: ctx.config,
          projectId,
        });
        console.log(`[gflow] Scene ${sc.scene_no} (extend dari ${source}) mulai...`);
        const res = await this.runner(args, ctx.config);
        out = assertGflowSuccess(res, `Scene ${sc.scene_no} (extend)`);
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

    const previewPath = path.join(workDir, `preview720p_job_${job.id}.mp4`);
    const thumbPath = path.join(workDir, `thumb_job_${job.id}.jpg`);
    await renderPreview720p(combinedRawPath, previewPath, ctx.config.ffmpegPath);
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
