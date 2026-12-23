import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ElementHandle, Page } from 'playwright-core';
import { asset } from '../paths.js';
import type { ButtonInfo, Journey, LinkInfo, PageFacts, Step, StepName } from '../types.js';
import { sameSite, UrlGuard } from './guard.js';
import { Robots } from './robots.js';
import { isPincodeBox, mayClick, PUBLIC_PINCODE, type ClickPurpose } from './safety.js';
import { launchBrowser, NavError, read, sleep, steady, Visitor } from './session.js';
import { longShot, scrollThrough, toTop } from './shot.js';

export const PAGE_SCRIPT = readFileSync(asset('page-script.js'), 'utf8');

export interface JourneyOptions {
  evidenceDir: string;
  productUrl?: string;
  /** Only for the local fake shops used in tests. */
  allowPrivate?: boolean;
  /** Pause between page loads, in milliseconds. */
  delayMs?: number;
  onProgress?: (message: string) => void;
}

export async function runJourney(startUrl: string, opt: JourneyOptions): Promise<Journey> {
  const j: Journey = { requestedUrl: startUrl, steps: [], skipped: {}, popupShown: {}, downloads: [], dialogs: [] };
  const guard = new UrlGuard(opt.allowPrivate);
  const robots = new Robots(guard);
  const delay = opt.delayMs ?? 3000;
  const say = opt.onProgress ?? (() => {});
  if (!(await guard.isPublic(startUrl))) throw new Error('That address is not a public website, so it was not scanned.');
  if (!(await robots.allowed(startUrl))) {
    j.blocked = "The site's robots.txt does not allow automated visits (or could not be read).";
    return j;
  }

  const browser = await launchBrowser();
  const visitor = new Visitor(browser, guard, robots, delay);
  const newPage = () => visitor.newPage();
  const open = (page: Page, url: string) => visitor.open(page, url);
  const settle = (page: Page) => visitor.settle(page);
  j.browser = `${browser.browserType().name() === 'chromium' ? 'Chromium-based browser' : 'Browser'} ${browser.version()}`;
  j.dialogs = visitor.dialogs; j.downloads = visitor.downloads;

  async function capture(page: Page, name: StepName): Promise<Step> {
    // Long pages load as you scroll. The cart and checkout are left as they stand.
    if (name === 'home' || name === 'listing' || name === 'product' || name === 'membership') await scrollThrough(page);
    const facts = await read<PageFacts>(page, PAGE_SCRIPT);
    const step: Step = { ...facts, id: `${j.steps.length + 1}-${name}`, name };
    const file = join(opt.evidenceDir, `${step.id}.jpg`);
    // Two pictures: a small one for reading, and a sharp full page one as evidence.
    const tall = name === 'options' || name === 'cart' || name === 'checkout' || name === 'membership';
    await toTop(page);
    const height = tall ? Math.min(2400, Math.max(900, await page.evaluate('document.documentElement.scrollHeight') as number)) : 900;
    await steady(() => page.screenshot({ path: file, type: 'jpeg', quality: 65, scale: 'css', timeout: 20_000, ...(tall ? { fullPage: true, clip: { x: 0, y: 0, width: 1280, height } } : {}) }))
      .then(() => { step.screenshot = file; }, () => {});
    step.shot = await longShot(page, join(opt.evidenceDir, `${step.id}-full.jpg`)).catch(() => undefined);
    j.steps.push(step);
    say(`Captured ${name.replace('_', ' ')}`);
    return step;
  }

  async function click(page: Page, b: Pick<ButtonInfo, 'ref' | 'text'>, purpose: ClickPurpose): Promise<boolean> {
    if (!mayClick(b, purpose)) return false;
    const el = page.locator(`[data-dps="${b.ref}"]`).first();
    // Read the label again: the page may have changed since it was measured.
    const now = await el.evaluate((n) => ((n as HTMLElement).innerText || (n as HTMLInputElement).value || n.getAttribute('aria-label') || '').trim()).catch(() => null);
    if (now === null || !mayClick({ text: now }, purpose)) return false;
    visitor.denied = '';
    return el.click({ timeout: 6000 }).then(() => true, () => false);
  }

  /** Records pop-ups, then closes them the way a user declining would. */
  async function handlePopups(page: Page, step: Step) {
    for (const p of step.popups) {
      if (/\b(cart|bag|basket)\b/i.test(p.text) && /checkout|view (cart|bag)/i.test(p.text)) continue; // a cart drawer, not a prompt
      const seen = (j.popupShown[p.signature] ??= { count: 0, dismissed: 0, stepIds: [], text: p.text.slice(0, 300) });
      seen.count++;
      seen.stepIds.push(step.id);
      const closer = p.buttons.find((b) => b.ref === p.closeRef);
      if (!closer || !(await click(page, closer, 'dismiss_popup'))) continue;
      await sleep(700);
      if (!(await page.locator(`[data-dps="${p.ref}"]`).first().isVisible().catch(() => false))) seen.dismissed++;
    }
  }

  /** Enters the public pincode if the product page asks for one before selling. */
  async function enterPincode(page: Page): Promise<boolean> {
    // Handles stay tied to one element; a position-based lookup could drift to another field once the box disappears.
    for (const box of (await page.locator('input:visible').elementHandles() as ElementHandle<HTMLInputElement>[]).slice(0, 40)) {
      const about = await box.evaluate((el) => {
        const d = (n: Element) => ['name', 'id', 'placeholder', 'aria-label', 'type', 'autocomplete'].map((a) => n.getAttribute(a) ?? '').join(' ');
        const form = el.closest('form');
        const shown = form ? [...form.querySelectorAll('input')].filter((n) => n !== el && n.type !== 'hidden' && n.checkVisibility()) : [];
        return { field: d(el), others: shown.map(d), value: el.value };
      }).catch(() => null);
      if (!about || about.value || !isPincodeBox(about.field, about.others)) continue;
      try {
        await box.click({ timeout: 4000 });
        await box.type(PUBLIC_PINCODE, { delay: 120 });
      } catch { continue; }
      j.pincode = PUBLIC_PINCODE;
      await sleep(2000);
      // Some shops apply it at once; others need the small button beside the box. Never look past a block holding another field.
      const button = await box.evaluateHandle((el) => {
        if (!el.isConnected || !el.checkVisibility() || el.value !== '110001') return null;
        for (let n = el.parentElement, i = 0; n && i < 4; n = n.parentElement, i++) {
          if ([...n.querySelectorAll('input, textarea, select')].some((x) => x !== el && (x as HTMLInputElement).type !== 'hidden' && x.checkVisibility())) return null;
          const hit = [...n.querySelectorAll<HTMLElement>('button, a, span, div, input[type=submit], input[type=button]')]
            .find((x) => x.checkVisibility() && /^\s*(check|apply|submit|go)\s*$/i.test(x.innerText || (x as HTMLInputElement).value || ''));
          if (hit) return hit;
        }
        return null;
      }).then((h) => h.asElement(), () => null);
      if (button) await button.click({ timeout: 4000 }).catch(() => {});
      await settle(page);
      return true;
    }
    return false;
  }

  /** Picks the first delivery slot where a shop insists on one. */
  async function pickTimeSlot(page: Page) {
    const menu = page.getByText(/^\s*(select|choose) (a )?(delivery )?(time ?slot|slot|time)\s*$/i).filter({ visible: true }).first();
    if (!(await menu.isVisible().catch(() => false)) || !(await menu.click({ timeout: 4000 }).then(() => true, () => false))) return;
    await sleep(1000);
    await page.getByText(/^\s*\d{1,2}(:\d\d)?\s*(am|pm)?\s*(-|–|to)\s*\d{1,2}(:\d\d)?\s*(am|pm)\s*$/i).filter({ visible: true }).first().click({ timeout: 4000 }).catch(() => {});
    await sleep(1500);
  }

  const attempt = async (name: StepName, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) {
      j.skipped[name] = e instanceof NavError ? e.message : `Could not be completed (${String(e).split('\n')[0].slice(0, 140)}).`;
      say(`Skipped ${name.replace('_', ' ')}: ${j.skipped[name]}`);
    }
  };

  try {
    const { context, page } = await newPage();

    say('Opening the home page');
    try { await open(page, startUrl); } catch (e) {
      if (!(e instanceof NavError)) throw e;
      j.blocked = e.message;
      return j;
    }
    const home = await capture(page, 'home');
    await handlePopups(page, home);

    await attempt('product', async () => {
      let target = opt.productUrl;
      if (!target && home.isProduct && home.price !== null && new URL(home.url).pathname.length > 1) target = home.url;
      let tries = target ? [target] : pickProducts(home);
      if (!tries.length) {
        for (const url of pickCategories(home).slice(0, 3)) {
          try { await open(page, url); } catch { continue; }
          const listing = await read<PageFacts>(page, PAGE_SCRIPT);
          tries = pickProducts(listing);
          if (tries.length) { home.links.push(...listing.links); await handlePopups(page, await capture(page, 'listing')); break; }
        }
      }
      if (!tries.length) throw new NavError('No product page was found. Give a product address to check this step.');
      let last = '';
      for (const url of tries.slice(0, 3)) {
        try { await open(page, url); } catch (e) { last = e instanceof NavError ? e.message : String(e); continue; }
        const facts = await read<PageFacts>(page, PAGE_SCRIPT);
        if (!facts.isProduct && url !== opt.productUrl) { last = 'The pages tried did not look like product pages.'; continue; }
        const card = home.links.find((l) => l.href === url && l.cardText);
        if (card) j.listing = { text: card.cardText, price: card.cardPrice, url, stepId: (j.steps.find((s) => s.name === 'listing') ?? home).id };
        await handlePopups(page, await capture(page, 'product'));
        return;
      }
      throw new NavError(last);
    });

    const product = j.steps.find((s) => s.name === 'product');
    if (product) {
      await attempt('recheck', async () => {
        say('Checking urgency claims again in a fresh session');
        // Leave enough time for a genuine countdown to be visibly lower.
        for (const s of [home, product]) {
          if (!hasUrgency(s)) continue;
          const wait = 15_000 - (Date.now() - s.capturedAt);
          if (wait > 0) await sleep(wait);
          const fresh = await newPage();
          try { await open(fresh.page, s.url); await capture(fresh.page, 'recheck'); } finally { await fresh.context.close(); }
        }
      });

      await attempt('cart', async () => {
        let facts = await read<PageFacts>(page, PAGE_SCRIPT);
        const add = () => facts.buttons.filter((b) => b.tag !== 'a' || !b.href || sameSite(b.href, startUrl)).find((b) => mayClick(b, 'add_to_cart'));
        if (!add()) throw new NavError('No "Add to cart" button was found on the product page.');
        const pickSize = async () => {
          const sizes = facts.buttons.filter((b) => SIZE.test(b.text));
          const size = sizes.find((b) => /^(m|l|free size|one size)$/i.test(b.text)) ?? sizes[0];
          if (!size) return false;
          await page.locator(`[data-dps="${size.ref}"]`).first().click({ timeout: 4000 }).catch(() => {});
          await sleep(1000);
          facts = await read<PageFacts>(page, PAGE_SCRIPT);
          return true;
        };
        if (await enterPincode(page)) {
          say('Entered the public pincode 110001');
          await capture(page, 'options');
          await pickTimeSlot(page);
          facts = await read<PageFacts>(page, PAGE_SCRIPT);
        }
        await pickSize();
        const button = add();
        if (!button || !(await click(page, button, 'add_to_cart'))) throw new NavError('The "Add to cart" button could not be pressed.');
        await settle(page);
        facts = await read<PageFacts>(page, PAGE_SCRIPT);
        // Some shops ask for the size only after "Add to cart" is pressed.
        const chooser = () => facts.popups.find((p) => /\bsize\b/i.test(p.text) && /\b(S|M|L|XL|2[6-9]|3\d)\b/.test(p.text));
        const asks = chooser();
        if (asks) {
          // The sizes may be plain rows rather than buttons, so look for the text itself.
          const row = page.locator(`[data-dps="${asks.ref}"]`).getByText(/^\s*(M|L|S|XL|2[6-9]|3\d)\s*$/).first();
          await row.click({ timeout: 4000 }).catch(() => {});
          await settle(page);
          facts = await read<PageFacts>(page, PAGE_SCRIPT);
          // Picking a size may already have added the product. Only confirm inside a chooser that is still open.
          const confirm = chooser()?.buttons.find((b) => mayClick(b, 'add_to_cart'));
          if (confirm) { await click(page, confirm, 'add_to_cart'); await settle(page); }
        }
        const added = await capture(page, 'added');
        await handlePopups(page, added);

        const here = page.url().split('#')[0];
        const link = added.links.find((l) => sameSite(l.href, startUrl) && l.href.split('#')[0] !== here && /\/(view-?|get|my)?(cart|bag|basket)\b/i.test(new URL(l.href).pathname));
        const opener = [...added.popups.flatMap((p) => p.buttons), ...added.buttons].find((b) => !b.href && mayClick(b, 'open_cart'));
        let problem = '';
        const openers: (() => Promise<void>)[] = [
          ...(link ? [() => open(page, link.href)] : []),
          ...(opener ? [async () => { if (!(await click(page, opener, 'open_cart'))) throw new NavError('The cart button could not be pressed.'); await settle(page); }] : []),
          ...(link ? [] : [() => open(page, new URL('/cart', page.url()).href)]),
        ];
        for (const go of openers) {
          try { await go(); } catch (e) { if (!(e instanceof NavError)) throw e; problem ||= e.message; continue; }
          const cart = await capture(page, 'cart');
          if (showsCart(cart, product)) { await handlePopups(page, cart); return; }
          j.steps.pop();
          problem ||= 'The cart page did not show the product that was added (it may need a size, a delivery pincode or a login).';
        }
        // The page shown after adding can itself list the cart, as on Amazon.
        if (showsCart(added, product) && /\b(sub-?total|cart total|added to (your )?(cart|bag))\b/i.test(added.text)) {
          j.steps.push({ ...added, id: `${j.steps.length + 1}-cart`, name: 'cart' });
          return;
        }
        throw new NavError(problem || 'The cart could not be opened.');
      });
    } else j.skipped.cart ??= 'No product page was reached.';

    const cart = j.steps.find((s) => s.name === 'cart');
    if (cart) {
      await attempt('checkout', async () => {
        const facts = await read<PageFacts>(page, PAGE_SCRIPT);
        const go = facts.buttons.find((b) => mayClick(b, 'checkout') && (!b.href || sameSite(b.href, startUrl)));
        if (!go) throw new NavError('No plain "Checkout" button was found. Buttons that might place an order are never pressed.');
        await sleep(delay);
        if (!(await click(page, go, 'checkout'))) throw new NavError('The checkout button could not be pressed.');
        await settle(page);
        if (visitor.denied) throw new NavError(visitor.denied);
        const step = await capture(page, 'checkout');
        if (step.url === cart.url && !step.inputs.length) { j.steps.pop(); throw new NavError('The checkout page did not open.'); }
      });
    } else j.skipped.checkout ??= 'The cart was not reached.';

    await attempt('membership', async () => {
      const link = home.links.find((l) => sameSite(l.href, home.url) && /member(ship)?|subscri(be|ption)|\bplus\b|\bprime\b|\bpass\b|\bselect\b/i.test(`${l.text} ${new URL(l.href).pathname}`) && !/newsletter|log-?in|sign-?in/i.test(l.href));
      if (!link) throw new NavError('No membership or subscription page was linked from the home page.');
      await open(page, link.href);
      await handlePopups(page, await capture(page, 'membership'));
    });

    await attempt('home_again', async () => {
      await open(page, startUrl);
      await handlePopups(page, await capture(page, 'home_again'));
    });
    await context.close();
  } finally {
    await browser.close();
  }
  return j;
}

