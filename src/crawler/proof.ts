import { join } from 'node:path';
import type { ElementHandle, Page } from 'playwright-core';
import { locate } from '../locate.js';
import type { Journey, PageFacts, Proof, StepName } from '../types.js';
import { UrlGuard } from './guard.js';
import { PAGE_SCRIPT } from './journey.js';
import { Robots } from './robots.js';
import { mayClick } from './safety.js';
import { launchBrowser, NavError, read, sleep, Visitor } from './session.js';
import { screenShot } from './shot.js';

/** Pages that look the same when opened again. A cart belongs to one visit, so it cannot be reopened. */
const REOPENABLE = new Set<StepName>(['home', 'listing', 'product', 'options', 'membership', 'home_again', 'recheck']);
export const canReopen = (j: Journey, stepId: string) => REOPENABLE.has(j.steps.find((s) => s.id === stepId)?.name as StepName);

// Finds the smallest element holding the quote. Prefers one a visitor can already see.
const FIND = ({ quote, near }: { quote: string; near?: string }) => {
  const flat = (s: string | null) => (s ?? '').normalize('NFKC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[\s\u200b]+/g, '').toLowerCase();
  const smallest = (q: string) => [...document.body.querySelectorAll<HTMLElement>('*')].filter((e) => !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(e.tagName) && flat(e.textContent).includes(q))
    .filter((e, _, all) => !all.some((o) => o !== e && e.contains(o)));
  const hits = smallest(flat(quote));
  if (near) {
    const before = smallest(flat(near));
    const next = before.map((b) => hits.find((h) => b.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING)).find((h) => h);
    if (next) return next;
  }
  return hits.find((e) => e.checkVisibility() && e.getBoundingClientRect().height > 3) ?? hits[0] ?? null;
};

// Walks up from hidden text to the heading that unfolds it. Never returns a link to another page or a form's submit button.
const TOGGLE = (el: HTMLElement) => {
  const ok = (t: Element | null | undefined): t is HTMLElement => {
    if (!(t instanceof HTMLElement) || !t.checkVisibility() || t.getBoundingClientRect().height < 8) return false;
    if (t.innerText.trim().length > 200 || t.querySelector('input, select, textarea, form')) return false;
    const a = t.closest('a[href]');
    if (a && !/^(#|javascript:)/i.test(a.getAttribute('href') ?? '')) return false;
    return !(t.closest('form') && t instanceof HTMLButtonElement && t.type === 'submit');
  };
  for (let n: HTMLElement | null = el, i = 0; n && n !== document.body && i < 9; n = n.parentElement, i++) {
    if (n instanceof HTMLDetailsElement && !n.open) { const s = n.querySelector('summary'); if (ok(s)) return s; }
    const folded = !n.checkVisibility() || n.getBoundingClientRect().height < 4;
    if (!folded) continue;
    if (n.id) { const c = document.querySelector(`[aria-controls="${CSS.escape(n.id)}"], a[href="#${CSS.escape(n.id)}"]`); if (ok(c)) return c; }
    if (ok(n.previousElementSibling)) return n.previousElementSibling;
  }
  return null;
};

export interface ProofWanted { stepId: string; quote: string; near?: string }

/** Opens the public pages again and photographs quotes that were folded away, off the picture, or covered. */
export async function photographQuotes(j: Journey, wanted: ProofWanted[], opt: { evidenceDir: string; allowPrivate?: boolean; delayMs?: number }): Promise<{ proofs: Proof[]; failed: (ProofWanted & { why: string })[] }> {
  const proofs: Proof[] = [], failed: (ProofWanted & { why: string })[] = [];
  const guard = new UrlGuard(opt.allowPrivate);
  const byUrl = new Map<string, ProofWanted[]>();
  for (const w of wanted) {
    if (!canReopen(j, w.stepId)) { failed.push({ ...w, why: 'This page belongs to one visit (cart or checkout) and cannot be opened again.' }); continue; }
    const url = j.steps.find((s) => s.id === w.stepId)!.url;
    byUrl.set(url, [...(byUrl.get(url) ?? []), w]);
  }
  if (!byUrl.size) return { proofs, failed };

  const browser = await launchBrowser();
  try {
    const visitor = new Visitor(browser, guard, new Robots(guard), opt.delayMs ?? 3000);
    const { page } = await visitor.newPage();
    for (const [url, list] of byUrl) {
      try { await visitor.open(page, url); } catch (e) {
        failed.push(...list.map((w) => ({ ...w, why: e instanceof NavError ? e.message : 'The page could not be opened again.' })));
        continue;
      }
      await closePopups(page);
      // From here on the page can neither navigate nor send anything.
      visitor.frozen = true;
      for (const w of list) {
        const done = await photograph(page, w, join(opt.evidenceDir, `proof-${w.stepId}-${proofs.length + 1}-${Date.now().toString(36)}.jpg`)).catch(() => null);
        if (done) proofs.push({ ...w, url, ...done });
        else failed.push({ ...w, why: 'The words were not visible on the page when it was opened again.' });
      }
      visitor.frozen = false;
    }
  } finally { await browser.close(); }
  return { proofs, failed };
}

async function closePopups(page: Page) {
  const facts = await read<PageFacts>(page, PAGE_SCRIPT);
  for (const p of facts.popups) {
    const b = p.buttons.find((x) => x.ref === p.closeRef);
    if (b && mayClick(b, 'dismiss_popup')) await page.locator(`[data-dps="${b.ref}"]`).first().click({ timeout: 4000 }).catch(() => {});
  }
  await sleep(700);
}

async function photograph(page: Page, w: ProofWanted, file: string): Promise<Pick<Proof, 'shot' | 'opened'> | null> {
  const find = async () => (await page.evaluateHandle(FIND, { quote: w.quote, near: w.near })).asElement() as ElementHandle<HTMLElement> | null;
  let el = await find(), opened: string | undefined;
  if (!el) return null;
  for (let i = 0; i < 3; i++) {
    await el.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' })).catch(() => {});
    await sleep(600);
    const shot = await screenShot(page, file);
    if (locate(shot.boxes, w.quote, w.near)) return { shot, opened };
    const toggle = (await el.evaluateHandle(TOGGLE)).asElement() as ElementHandle<HTMLElement> | null;
    if (!toggle) return null;
    const label = (await toggle.evaluate((t) => t.innerText)).replace(/\s+/g, ' ').trim().slice(0, 120);
    if (/\b(pay now|place (your )?order|buy now|add to (cart|bag|basket)|subscribe|log ?in|sign ?(in|up))\b/i.test(label)) return null;
    await toggle.click({ timeout: 4000 });
    opened = label || 'a folded section';
    await sleep(1200);
    el = await find();
    if (!el) return null;
  }
  return null;
}
