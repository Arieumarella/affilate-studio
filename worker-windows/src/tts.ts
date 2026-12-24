import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface VoiceoverPayload {
  voiceover_id: string;
  hook_banner_id: string;
}

export interface SubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

export function serializeVoiceoverPayload(vo: VoiceoverPayload): string {
  const voiceover_id = vo.voiceover_id.trim();
  const hook_banner_id = vo.hook_banner_id.trim();
  if (!hook_banner_id) return voiceover_id;
  return JSON.stringify({ voiceover_id, hook_banner_id });
}

export function parseVoiceoverPayload(raw: string | null | undefined): VoiceoverPayload {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { voiceover_id: '', hook_banner_id: '' };
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      return {
        voiceover_id: String(obj.voiceover_id || '').trim(),
        hook_banner_id: String(obj.hook_banner_id || '').trim(),
      };
    } catch {
      // fall through to plain text
    }
  }
  return { voiceover_id: trimmed, hook_banner_id: '' };
}

function escapeFfmpegSubPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "'\\''");
}

function escapeAssText(text: string): string {
  return text.replace(/\\/g, '').replace(/[{}]/g, '').replace(/\r?\n/g, '\\N').trim();
}

function formatAssTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const cs = Math.round((clamped - Math.floor(clamped)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

function formatSrtTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
}

function parseSrtTimestamp(raw: string): number {
  const m = raw.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!m) return 0;
  return (
    Number(m[1]) * 3600 +
    Number(m[2]) * 60 +
    Number(m[3]) +
    Number(m[4].padEnd(3, '0').slice(0, 3)) / 1000
  );
}

export function buildFallbackSrt(text: string, durationSec: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += 4) {
    chunks.push(words.slice(i, i + 4).join(' '));
  }
  const perChunk = Math.max(0.8, durationSec / chunks.length);
  return (
    chunks
      .map((chunk, idx) => {
        const start = idx * perChunk;
        const end = Math.min(durationSec, (idx + 1) * perChunk);
        return `${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${chunk}`;
      })
      .join('\n\n') + '\n'
  );
}

export function parseSrtCues(srtText: string): SubtitleCue[] {
  const blocks = srtText.replace(/\r/g, '').trim().split(/\n\n+/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const [sRaw, eRaw] = lines[timeIdx].split('-->');
    const text = lines.slice(timeIdx + 1).join(' ').trim();
    if (!text) continue;
    cues.push({
      startSec: parseSrtTimestamp(sRaw),
      endSec: parseSrtTimestamp(eRaw),
      text,
    });
  }
  return cues;
}

/**
 * Generates a single ASS overlay containing:
 * - HookTop: bright yellow pill at top-center for the first 0..2.6s (mute scrollers!)
 * - SubBottom: crisp bold white text on semi-transparent dark pill above TikTok/Shopee UI
 */
export function buildStyledAss(params: {
  cues: SubtitleCue[];
  hookBanner?: string;
}): string {
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 720',
    'PlayResY: 1280',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // HookTop: yellow pill with black bold text (high contrast on bright/dark videos)
    'Style: HookTop,Arial,34,&H00000000,&H00000000,&H0000D4FF,&H0000D4FF,-1,0,0,0,100,100,0,0,3,10,0,8,40,40,145,1',
    // SubBottom: white bold text with dark semi-transparent pill box
    'Style: SubBottom,Arial,38,&H00FFFFFF,&H0000FFFF,&H88000000,&H88000000,-1,0,0,0,100,100,0,0,3,9,0,2,45,45,235,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const events: string[] = [];
  const hook = (params.hookBanner || '').trim();
  if (hook) {
    events.push(
      `Dialogue: 2,0:00:00.00,0:00:02.60,HookTop,,0,0,0,,${escapeAssText(hook)}`,
    );
  }
  for (const cue of params.cues) {
    events.push(
      `Dialogue: 1,${formatAssTime(cue.startSec)},${formatAssTime(cue.endSec)},SubBottom,,0,0,0,,${escapeAssText(cue.text)}`,
    );
  }
  return [...header, ...events, ''].join('\n');
}

export function pickOptionalBgm(bgmDir: string | undefined): string | null {
  if (!bgmDir || !fs.existsSync(bgmDir)) return null;
  const files = fs
    .readdirSync(bgmDir, { withFileTypes: true })
    .filter((d) => d.isFile() && /\.(mp3|wav|m4a|ogg)$/i.test(d.name))
    .map((d) => path.join(bgmDir, d.name));
  if (files.length === 0) return null;
  return files[Math.floor(Math.random() * files.length)];
}