export function pickProducts(page: PageFacts): string[] {
  const score = (l: LinkInfo) => {
    const path = new URL(l.href).pathname;
    return (/\/p-[\w-]+-\d+$|\/(products?|p|dp|item|buy)(\/|$)|\/p-?\d+|-p-\d+|\/\d{5,}/i.test(path) ? 3 : 0) + (l.cardPrice !== null || /(₹|\bRs\.?)\s*\d/.test(`${l.text} ${l.cardText}`) ? 2 : 0);
  };
  const seen = new Set<string>();
  return page.links
    .filter((l) => sameSite(l.href, page.url) && new URL(l.href).pathname !== '/' && !/cart|checkout|log-?in|account|wishlist|member|subscri/i.test(l.href))
    .map((l) => ({ l, s: score(l) })).filter((x) => x.s >= 2).sort((a, b) => b.s - a.s)
    .map((x) => x.l.href).filter((h) => !seen.has(h) && !!seen.add(h));
}

const NOT_CATEGORY = /polic|help|faq|about|contact|log-?in|sign|account|career|press|blog|seller|sell-|vendor|merchant|terms|privacy|track|order|cart|checkout|wishlist|member|subscri|app\b|store-?locator|return|payment|award|history/i;
/** Pages likely to list products, for shops whose home page links to none directly. */
export function pickCategories(page: PageFacts): string[] {
  const good = /\/(collections?|category|categories|c|shop|store)(\/|$)|deal|sale|cloth|fashion|shirt|shoe|footwear|phone|mobile|kitchen|beauty|gift|cake|flower|headphone|watch|\bmen|women/i;
  return [...new Set(page.links.filter((l) => {
    const u = new URL(l.href);
    return sameSite(l.href, page.url) && u.pathname !== '/' && !NOT_CATEGORY.test(u.pathname) && good.test(`${u.pathname} ${l.text}`);
  }).map((l) => l.href.split('#')[0]))];
}

