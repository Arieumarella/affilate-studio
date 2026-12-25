import readline from 'node:readline';
import { loadConfig, loadJsonConfig } from './config';
import { acquireWorkerLock } from './lock';
import { disposeBrowser, launchIsolatedBrowser } from './browser';

interface SelectorEntryUrl {
  entry_url?: string;
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const lock = acquireWorkerLock(cfg.lockFile);
  console.log(`[login] Membuka Chromium profil terisolasi: ${cfg.chromeProfileDir}`);

  const ctx = await launchIsolatedBrowser(cfg);
  try {
    const urls = [
      loadJsonConfig<SelectorEntryUrl>(cfg.configDir, 'tiktok_affiliate_selectors.json')
        .entry_url,
      loadJsonConfig<SelectorEntryUrl>(cfg.configDir, 'shopee_affiliate_selectors.json')
        .entry_url,
      loadJsonConfig<SelectorEntryUrl>(cfg.configDir, 'gemini_selectors.json').entry_url,
      loadJsonConfig<SelectorEntryUrl>(cfg.configDir, 'flow_selectors.json').entry_url,
    ].filter((u): u is string => Boolean(u));

    const pages = ctx.pages();
    const firstPage = pages[0] ?? (await ctx.newPage());
    if (urls[0]) {
      await firstPage.goto(urls[0]).catch(() => undefined);
    }
    for (const url of urls.slice(1)) {
      const p = await ctx.newPage();
      await p.goto(url).catch(() => undefined);
    }

    console.log(
      '[login] Silakan login ke TikTok Affiliate, Shopee Affiliate, Gemini Web, dan Google Flow di jendela Chromium.',
    );
    console.log('[login] Setelah selesai login semuanya, tekan ENTER di jendela ini untuk menutup.');

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    await new Promise<void>((resolve) => {
      rl.question('', () => resolve());
    });
    rl.close();
    console.log('[login] Selesai. Profil login tersimpan aman.');
  } finally {
    await ctx.close().catch(() => undefined);
    disposeBrowser();
    lock.release();
  }
}

main().catch((err) => {
  console.error('[login] Gagal:', err);
  disposeBrowser();
  process.exit(1);
});
