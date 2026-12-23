import { basename } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import type { Browser } from 'playwright-core';
import { steady } from '../crawler/session.js';
import { locate, union } from '../locate.js';
import type { FinalFinding } from '../review.js';
import type { Scan } from '../store.js';
import type { Evidence, Rect, Shot } from '../types.js';

export interface Mark { n: number; quote: string; note?: string; visible: boolean }
export interface Exhibit { n: number; pattern: string; image: string; width: number; height: number; marks: Mark[]; stepId: string; url: string; capturedAt: number; file: string; opened?: string }

interface Spot { shot: Shot | null; plain?: string; rect: Rect | null; /** The heading the quote belongs to, shown but not boxed. */ head?: Rect; url: string; at: number; opened?: string }

/** Finds the best picture for a quote: the first visit if the words show there, otherwise a later proof visit. */
export function spotFor(scan: Scan, e: Evidence): Spot | null {
  const s = scan.journey?.steps.find((x) => x.id === e.stepId);
  if (!s) return null;
  const head = (shot: Shot, r: Rect | null) => { const h = e.near && r ? locate(shot.boxes, e.near) : null; return h && h.y <= r!.y && r!.y - h.y < 480 ? h : undefined; };
  const has = (x?: Shot) => !!x && existsSync(x.file);
  const first = has(s.shot) ? locate(s.shot!.boxes, e.quote, e.near) : null;
  if (first) return { shot: s.shot!, rect: first, head: head(s.shot!, first), url: s.url, at: s.shot!.capturedAt };
  const proof = (scan.proofs ?? []).find((p) => p.stepId === e.stepId && p.quote === e.quote && p.near === e.near && has(p.shot));
  const again = proof ? locate(proof.shot.boxes, e.quote, e.near) : null;
  if (proof) return { shot: proof.shot, rect: again, head: head(proof.shot, again), url: proof.url, at: proof.shot.capturedAt, opened: proof.opened };
  if (s.screenshot && existsSync(s.screenshot)) return { shot: null, plain: s.screenshot, rect: null, url: s.url, at: s.capturedAt };
  return null;
}
/** Quotes behind suspected patterns that no picture shows yet. */
export const unproven = (scan: Scan, findings: FinalFinding[]) => findings.filter((f) => f.status === 'suspected')
  .flatMap((f) => f.evidence.filter((e) => !spotFor(scan, e)?.rect).map((e) => ({ pattern: f.pattern, stepId: e.stepId, quote: e.quote, near: e.near })));

const W = 1280, clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The area to show: the marked words with enough around them to see where they are. */
function frame(r: Rect, shot: Shot, least = 380): Rect {
  let w = clamp(r.w + 160, 760, W);
  const h = Math.min(clamp(r.h + least - 120, least, 900), shot.height);
  let x = clamp(r.x + r.w / 2 - w / 2, 0, W - w);
  let y = clamp(r.y + r.h / 2 - h / 2, 0, shot.height - h);
  // Start above a line of text rather than through the middle of it.
  const cut = shot.boxes.filter((b) => b.t && b.h < 60 && b.y < y && b.y + b.h > y);
  if (cut.length) y = Math.max(0, Math.min(...cut.map((b) => b.y)) - 6);
  if (y < 60) y = 0;
  // Widen a little rather than cut a line of text at the side.
  const lines = shot.boxes.filter((b) => b.t && b.y < y + h && b.y + b.h > y);
  const right = Math.max(x + w, ...lines.filter((b) => b.x < x + w && b.x + b.w > x + w).map((b) => b.x + b.w + 14));
  const left = Math.min(x, ...lines.filter((b) => b.x < x && b.x + b.w > x).map((b) => b.x - 14));
  if (right - left <= 1040) { x = Math.max(0, left); w = Math.min(W, right) - x; } else if (right - x <= 1040) w = Math.min(W, right) - x;
  return { w, h, x, y };
}