const SIZE = /^(xs|s|m|l|xl|xxl|free size|one size|uk ?\d+|2[6-9]|3[0-9]|4[0-4])$/i;

/** True only if the page lists the product we added, with its name or price. Error pages and empty carts fail. */
export function showsCart(cart: PageFacts, product: PageFacts): boolean {
  if (/\b(cart|bag|basket) is (currently )?empty\b|no items in (your|the) (cart|bag|basket)|nothing in (your|the) (cart|bag)/i.test(cart.text)) return false;
  // The product page itself always names the product, so it only counts if a cart panel with a total is open on it.
  const at = (f: PageFacts) => (f.url ?? '').split(/[?#]/)[0];
  if (at(cart) === at(product) && !cart.popups.some((p) => /\b(sub-?total|grand total|order total|total)\b/i.test(p.text))) return false;
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const name = flat(product.productTitle).slice(0, 24).trim();
  const price = product.price ? new RegExp(`(^|\\D)${Math.floor(product.price)}(\\D|$)`).test(cart.text.replace(/(\d),(?=\d)/g, '$1')) : false;
  return /₹|\bRs\b|\bINR\b/i.test(cart.text) && (price || (name.length > 5 && flat(cart.text).includes(name)));
}

export const STOCK = /\b(?:only|just|hurry[!,]?)\s+(\d{1,3})\s+(?:\w+\s+)?(?:left|remaining|available)\b|\b(\d{1,3})\s+left in stock\b/i;
export const hasUrgency = (s: PageFacts) => s.timers.length > 0 || STOCK.test(s.text);
