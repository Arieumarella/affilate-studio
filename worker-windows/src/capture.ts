import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { BrowserContext, Page, Response } from 'playwright';
import { disposeBrowser, launchIsolatedBrowser } from './browser';
import { loadConfig, loadJsonConfig } from './config';
import { acquireWorkerLock } from './lock';

/**
 * TEMPORARY dev tool (Milestone 4 capture step).
 * Opens the isolated headed Chromium, lets the user log in and perform one
 * normal research flow manually, and records JSON responses + click metadata
 * so selectors / endpoint patterns / field maps can be written into config JSON.
 *
 * Never records request headers, cookies, password fields, or request bodies.
 */

interface EntryUrlConfig {
  entry_url?: string;
}

type Platform = 'tiktok' | 'shopee';

const FILE_BY_PLATFORM: Record<Platform, string> = {
  tiktok: 'tiktok_affiliate_selectors.json',
  shopee: 'shopee_affiliate_selectors.json',
};

const SKIP_URL_PARTS = [
  'accounts.google.com',
  'google-analytics.com',
  'googletagmanager.com',
  'doubleclick.net',
  'facebook.net',
  'sentry.io',
  'hotjar',
  'clarity.ms',
  'mon.tiktokv.com',
  'monitor_web',
  'monitor_browser',
  'googleadservices',
  'google.com/measurement',
  'analytics.google.com',
  'dem.shopee.com',
  'ubt.tracking',
  'monitor-report',
  'df.infra.sz.shopee.co.id',
  'content.garena.com',
  'api-verification.tiktokshop.com',
  'translate/',
  'mkt-web-sdk',
  'sf16-website-login',
  'seller.tiktok.com',
  'deo.shopeemobile.com',
  '/login',
  '/passport',
  'captcha',
];

const SENSITIVE_PAGE_PARTS = [
  'accounts.google.com',
  'login',
  'passport',
  'signin',
  'verify',
  'captcha',
];

// Request signatures / device ids are ephemeral but should never leave the laptop.
const SENSITIVE_QUERY_PARAMS = [
  'mstoken',
  'x-bogus',
  'x-gnarly',
  'x-tts-oec-bsid',
  'device_id',
  '_signature',
  'sign',
  'signature',
  'token',
  'access_token',
  'refresh_token',
  'csrf',
  'csrf_token',
  's_v_web_id',
];

function sanitizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    for (const key of Array.from(u.searchParams.keys())) {
      if (SENSITIVE_QUERY_PARAMS.includes(key.toLowerCase())) {
        u.searchParams.delete(key);
      }
    }
    return u.toString();
  } catch {
    return raw;
  }
}

function isSensitiveUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return SENSITIVE_PAGE_PARTS.some((p) => lower.includes(p));
}

function shouldSkipResponse(url: string, contentType: string): boolean {
  const lower = url.toLowerCase();
  if (SKIP_URL_PARTS.some((p) => lower.includes(p))) return true;
  if (/\.(png|jpe?g|webp|gif|svg|ico|woff2?|ttf|css|js|mp4)(\?|$)/.test(lower)) return true;
  if (contentType.includes('text/css') || contentType.includes('javascript')) return true;
  return false;
}

