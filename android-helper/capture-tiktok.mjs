import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  checkCaptchaOrAuth,
  ensureConnectedDevice,
  findAdbBin,
  summarizeUiXml,
} from './common.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const capturesDir = path.join(__dirname, 'captures');

function waitEnter(promptText) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(promptText, () => {
      rl.close();
      resolve();
    });
  });
}

function captureOnce(adbBin, serial, label) {
  fs.mkdirSync(capturesDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const base = `${stamp}_${label}`;
  const remoteXml = `/sdcard/as_dump_${label}.xml`;
  const localXml = path.join(capturesDir, `${base}.xml`);
  const localPng = path.join(capturesDir, `${base}.png`);

  // Screenshot via exec-out binary stream
  const pngBuf = execFileSync(adbBin, ['-s', serial, 'exec-out', 'screencap', '-p'], {
    maxBuffer: 32 * 1024 * 1024,
    timeout: 20000,
  });
  fs.writeFileSync(localPng, pngBuf);

  // UI hierarchy XML dump (read-only)
  execFileSync(adbBin, ['-s', serial, 'shell', 'uiautomator', 'dump', remoteXml], {
    stdio: 'ignore',
    timeout: 25000,
  });
  const xmlText = execFileSync(adbBin, ['-s', serial, 'shell', 'cat', remoteXml], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15000,
  });
  try {
    execFileSync(adbBin, ['-s', serial, 'shell', 'rm', '-f', remoteXml], {
      stdio: 'ignore',
      timeout: 5000,
    });
  } catch {
    // ignore cleanup warning
  }
  fs.writeFileSync(localXml, xmlText, 'utf8');

  const blocker = checkCaptchaOrAuth(xmlText);
  if (blocker) {
    console.warn(`[PERINGATAN] Terdeteksi layar verifikasi/login ("${blocker}"). Berhenti — selesaikan manual di layar dulu!`);
  }

  const nodes = summarizeUiXml(xmlText);
  console.log(`\n[OK] Capture "${label}" tersimpan:`);
  console.log(`  PNG : ${localPng} (${Math.round(pngBuf.length / 1024)} KB)`);
  console.log(`  XML : ${localXml} (${Math.round(xmlText.length / 1024)} KB, ${nodes.length} teks terbaca)`);
  console.log('  Contoh teks teratas:');
  for (const n of nodes.slice(0, 12)) {
    const ridShort = n.rid ? ` [${n.rid.split(':id/')[1] || n.rid}]` : '';
    console.log(`   - ${n.label.slice(0, 70)}${ridShort}`);
  }
  return { localPng, localXml, blocker };
}

async function main() {
  const args = process.argv.slice(2);
  const labelIdx = args.indexOf('--label');
  const singleLabel = labelIdx >= 0 ? args[labelIdx + 1] : null;

  const adbBin = findAdbBin();
  const serial = ensureConnectedDevice(adbBin);
  console.log(`[adb] Terhubung ke device: ${serial} (via ${adbBin})`);

  if (singleLabel) {
    captureOnce(adbBin, serial, singleLabel);
    return;
  }

  console.log('\nMode Capture TikTok Shop Affiliate (Read-Only):');
  console.log('1) Buka TikTok -> TikTok Shop untuk Kreator -> Marketplace Produk (hasil pencarian 1 keyword).');
  await waitEnter('   Tekan ENTER saat daftar produk sudah tampil di layar...');
  const r1 = captureOnce(adbBin, serial, 'list');
  if (r1.blocker) return;

  console.log('\n2) Tap salah satu produk agar halaman DETAIL PRODUK (foto, komisi, terjual) tampil.');
  await waitEnter('   Tekan ENTER saat detail produk sudah tampil di layar...');
  captureOnce(adbBin, serial, 'detail');

  console.log('\nSelesai! File PNG + XML siap dibaca di folder captures\\ untuk dibuatkan parser otomatis.');
}

main().catch((err) => {
  console.error('[ERROR]', err instanceof Error ? err.message : err);
  process.exit(1);
});
