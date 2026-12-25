import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chromium, type BrowserContext } from 'playwright';
import type { WorkerConfig } from './config';

/**
 * Launches a headed browser with an isolated persistent profile directory
 * (never the user's daily Chrome data).
 *
 * Two launch modes:
 * - "cdp" (default): spawn the real installed Google Chrome ourselves with
 *   `--remote-debugging-port` and attach with `chromium.connectOverCDP`.
 *   Playwright does not inject its launch flags / automation markers, which is
 *   what makes Shopee's affiliate CAPTCHA fail under `launchPersistentContext`.
 * - "playwright": classic `launchPersistentContext` with `channel: 'chrome'`
 *   (fallback for dev machines without Chrome).
 */

let spawnedChrome: ChildProcess | null = null;

function chromeCandidates(): string[] {
  const env = process.env;
  return [
    env.CHROME_PATH || '',
    path.join(env.PROGRAMFILES || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(
      env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)',
      'Google\\Chrome\\Application\\chrome.exe',
    ),
    path.join(env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  ];
}

function findChrome(): string | null {
  for (const p of chromeCandidates()) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

async function cdpReady(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForCdp(port: number, timeoutMs = 30000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await cdpReady(port)) return true;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
}

async function launchViaCdp(config: WorkerConfig): Promise<BrowserContext> {
  const port = config.chromeCdpPort;
  fs.mkdirSync(config.chromeProfileDir, { recursive: true });

  if (!(await cdpReady(port))) {
    const chromePath = findChrome();
    if (!chromePath) {
      throw new Error(
        'Google Chrome tidak ditemukan. Set CHROME_PATH atau pakai CHROME_LAUNCH_MODE=playwright.',
      );
    }

    console.log(`[browser] Menjalankan Chrome asli (CDP port ${port}): ${chromePath}`);
    spawnedChrome = spawn(
      chromePath,
      [
        `--user-data-dir=${path.resolve(config.chromeProfileDir)}`,
        `--remote-debugging-port=${port}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-blink-features=AutomationControlled',
        'about:blank',
      ],
      { detached: false, stdio: 'ignore', windowsHide: false },
    );

    if (!(await waitForCdp(port))) {
      disposeBrowser();
      throw new Error(
        `Chrome gagal membuka port debugging ${port}. Tutup SEMUA jendela Chrome/Chromium lalu jalankan ulang.`,
      );
    }
  }

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const ctx = browser.contexts()[0] ?? (await browser.newContext());
  return ctx;
}

export async function launchIsolatedBrowser(config: WorkerConfig): Promise<BrowserContext> {
  const mode = (config.chromeLaunchMode || 'cdp').trim().toLowerCase();
  if (mode !== 'playwright') {
    try {
      return await launchViaCdp(config);
    } catch (err) {
      console.warn(
        `[browser] Mode CDP gagal, fallback ke Playwright: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  fs.mkdirSync(config.chromeProfileDir, { recursive: true });

  const channelRaw = (config.chromeChannel || '').trim().toLowerCase();
  const useChannel = channelRaw !== '' && channelRaw !== 'chromium' && channelRaw !== 'none';

  const launchOptions = {
    headless: false,
    viewport: { width: 1280, height: 800 },
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
    ],
  };

  if (useChannel) {
    try {
      return await chromium.launchPersistentContext(config.chromeProfileDir, {
        ...launchOptions,
        channel: channelRaw,
      });
    } catch (err) {
      console.warn(
        `[browser] Gagal membuka channel "${channelRaw}", fallback ke Chromium Playwright: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  return await chromium.launchPersistentContext(config.chromeProfileDir, launchOptions);
}

/** Closes the Chrome process we spawned (graceful first so cookies flush, force-kill only if stuck). */
export function disposeBrowser(): void {
  if (!spawnedChrome || spawnedChrome.pid === undefined) return;
  const pid = spawnedChrome.pid;
  spawnedChrome = null;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(pid), '/T'], { stdio: 'ignore', timeout: 3000 });
      const alive = () => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      const waitUntil = Date.now() + 2000;
      while (Date.now() < waitUntil && alive()) {
        // brief spin-free pause via Atomics on a local buffer
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
      }
      if (alive()) {
        spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
      }
    } else {
      process.kill(pid, 'SIGTERM');
    }
  } catch {
    // best effort
  }
}