async function main(): Promise<void> {
  const arg = (process.argv[2] || 'both').trim().toLowerCase();
  const platforms: Platform[] =
    arg === 'tiktok' ? ['tiktok'] : arg === 'shopee' ? ['shopee'] : ['tiktok', 'shopee'];

  const cfg = loadConfig();
  const lock = acquireWorkerLock(cfg.lockFile);
  fs.mkdirSync(cfg.debugArtifactsDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = path.join(cfg.debugArtifactsDir, `capture_${arg}_${ts}.jsonl`);
  let lineCount = 0;
  let bodyCount = 0;

  const record = (obj: Record<string, unknown>) => {
    fs.appendFileSync(outPath, `${JSON.stringify({ ts: new Date().toISOString(), ...obj })}\n`, 'utf8');
    lineCount += 1;
  };

  console.log(`[capture] Output: ${outPath}`);
  console.log(
    `[capture] Membuka browser profil terisolasi: ${cfg.chromeProfileDir} (mode=${cfg.chromeLaunchMode}, cdp_port=${cfg.chromeCdpPort})`,
  );
  const ctx: BrowserContext = await launchIsolatedBrowser(cfg);

  await ctx.exposeBinding('__captureEvent', (source, payload: unknown) => {
    try {
      const pageUrl = source?.page?.url?.() || '';
      if (isSensitiveUrl(pageUrl)) return;
      record({ type: 'ui_event', page_url: sanitizeUrl(pageUrl), ...(payload as Record<string, unknown>) });
    } catch {
      // recorder must never break the page
    }
  });

  await ctx.addInitScript(() => {
    const w = window as unknown as { __capInstalled?: boolean; __captureEvent?: (p: unknown) => void };
    if (w.__capInstalled) return;
    w.__capInstalled = true;

    const isSensitive = () => {
      const u = location.href.toLowerCase();
      return ['accounts.google.com', 'login', 'passport', 'signin', 'verify', 'captcha'].some((p) =>
        u.includes(p),
      );
    };

    const describe = (el: Element | null): Record<string, unknown> | null => {
      if (!el || !(el instanceof Element)) return null;
      if (el instanceof HTMLInputElement && el.type === 'password') return null;
      const form = el.closest('form');
      if (form && form.querySelector('input[type="password"]')) return null;
      const html = el.outerHTML || '';
      return {
        tag: el.tagName.toLowerCase(),
        id: el.id || undefined,
        classes: Array.from(el.classList).slice(0, 6),
        role: el.getAttribute('role') || undefined,
        aria_label: el.getAttribute('aria-label') || undefined,
        data_testid: el.getAttribute('data-testid') || el.getAttribute('data-test-id') || undefined,
        name: el.getAttribute('name') || undefined,
        type: el.getAttribute('type') || undefined,
        placeholder: el.getAttribute('placeholder') || undefined,
        text: ((el as HTMLElement).innerText || (el as HTMLInputElement).value || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120),
        outer_html: html.slice(0, 1400),
      };
    };

    const chain = (el: Element | null): Array<Record<string, unknown>> => {
      const out: Array<Record<string, unknown>> = [];
      let cur: Element | null = el;
      for (let i = 0; i < 5 && cur; i++) {
        out.push({
          tag: cur.tagName.toLowerCase(),
          id: cur.id || undefined,
          role: cur.getAttribute('role') || undefined,
          aria_label: cur.getAttribute('aria-label') || undefined,
          data_testid: cur.getAttribute('data-testid') || undefined,
          classes: Array.from(cur.classList).slice(0, 4),
          text: ((cur as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        });
        cur = cur.parentElement;
      }
      return out;
    };

    document.addEventListener(
      'click',
      (ev) => {
        if (isSensitive()) return;
        const target = ev.target instanceof Element ? ev.target : null;
        const interactive =
          target?.closest('button, a, [role="button"], [role="tab"], [role="option"], input, label') ||
          target;
        w.__captureEvent?.({
          event: 'click',
          target: describe(target),
          interactive: describe(interactive),
          chain: chain(interactive),
        });
      },
      true,
    );

    document.addEventListener(
      'keydown',
      (ev) => {
        if (ev.key !== 'Enter' || isSensitive()) return;
        const active = document.activeElement;
        w.__captureEvent?.({
          event: 'enter',
          active: describe(active),
          chain: chain(active),
        });
      },
      true,
    );

    document.addEventListener(
      'submit',
      (ev) => {
        if (isSensitive()) return;
        w.__captureEvent?.({
          event: 'submit',
          form: describe(ev.target instanceof Element ? ev.target : null),
        });
      },
      true,
    );
  });

  const describePage = async (page: Page, platform: Platform) => {
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        record({ type: 'navigation', platform, url: sanitizeUrl(frame.url()) });
      }
    });
    page.on('dialog', (d) => void d.dismiss().catch(() => undefined));
  };

  ctx.on('response', (resp: Response) => {
    void (async () => {
      try {
        const url = resp.url();
        const contentType = (resp.headers()['content-type'] || '').toLowerCase();
        const rtype = resp.request().resourceType();
        if (rtype !== 'xhr' && rtype !== 'fetch' && !contentType.includes('json')) return;
        if (shouldSkipResponse(url, contentType)) return;

        if (!contentType.includes('json')) {
          record({
            type: 'xhr_meta',
            url: sanitizeUrl(url),
            method: resp.request().method(),
            status: resp.status(),
            content_type: contentType,
            resource_type: rtype,
          });
          return;
        }

        let body: unknown = null;
        let text = '';
        try {
          text = await resp.text();
          if (text.length > 600_000) text = text.slice(0, 600_000);
          body = JSON.parse(text);
        } catch {
          body = text.slice(0, 600_000);
        }
        bodyCount += 1;
        record({
          type: 'response',
          url: sanitizeUrl(url),
          method: resp.request().method(),
          status: resp.status(),
          content_type: contentType,
          resource_type: rtype,
          body,
        });
      } catch {
        // ignore unreadable responses
      }
    })();
  });

  const pages: Array<{ platform: Platform; page: Page }> = [];
  for (const platform of platforms) {
    const sel = loadJsonConfig<EntryUrlConfig>(cfg.configDir, FILE_BY_PLATFORM[platform]);
    if (!sel.entry_url) {
      console.warn(`[capture] entry_url kosong untuk ${platform}, lewati.`);
      continue;
    }
    const page = await ctx.newPage();
    await describePage(page, platform);
    pages.push({ platform, page });
  }
  for (const { platform, page } of pages) {
    const sel = loadJsonConfig<EntryUrlConfig>(cfg.configDir, FILE_BY_PLATFORM[platform]);
    if (sel.entry_url) {
      await page.goto(sel.entry_url).catch(() => undefined);
      console.log(`[capture] Tab ${platform}: ${sel.entry_url}`);
      const diag = await page
        .evaluate(() => ({
          webdriver: navigator.webdriver,
          ua: navigator.userAgent,
        }))
        .catch(() => null);
      if (diag) {
        console.log(`[capture] ${platform} webdriver=${String(diag.webdriver)} ua=${diag.ua}`);
      }
    }
  }

  console.log('');
  console.log('[capture] Silakan lakukan di jendela Chromium:');
  console.log('[capture] 1. Login ke TikTok Affiliate & Shopee Affiliate bila diminta.');
  console.log('[capture] 2. Di tiap platform: cari 1 keyword, sort "Terlaris", buka 1 produk (lihat galeri).');
  console.log('[capture] 3. Jangan ubah apa pun / jangan logout.');
  console.log('[capture] Lalu kembali ke terminal ini dan tekan ENTER untuk selesai.');

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  await new Promise<void>((resolve) => {
    rl.question('', () => resolve());
  });
  rl.close();

  // Give pending response handlers a moment to flush before closing.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await ctx.close().catch(() => undefined);
  disposeBrowser();
  lock.release();
  console.log(`[capture] Selesai. ${lineCount} baris (${bodyCount} response JSON) -> ${outPath}`);
  console.log('[capture] Kirim file .jsonl tersebut ke agent di laptop dev.');
}

main().catch((err) => {
  console.error('[capture] Gagal:', err instanceof Error ? err.stack || err.message : err);
  disposeBrowser();
  process.exit(1);
});
