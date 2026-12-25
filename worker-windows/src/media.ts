import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function checkFfmpeg(ffmpegPath = 'ffmpeg'): Promise<boolean> {
  try {
    await execFileAsync(ffmpegPath, ['-version'], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Transcodes a raw vertical clip into a lightweight 720p H.264 preview
 * optimized for instant browser scrubbing (+faststart).
 */
export async function renderPreview720p(
  inputPath: string,
  outputPath: string,
  ffmpegPath = 'ffmpeg',
  stripAudio = false,
): Promise<void> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const audioArgs = stripAudio ? ['-an'] : ['-c:a', 'aac', '-b:a', '128k'];
  await execFileAsync(
    ffmpegPath,
    [
      '-y',
      '-i',
      inputPath,
      '-vf',
      'scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '24',
      '-pix_fmt',
      'yuv420p',
      ...audioArgs,
      '-movflags',
      '+faststart',
      outputPath,
    ],
    { timeout: 120_000 },
  );
}

/**
 * Extracts a JPG thumbnail frame from the preview video.
 */
export async function generateThumbnail(
  inputPath: string,
  outputPath: string,
  ffmpegPath = 'ffmpeg',
): Promise<void> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  await execFileAsync(
    ffmpegPath,
    [
      '-y',
      '-i',
      inputPath,
      '-ss',
      '00:00:00.5',
      '-vframes',
      '1',
      '-q:v',
      '3',
      outputPath,
    ],
    { timeout: 30_000 },
  );
}

/**
 * Concatenates multiple rendered scene clips into a single vertical video.
 */
export async function concatClips(
  clipPaths: string[],
  outputPath: string,
  ffmpegPath = 'ffmpeg',
): Promise<void> {
  if (clipPaths.length === 0) {
    throw new Error('Tidak ada clip untuk digabungkan');
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  if (clipPaths.length === 1) {
    fs.copyFileSync(clipPaths[0], outputPath);
    return;
  }

  const listPath = `${outputPath}.concat.txt`;
  const lines = clipPaths
    .map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
    .join('\n');
  fs.writeFileSync(listPath, lines, 'utf8');
  try {
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listPath,
        '-c',
        'copy',
        outputPath,
      ],
      { timeout: 120_000 },
    );
  } finally {
    try {
      fs.unlinkSync(listPath);
    } catch {
      // ignore temp cleanup failure
    }
  }
}

/**
 * Removes raw .mp4 archives older than retentionDays to save disk space.
 */
export function cleanupOldRawVideos(rawDir: string, retentionDays: number): number {
  if (!fs.existsSync(rawDir)) return 0;
  const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  let removed = 0;

  const sweepDir = (dir: string, isSubdir: boolean) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith('item_')) {
          sweepDir(fullPath, true);
          try {
            if (fs.readdirSync(fullPath).length === 0) {
              const stat = fs.statSync(fullPath);
              if (stat.mtimeMs < cutoffMs) {
                fs.rmdirSync(fullPath);
              }
            }
          } catch {
            // ignore busy/unreadable directory
          }
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const lower = entry.name.toLowerCase();
      if (
        !lower.endsWith('.mp4') &&
        !lower.endsWith('.jpg') &&
        !lower.endsWith('.png') &&
        !lower.endsWith('.webp') &&
        !lower.endsWith('.txt')
      ) {
        continue;
      }
      try {
        const stat = fs.statSync(fullPath);
        if (stat.mtimeMs < cutoffMs) {
          fs.unlinkSync(fullPath);
          removed += 1;
        }
      } catch {
        // ignore unreadable entry
      }
    }
    void isSubdir;
  };

  sweepDir(rawDir, false);
  return removed;
}

/**
 * Generates a short vertical 720x1280 test clip via ffmpeg when available,
 * otherwise writes a minimal valid fallback placeholder buffer for mock runs.
 */
export async function generateMockVideoAndThumb(
  rawVideoPath: string,
  previewVideoPath: string,
  thumbPath: string,
  ffmpegPath = 'ffmpeg',
): Promise<{ usedFfmpeg: boolean }> {
  fs.mkdirSync(path.dirname(rawVideoPath), { recursive: true });
  fs.mkdirSync(path.dirname(previewVideoPath), { recursive: true });
  fs.mkdirSync(path.dirname(thumbPath), { recursive: true });

  const hasFfmpeg = await checkFfmpeg(ffmpegPath);
  if (hasFfmpeg) {
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x1e293b:s=720x1280:d=2:r=24',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        rawVideoPath,
      ],
      { timeout: 30_000 },
    );
    await renderPreview720p(rawVideoPath, previewVideoPath, ffmpegPath);
    await generateThumbnail(previewVideoPath, thumbPath, ffmpegPath);
    return { usedFfmpeg: true };
  }

  // Fallback placeholder bytes when ffmpeg is not installed on dev/test host.
  const stubMp4 = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');
  fs.writeFileSync(rawVideoPath, stubMp4);
  fs.writeFileSync(previewVideoPath, stubMp4);
  // 1x1 valid PNG pixel
  const stubPng = Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082',
    'hex',
  );
  fs.writeFileSync(thumbPath, stubPng);
  return { usedFfmpeg: false };
}
