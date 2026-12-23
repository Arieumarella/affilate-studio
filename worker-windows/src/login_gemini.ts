import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { disposeBrowser, launchIsolatedBrowser } from './browser';
import { loadConfig } from './config';
import { acquireWorkerLock } from './lock';

/**
 * Zero-F12 login helper for Gemini Web (gemini_webapi).
 * Opens the isolated headed Chrome window to gemini.google.com/app, lets the
 * user sign in normally once, then exports __Secure-1PSID / __Secure-1PSIDTS
 * to config/gemini_cookies.json (gitignored, excluded from worker ZIP).
 */
async function main(): Promise<void> {
  const cfg = loadConfig();
  const lock = acquireWorkerLock(cfg.lockFile);
  console.log(`[login-gemini] Membuka Chrome profil terisolasi: ${cfg.chromeProfileDir}`);

  const ctx = await launchIsolatedBrowser(cfg);
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto('https://gemini.google.com/app').catch(() => undefined);

    console.log('');
    console.log('[login-gemini] 1. Login ke akun Google Pro Anda di jendela Chrome.');
    console.log('[login-gemini] 2. Pastikan halaman chat Gemini Web sudah terbuka normal.');
    console.log('[login-gemini] 3. Kembali ke jendela ini lalu tekan ENTER.');

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    await new Promise<void>((resolve) => {
      rl.question('', () => resolve());
    });
    rl.close();

    await page.waitForTimeout(1500).catch(() => undefined);
    const rawCookies = await ctx.cookies(['https://gemini.google.com', 'https://google.com']);
    // Deduplicate cookies, preferring .google.com domain when duplicates exist.
    const cookieMap: Record<string, string> = {};
    for (const c of rawCookies) {
      if (!c.name || !c.value) continue;
      if (!(c.name in cookieMap) || c.domain.endsWith('.google.com')) {
        cookieMap[c.name] = c.value;
      }
    }
    const psid = cookieMap['__Secure-1PSID'] || '';
    const psidts = cookieMap['__Secure-1PSIDTS'] || '';
    const psidcc = cookieMap['__Secure-1PSIDCC'] || '';

    if (!psid) {
      throw new Error(
        'Cookie __Secure-1PSID belum ditemukan. Pastikan sudah login ke gemini.google.com sebelum menekan ENTER.',
      );
    }
    if (!psidts) {
      console.warn(
        '[login-gemini] PERINGATAN: __Secure-1PSIDTS kosong! Kirim 1 chat singkat di Gemini Web dulu lalu jalankan ulang login-gemini.bat bila muncul 401.',
      );
    }

    fs.mkdirSync(path.dirname(cfg.geminiCookiesFile), { recursive: true });
    // Clear isolated gemini_webapi cache so the freshly saved cookies are never shadowed by old cache files.
    const cacheDir = path.join(path.dirname(cfg.geminiCookiesFile), '.gwa_cache');
    fs.rmSync(cacheDir, { recursive: true, force: true });
    fs.writeFileSync(
      cfg.geminiCookiesFile,
      JSON.stringify(
        {
          secure_1psid: psid,
          secure_1psidts: psidts,
          cookies: cookieMap,
          saved_at: new Date().toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    );
    console.log(
      `[login-gemini] Sesi berhasil disimpan ke ${cfg.geminiCookiesFile} (1PSID=${psid.length}, 1PSIDTS=${psidts.length}, 1PSIDCC=${psidcc.length}, total=${Object.keys(cookieMap).length} cookies)`,
    );
    console.log('[login-gemini] (Tanpa F12 manual. Jangan bagikan/commit file cookie ini.)');
  } finally {
    await ctx.close().catch(() => undefined);
    disposeBrowser();
    lock.release();
  }
}

main().catch((err) => {
  console.error('[login-gemini] Gagal:', err instanceof Error ? err.message : err);
  disposeBrowser();
  process.exit(1);
});
