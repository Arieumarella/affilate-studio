import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function escapeFfmpegSubPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "'\\''");
}

function formatSrtTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Splits Indonesian narration into readable 3-4 word subtitle chunks evenly across `durationSec`.
 */
export function buildFallbackSrt(text: string, durationSec: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += 4) {
    chunks.push(words.slice(i, i + 4).join(' '));
  }
  const perChunk = Math.max(0.8, durationSec / chunks.length);
  return chunks
    .map((chunk, idx) => {
      const start = idx * perChunk;
      const end = Math.min(durationSec, (idx + 1) * perChunk);
      return `${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${chunk}`;
    })
    .join('\n\n') + '\n';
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
 * Generates free Indonesian voiceover + SRT via `edge-tts` (`uv --python 3.12`)
 * and mixes it into `inputVideo` (ducking original audio to 15% + clean bottom subtitle).
 * Never throws: returns `applied: false` on any failure so Flow video always ships safely.
 */
export async function applyIndonesianVoiceoverAndSubtitles(params: {
  inputVideo: string;
  outputVideo: string;
  text: string;
  voice: string;
  ttsBin: string;
  ffmpegPath: string;
  workDir: string;
}): Promise<{ applied: boolean; reason?: string }> {
  const narration = params.text.trim();
  if (!narration) {
    return { applied: false, reason: 'voiceover_id kosong' };
  }

  fs.mkdirSync(params.workDir, { recursive: true });
  const voAudio = path.join(params.workDir, 'vo_id.mp3');
  const voSrt = path.join(params.workDir, 'vo_id.srt');

  const isUv = path.basename(params.ttsBin || 'uv').toLowerCase().startsWith('uv');
  const args = isUv
    ? [
        'run',
        '--no-project',
        '--python',
        '3.12',
        '--with',
        'edge-tts',
        'edge-tts',
        '--voice',
        params.voice || 'id-ID-GadisNeural',
        '--rate=+8%',
        '--text',
        narration,
        '--write-media',
        voAudio,
        '--write-subtitles',
        voSrt,
      ]
    : [
        '--voice',
        params.voice || 'id-ID-GadisNeural',
        '--rate=+8%',
        '--text',
        narration,
        '--write-media',
        voAudio,
        '--write-subtitles',
        voSrt,
      ];

  try {
    await execFileAsync(params.ttsBin || 'uv', args, {
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch (err) {
    return {
      applied: false,
      reason: `edge-tts gagal: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!fs.existsSync(voAudio) || fs.statSync(voAudio).size === 0) {
    return { applied: false, reason: 'file audio TTS kosong' };
  }

  if (!fs.existsSync(voSrt) || fs.statSync(voSrt).size === 0) {
    const dur = await probeDurationSec(voAudio, params.ffmpegPath);
    fs.writeFileSync(voSrt, buildFallbackSrt(narration, dur), 'utf8');
  }

  const subFilter =
    `subtitles='${escapeFfmpegSubPath(voSrt)}':force_style='FontName=Arial,FontSize=16,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,Shadow=1,Alignment=2,MarginV=120'`;

  try {
    await execFileAsync(
      params.ffmpegPath,
      [
        '-y',
        '-i',
        params.inputVideo,
        '-i',
        voAudio,
        '-filter_complex',
        `[0:v:0]${subFilter}[vout];[0:a]volume=0.15[bg];[1:a]volume=1.15[vo];[bg][vo]amix=inputs=2:duration=first:dropout_transition=2[aout]`,
        '-map',
        '[vout]',
        '-map',
        '[aout]',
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
    if (!fs.existsSync(params.outputVideo) || fs.statSync(params.outputVideo).size === 0) {
      return { applied: false, reason: 'output FFmpeg VO kosong' };
    }
    return { applied: true };
  } catch {
    // Retry without assuming source video has an audio track ([0:a]).
    try {
      await execFileAsync(
        params.ffmpegPath,
        [
          '-y',
          '-i',
          params.inputVideo,
          '-i',
          voAudio,
          '-vf',
          subFilter,
          '-map',
          '0:v:0',
          '-map',
          '1:a:0',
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
      return { applied: fs.existsSync(params.outputVideo) };
    } catch (err2) {
      return {
        applied: false,
        reason: `FFmpeg VO/subtitle gagal: ${err2 instanceof Error ? err2.message : String(err2)}`,
      };
    }
  }
}
