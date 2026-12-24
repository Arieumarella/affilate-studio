import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

export type WorkerMode = 'mock' | 'hybrid' | 'pro' | 'live';

export interface WorkerConfig {
  studioApiUrl: string;
  workerId: string;
  workerToken: string;
  cfAccessClientId: string | null;
  cfAccessClientSecret: string | null;
  workerMode: WorkerMode;
  heartbeatIntervalMs: number;
  chromeProfileDir: string;
  rawVideosDir: string;
  debugArtifactsDir: string;
  lockFile: string;
  rawVideoRetentionDays: number;
  ffmpegPath: string;
  configDir: string;
  // gflow-cli settings (Google Flow)
  gflowBin: string;
  gflowHome: string;
  gflowProfile: string;
  gflowModel: string;
  gflowRenderMode: 'r2v' | 'i2v';
  gflowMaxRefs: number;
  gflowDuration: string;
  gflowStripAudio: boolean;
  gflowMaxCredits: number | null;
  gflowExtendWithRef: boolean;
  gflowBrowserVisibility: 'auto' | 'headed' | 'headless';
  gflowExtendVisibility: 'auto' | 'headed' | 'headless';
  gflowTimeoutMs: number;
  // Indonesian TTS voiceover + FFmpeg styled subtitle/hook banner + optional BGM
  enableIdVoiceover: boolean;
  idVoiceoverVoice: string;
  idVoiceoverRate: string;
  idVoiceoverBin: string;
  bgmDir: string;
  bgmVolume: number;
  // gemini-webapi settings (Gemini Web Pro, zero-F12 cookies via login-gemini.bat)
  geminiBridgeBin: string;
  geminiModel: string;
  geminiCookiesFile: string;
  geminiTimeoutMs: number;
  // Browser launch for research/login. "cdp" = spawn real Chrome ourselves and
  // attach via CDP (Shopee CAPTCHA requires it). "playwright" = launchPersistentContext.
  chromeLaunchMode: 'cdp' | 'playwright';
  chromeCdpPort: number;
  // Browser channel for Playwright launch mode (real Chrome required by Shopee anti-bot)
  chromeChannel: string;
}