async function probeDurationSec(filePath: string, ffmpegPath: string): Promise<number> {
  const ffprobe = ffmpegPath.toLowerCase().endsWith('ffmpeg.exe')
    ? ffmpegPath.slice(0, -10) + 'ffprobe.exe'
    : ffmpegPath.toLowerCase().endsWith('ffmpeg')
      ? ffmpegPath.slice(0, -6) + 'ffprobe'
      : 'ffprobe';
  try {
    const { stdout } = await execFileAsync(
      ffprobe,
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { timeout: 10_000 },
    );
    const parsed = Number.parseFloat((stdout || '').trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 8.0;
  } catch {
    return 8.0;
  }
}

/**
 * Generates free Indonesian voiceover + styled ASS hook banner/subtitles via `edge-tts`
 * (`uv --python 3.12`) and mixes it with Flow ambience (15%) + optional royalty-free BGM (8%).
 * Never throws: returns `applied: false` on any failure so Flow video always ships safely.
 */
export async function applyIndonesianVoiceoverAndSubtitles(params: {
  inputVideo: string;
  outputVideo: string;
  text: string;
  hookBanner?: string;
  voice: string;
  rate?: string;
  ttsBin: string;
  ffmpegPath: string;
  workDir: string;
  bgmDir?: string;
  bgmVolume?: number;
}): Promise<{ applied: boolean; reason?: string; usedBgm?: boolean }> {
  const narration = params.text.trim();
  const hookBanner = (params.hookBanner || '').trim();
  if (!narration && !hookBanner) {
    return { applied: false, reason: 'voiceover_id & hook_banner_id kosong' };
  }

  fs.mkdirSync(params.workDir, { recursive: true });
  const voAudio = path.join(params.workDir, 'vo_id.mp3');
  const voSrt = path.join(params.workDir, 'vo_id.srt');
  const voAss = path.join(params.workDir, 'vo_id.ass');

  let hasVoice = false;
  if (narration) {
    const rate = (params.rate || '+14%').trim();
    const isUv = path.basename(params.ttsBin || 'uv').toLowerCase().startsWith('uv');
    const ttsArgs = [
      '--voice',
      params.voice || 'id-ID-GadisNeural',
      `--rate=${rate}`,
      '--text',
      narration,
      '--write-media',
      voAudio,
      '--write-subtitles',
      voSrt,
    ];
    const args = isUv
      ? ['run', '--no-project', '--python', '3.12', '--with', 'edge-tts', 'edge-tts', ...ttsArgs]
      : ttsArgs;

    try {
      await execFileAsync(params.ttsBin || 'uv', args, {
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        timeout: 60_000,
        maxBuffer: 4 * 1024 * 1024,
      });
      hasVoice = fs.existsSync(voAudio) && fs.statSync(voAudio).size > 0;
    } catch (err) {
      if (!hookBanner) {
        return {
          applied: false,
          reason: `edge-tts gagal: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
  }

  let cues: SubtitleCue[] = [];
  if (hasVoice) {
    if (fs.existsSync(voSrt) && fs.statSync(voSrt).size > 0) {
      cues = parseSrtCues(fs.readFileSync(voSrt, 'utf8'));
    }
    if (cues.length === 0) {
      const dur = await probeDurationSec(voAudio, params.ffmpegPath);
      cues = parseSrtCues(buildFallbackSrt(narration, dur));
    }
  }

  fs.writeFileSync(voAss, buildStyledAss({ cues, hookBanner }), 'utf8');
  const subFilter = `ass='${escapeFfmpegSubPath(voAss)}'`;
  const bgmPath = pickOptionalBgm(params.bgmDir);
  const bgmVol = params.bgmVolume ?? 0.08;

  const inputs = ['-i', params.inputVideo];
  if (hasVoice) inputs.push('-i', voAudio);
  if (bgmPath) inputs.push('-stream_loop', '-1', '-i', bgmPath);

  const runFfmpeg = async (includeSrcAudio: boolean) => {
    const audioParts: string[] = [];
    const mixLabels: string[] = [];
    let nextIdx = 1;
    if (includeSrcAudio) {
      audioParts.push('[0:a]volume=0.15[bg]');
      mixLabels.push('[bg]');
    }
    if (hasVoice) {
      audioParts.push(`[${nextIdx}:a]volume=1.15[vo]`);
      mixLabels.push('[vo]');
      nextIdx += 1;
    }
    if (bgmPath) {
      audioParts.push(`[${nextIdx}:a]volume=${bgmVol.toFixed(2)}[bgm]`);
      mixLabels.push('[bgm]');
    }

    const filterParts = [`[0:v:0]${subFilter}[vout]`];
    const mapArgs = ['-map', '[vout]'];
    if (mixLabels.length >= 2) {
      filterParts.push(...audioParts);
      filterParts.push(
        `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=2[aout]`,
      );
      mapArgs.push('-map', '[aout]');
    } else if (mixLabels.length === 1) {
      filterParts.push(...audioParts);
      mapArgs.push('-map', mixLabels[0]);
    } else {
      mapArgs.push('-map', '0:a?');
    }

    await execFileAsync(
      params.ffmpegPath,
      [
        '-y',
        ...inputs,
        '-filter_complex',
        filterParts.join(';'),
        ...mapArgs,
        '-shortest',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        params.outputVideo,
      ],
      { timeout: 120_000 },
    );
  };

  try {
    await runFfmpeg(true);
    return {
      applied: fs.existsSync(params.outputVideo) && fs.statSync(params.outputVideo).size > 0,
      usedBgm: Boolean(bgmPath),
    };
  } catch {
    try {
      await runFfmpeg(false);
      return {
        applied: fs.existsSync(params.outputVideo) && fs.statSync(params.outputVideo).size > 0,
        usedBgm: Boolean(bgmPath),
      };
    } catch (err2) {
      return {
        applied: false,
        reason: `FFmpeg overlay/VO gagal: ${err2 instanceof Error ? err2.message : String(err2)}`,
      };
    }
  }
}