async function crop(browser: Browser, shot: Shot, area: Rect, marks: { n: number; rect: Rect }[]): Promise<string> {
  // Offline and without scripts: only our own picture is drawn.
  const context = await browser.newContext({ javaScriptEnabled: false, offline: true, deviceScaleFactor: 1.5, viewport: { width: Math.ceil(area.w), height: Math.ceil(area.h) } });
  try {
    const page = await context.newPage();
    const pad = 7;
    const boxes = marks.map(({ n, rect: r }) => {
      const x = r.x - area.x - pad, y = r.y - area.y - pad, bw = r.w + pad * 2, bh = r.h + pad * 2;
      // Put the number where it hides the least.
      const places = [[x + bw + 3, y], [x - 29, y], [x + bw - 26, y - 29], [x, y - 29], [x + bw - 26, y + bh + 3], [x, y + bh + 3]];
      const cost = ([a, b]: number[]) => (a < 0 || b < 0 || a + 26 > area.w || b + 26 > area.h ? 1e6 : 0)
        + shot.boxes.reduce((n, t) => n + Math.max(0, Math.min(a + 26, t.x - area.x + t.w) - Math.max(a, t.x - area.x)) * Math.max(0, Math.min(b + 26, t.y - area.y + t.h) - Math.max(b, t.y - area.y)), 0);
      const [tx, ty] = places.reduce((best, p) => cost(p) < cost(best) ? p : best);
      return `<div style="position:absolute;left:${x}px;top:${y}px;width:${bw}px;height:${bh}px;border:3px solid #d0021b;border-radius:3px;box-sizing:border-box"></div>
        <div style="position:absolute;left:${tx}px;top:${ty}px;width:26px;height:26px;background:#d0021b;color:#fff;font:700 16px/26px sans-serif;text-align:center;border-radius:3px">${n}</div>`;
    }).join('');
    await page.setContent(`<body style="margin:0;overflow:hidden;position:relative;width:${area.w}px;height:${area.h}px"><img style="position:absolute;left:${-area.x}px;top:${-area.y}px;width:${shot.width}px;height:${shot.height}px" src="data:image/jpeg;base64,${readFileSync(shot.file).toString('base64')}">${boxes}</body>`, { waitUntil: 'load' });
    return (await steady(() => page.screenshot({ type: 'jpeg', quality: 82 }))).toString('base64');
  } finally { await context.close(); }
}

export async function markedPicture(browser: Browser, scan: Scan, e: Evidence): Promise<{ image: string; visible: boolean } | null> {
  const s = spotFor(scan, e);
  if (!s) return null;
  if (!s.shot || !s.rect) return { image: readFileSync(s.plain ?? s.shot!.file).toString('base64'), visible: false };
  return { image: await crop(browser, s.shot, frame(s.head ? union([s.rect, s.head]) : s.rect, s.shot), [{ n: 1, rect: s.rect }]), visible: true };
}

/** One picture per place on a page; quotes close together share it and are numbered. */
export async function buildExhibits(browser: Browser, scan: Scan, findings: FinalFinding[]): Promise<Exhibit[]> {
  const out: Exhibit[] = [];
  for (const f of findings.filter((x) => x.status === 'suspected')) {
    const groups: { spot: Spot; items: { e: Evidence; rect: Rect | null }[] }[] = [];
    for (const e of f.evidence) {
      const spot = spotFor(scan, e);
      if (!spot) continue;
      const near = groups.find((g) => {
        if ((g.spot.shot?.file ?? g.spot.plain) !== (spot.shot?.file ?? spot.plain)) return false;
        if (!spot.rect || !g.items.every((i) => i.rect)) return !spot.rect && g.items.every((i) => !i.rect);
        const u = union([spot.rect, ...g.items.map((i) => i.rect!)]);
        return u.h <= 560;
      });
      if (near) near.items.push({ e, rect: spot.rect }); else groups.push({ spot, items: [{ e, rect: spot.rect }] });
    }
    for (const g of groups) {
      g.items.sort((a, b) => (a.rect?.y ?? 0) - (b.rect?.y ?? 0));
      const marks: Mark[] = g.items.map((i, k) => ({ n: k + 1, quote: i.e.quote, note: i.e.note, visible: !!i.rect }));
      const base = { n: out.length + 1, pattern: f.pattern, marks, stepId: g.items[0].e.stepId, url: g.spot.url, capturedAt: g.spot.at, opened: g.spot.opened };
      if (g.spot.shot && g.items.every((i) => i.rect)) {
        // Two pictures to compare are kept shorter, so that they share a page.
        const area = frame(union([...g.items.map((i) => i.rect!), ...(g.spot.head ? [g.spot.head] : [])]), g.spot.shot, groups.length > 1 ? 290 : 380);
        out.push({ ...base, file: basename(g.spot.shot.file), width: area.w, height: area.h, image: await crop(browser, g.spot.shot, area, g.items.map((i, k) => ({ n: k + 1, rect: i.rect! }))) });
      } else {
        const file = g.spot.plain ?? g.spot.shot!.file;
        out.push({ ...base, file: basename(file), width: 1280, height: 900, image: readFileSync(file).toString('base64') });
      }
    }
  }
  return out;
}
