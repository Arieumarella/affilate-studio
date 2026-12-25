import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensureConnectedDevice, findAdbBin } from './common.mjs';

function main() {
  const videoArg = process.argv[2];
  if (!videoArg) {
    console.error('Pemakaian: node push-to-device.mjs <path-video.mp4>');
    process.exit(2);
  }
  const localPath = path.resolve(videoArg);
  if (!fs.existsSync(localPath)) {
    console.error(`File tidak ditemukan: ${localPath}`);
    process.exit(2);
  }

  const adbBin = findAdbBin();
  const serial = ensureConnectedDevice(adbBin);
  const remoteDir = '/sdcard/DCIM/AffiliateStudio';
  const remoteFile = `${remoteDir}/${path.basename(localPath)}`;

  execFileSync(adbBin, ['-s', serial, 'shell', 'mkdir', '-p', remoteDir], { stdio: 'ignore' });
  execFileSync(adbBin, ['-s', serial, 'push', localPath, remoteFile], { stdio: 'inherit' });
  execFileSync(
    adbBin,
    [
      '-s',
      serial,
      'shell',
      'am',
      'broadcast',
      '-a',
      'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
      '-d',
      `file://${remoteFile}`,
    ],
    { stdio: 'ignore' },
  );

  console.log(`\n[OK] Video terkirim ke ${serial}: ${remoteFile}`);
  console.log('Buka aplikasi TikTok/Shopee -> pilih video paling atas -> pasang keranjang kuning -> Posting manual.');
}

main();