export function loadConfig(): WorkerConfig {
  const rootDir = path.resolve(__dirname, '..');
  const configDir = path.join(rootDir, 'config');
  const envPath = path.join(configDir, 'worker.env');

  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  } else {
    dotenv.config();
  }

  const studioApiUrl = (process.env.STUDIO_API_URL || '').trim().replace(/\/+$/, '');
  if (!studioApiUrl) {
    throw new Error('STUDIO_API_URL wajib diisi di config/worker.env');
  }

  const workerToken = (process.env.WORKER_TOKEN || '').trim();
  if (!workerToken) {
    throw new Error('WORKER_TOKEN wajib diisi di config/worker.env');
  }

  const cfId = (process.env.CF_ACCESS_CLIENT_ID || '').trim() || null;
  const cfSecret = (process.env.CF_ACCESS_CLIENT_SECRET || '').trim() || null;
  if (Boolean(cfId) !== Boolean(cfSecret)) {
    throw new Error('CF_ACCESS_CLIENT_ID dan CF_ACCESS_CLIENT_SECRET harus diset berpasangan');
  }

  const modeRaw = (process.env.WORKER_MODE || 'mock').trim().toLowerCase();
  const workerMode: WorkerMode =
    modeRaw === 'live'
      ? 'live'
      : modeRaw === 'pro'
        ? 'pro'
        : modeRaw === 'hybrid'
          ? 'hybrid'
          : 'mock';

  const heartbeatIntervalMs = Math.max(
    1000,
    Number.parseInt(process.env.HEARTBEAT_INTERVAL_MS || '4000', 10) || 4000,
  );
  const rawVideoRetentionDays = Math.max(
    1,
    Number.parseInt(process.env.RAW_VIDEO_RETENTION_DAYS || '10', 10) || 10,
  );

  const maxCreditsRaw = (process.env.GFLOW_MAX_CREDITS || '').trim();
  const parsedCredits = maxCreditsRaw ? Number.parseInt(maxCreditsRaw, 10) : NaN;
  const gflowMaxCredits =
    Number.isFinite(parsedCredits) && parsedCredits > 0 ? parsedCredits : null;

  const visRaw = (process.env.GFLOW_BROWSER_VISIBILITY || 'auto').trim().toLowerCase();
  const gflowBrowserVisibility: 'auto' | 'headed' | 'headless' =
    visRaw === 'headed' ? 'headed' : visRaw === 'headless' ? 'headless' : 'auto';

  // Verified live on flow.google.com: video extend requires headed mode to avoid
  // headless UI ambiguity (charged=maybe). Allow override via GFLOW_EXTEND_VISIBILITY.
  const extVisRaw = (process.env.GFLOW_EXTEND_VISIBILITY || 'headed').trim().toLowerCase();
  const gflowExtendVisibility: 'auto' | 'headed' | 'headless' =
    extVisRaw === 'headless' ? 'headless' : extVisRaw === 'auto' ? 'auto' : 'headed';

  const gflowTimeoutMs = Math.max(
    60_000,
    Number.parseInt(process.env.GFLOW_TIMEOUT_MS || '600000', 10) || 600_000,
  );

  const geminiTimeoutMs = Math.max(
    30_000,
    Number.parseInt(process.env.GEMINI_TIMEOUT_MS || '360000', 10) || 360_000,
  );

  const gflowRenderModeRaw = (process.env.GFLOW_RENDER_MODE || 'r2v').trim().toLowerCase();
  const gflowRenderMode: 'r2v' | 'i2v' = gflowRenderModeRaw === 'i2v' ? 'i2v' : 'r2v';
  const gflowMaxRefs = Math.min(
    7,
    Math.max(1, Number.parseInt(process.env.GFLOW_MAX_REFS || '3', 10) || 3),
  );
  const gflowDuration = (process.env.GFLOW_DURATION || '12').trim();
  const stripAudioRaw = (process.env.GFLOW_STRIP_AUDIO || '1').trim().toLowerCase();
  const gflowStripAudio = stripAudioRaw !== '0' && stripAudioRaw !== 'false' && stripAudioRaw !== 'no';
  const voRaw = (process.env.ENABLE_ID_VOICEOVER || '0').trim().toLowerCase();
  const enableIdVoiceover = voRaw === '1' || voRaw === 'true' || voRaw === 'yes';
  const bgmVolRaw = Number.parseFloat(process.env.BGM_VOLUME || '0.08');
  const bgmVolume = Number.isFinite(bgmVolRaw) ? Math.min(0.5, Math.max(0, bgmVolRaw)) : 0.08;

  return {
    studioApiUrl,
    workerId: (process.env.WORKER_ID || 'default').trim(),
    workerToken,
    cfAccessClientId: cfId,
    cfAccessClientSecret: cfSecret,
    workerMode,
    heartbeatIntervalMs,
    chromeProfileDir:
      (process.env.CHROME_PROFILE_DIR || '').trim() ||
      path.join(rootDir, 'chrome_profile'),
    rawVideosDir:
      (process.env.RAW_VIDEOS_DIR || '').trim() || path.join(rootDir, 'raw_videos'),
    debugArtifactsDir:
      (process.env.DEBUG_ARTIFACTS_DIR || '').trim() ||
      path.join(rootDir, 'debug_artifacts'),
    lockFile:
      (process.env.LOCK_FILE || '').trim() || path.join(rootDir, 'worker.lock'),
    rawVideoRetentionDays,
    ffmpegPath: (process.env.FFMPEG_PATH || 'ffmpeg').trim(),
    configDir,
    gflowBin: (process.env.GFLOW_BIN || 'gflow').trim(),
    gflowHome:
      (process.env.GFLOW_CLI_HOME || '').trim() || path.join(rootDir, 'gflow_home'),
    gflowProfile: (process.env.GFLOW_PROFILE || 'default').trim(),
    gflowModel: (process.env.GFLOW_MODEL || 'omni-1.2-flash').trim(),
    gflowRenderMode,
    gflowMaxRefs,
    gflowDuration,
    gflowStripAudio,
    gflowMaxCredits,
    gflowExtendWithRef:
      (process.env.GFLOW_EXTEND_WITH_REF || '').trim() === '1' ||
      (process.env.GFLOW_EXTEND_WITH_REF || '').trim().toLowerCase() === 'true',
    gflowBrowserVisibility,
    gflowExtendVisibility,
    gflowTimeoutMs,
    enableIdVoiceover,
    idVoiceoverVoice: (process.env.ID_VOICEOVER_VOICE || 'id-ID-GadisNeural').trim(),
    idVoiceoverRate: (process.env.ID_VOICEOVER_RATE || '+14%').trim(),
    idVoiceoverBin: (process.env.ID_VOICEOVER_BIN || 'uv').trim(),
    bgmDir: (process.env.BGM_DIR || '').trim() || path.join(rootDir, 'bgm'),
    bgmVolume,
    geminiBridgeBin: (process.env.GEMINI_BRIDGE_BIN || 'uv').trim(),
    geminiModel: (process.env.GEMINI_MODEL || 'gemini-helium').trim(),
    geminiCookiesFile:
      (process.env.GEMINI_COOKIES_FILE || '').trim() ||
      path.join(configDir, 'gemini_cookies.json'),
    geminiTimeoutMs,
    chromeLaunchMode:
      (process.env.CHROME_LAUNCH_MODE || 'cdp').trim().toLowerCase() === 'playwright'
        ? 'playwright'
        : 'cdp',
    chromeCdpPort: Number.parseInt(process.env.CHROME_CDP_PORT || '9222', 10) || 9222,
    chromeChannel: (process.env.CHROME_CHANNEL || 'chrome').trim(),
  };
}

export function loadJsonConfig<T>(configDir: string, filename: string): T {
  const fullPath = path.join(configDir, filename);
  const raw = fs.readFileSync(fullPath, 'utf8');
  return JSON.parse(raw) as T;
}

export function loadPromptTemplate(configDir: string): string {
  const fullPath = path.join(configDir, 'gemini_prompt_template.txt');
  return fs.readFileSync(fullPath, 'utf8');
}
