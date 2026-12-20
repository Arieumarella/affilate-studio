import fs from 'node:fs';
import { chromium, type BrowserContext } from 'playwright';
import type { WorkerConfig } from './config';

/**
 * Always launches Chromium headed (headless: false) with an isolated
 * persistent profile directory so user Chrome data is never touched.
 */
export async function launchIsolatedBrowser(
  config: WorkerConfig,
): Promise<BrowserContext> {
  fs.mkdirSync(config.chromeProfileDir, { recursive: true });
  return await chromium.launchPersistentContext(config.chromeProfileDir, {
    headless: false,
    viewport: { width: 1280, height: 800 },
    args: ['--disable-blink-features=AutomationControlled'],
  });
}
