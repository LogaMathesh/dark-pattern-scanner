import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { VERSION } from '../paths.js';
import type { UrlGuard } from './guard.js';
import { BOT_NAME, type Robots } from './robots.js';
import { blockedReason, PAYMENT_HOSTS } from './safety.js';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export class NavError extends Error {}

export async function launchBrowser(): Promise<Browser> {
  const errors: string[] = [];
  for (const channel of ['msedge', 'chrome', undefined]) {
    try { return await chromium.launch({ channel, headless: true }); } catch (e) { errors.push(String(e).split('\n')[0]); }
  }
  throw new Error(`No usable browser was found. Install Microsoft Edge or Google Chrome, then try again. (${errors.join(' | ')})`);
}

/** A busy computer can make the browser refuse a picture for a moment. Tries again before giving up. */
export async function steady<T>(take: () => Promise<T>, wait = 700): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await take(); } catch (e) {
      if (i >= 4 || !/Unable to capture screenshot/i.test(String(e))) throw e;
      await sleep(wait * i);
    }
  }
}

/** Reads the page, waiting and trying again if it reloads itself midway. */
export async function read<T>(page: Page, script: string): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await page.evaluate(script) as T; } catch (e) {
      if (i >= 3 || !/context was destroyed|navigat/i.test(String(e))) throw e;
      await page.waitForLoadState('domcontentloaded', { timeout: 10_000 }).catch(() => {});
      await sleep(2000);
    }
  }
}

/** A guest visitor with every safety rule applied to its network traffic. */
export class Visitor {
  /** Why the last page was refused, if it was. */
  denied = '';
  /** While true the page may not navigate or send anything. Used when unfolding text for a photograph. */
  frozen = false;
  dialogs: string[] = [];
  downloads: string[] = [];
  constructor(readonly browser: Browser, private guard: UrlGuard, private robots: Robots, readonly delay: number) {}

  async newPage(): Promise<{ context: BrowserContext; page: Page }> {
    const probe = await this.browser.newPage();
    const ua = await probe.evaluate('navigator.userAgent') as string;
    await probe.close();
    const context = await this.browser.newContext({
      viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5, locale: 'en-IN', timezoneId: 'Asia/Kolkata',
      acceptDownloads: false, serviceWorkers: 'block', userAgent: `${ua} ${BOT_NAME}/${VERSION}`,
    });
    context.setDefaultTimeout(15_000);
    const page = await context.newPage();
    await context.route('**/*', async (route) => {
      const req = route.request(), url = req.url();
      if (/^(data|blob|about):/.test(url)) return route.continue();
      const stop = async (why: string) => { if (why) this.denied = why; await route.abort('blockedbyclient').catch(() => {}); };
      const main = req.isNavigationRequest() && req.frame() === page.mainFrame();
      if (this.frozen && (main || req.method() !== 'GET')) return stop('');
      if (!(await this.guard.isPublic(url))) return stop('');
      if (main) {
        if (PAYMENT_HOSTS.test(new URL(url).hostname)) return stop('Stopped before a payment page.');
        if (!(await this.robots.allowed(url))) return stop("The site's robots.txt asks automated visitors not to open this page.");
      }
      return route.continue().catch(() => {});
    });
    page.on('dialog', (d) => { this.dialogs.push(d.message().slice(0, 300)); void d.dismiss().catch(() => {}); });
    page.on('download', (d) => { this.downloads.push(d.suggestedFilename().slice(0, 200)); void d.cancel().catch(() => {}); });
    context.on('page', (p) => { if (p !== page) void p.close().catch(() => {}); });
    return { context, page };
  }

  async open(page: Page, url: string): Promise<void> {
    this.denied = '';
    await sleep(this.delay);
    let status: number | undefined;
    try {
      status = (await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 }))?.status();
    } catch (e) {
      throw new NavError(this.denied || `The page could not be opened (${String(e).split('\n')[0].slice(0, 140)}).`);
    }
    await this.settle(page);
    const seen = await read<{ title: string; text: string }>(page, '({ title: document.title, text: document.body ? document.body.innerText : "" })');
    const why = blockedReason(status, seen.title, seen.text);
    if (why) throw new NavError(why);
  }

  async settle(page: Page) {
    await page.waitForLoadState('load', { timeout: 10_000 }).catch(() => {});
    await sleep(2500);
    // Redirects are not seen by the request filter, so check where we ended up.
    const url = page.url();
    if (url.startsWith('http')) {
      if (!(await this.guard.isPublic(url))) throw new NavError('The site redirected to a private address.');
      if (PAYMENT_HOSTS.test(new URL(url).hostname)) throw new NavError('Stopped before a payment page.');
      if (!(await this.robots.allowed(url))) throw new NavError("The site's robots.txt asks automated visitors not to open this page.");
    }
  }
}
