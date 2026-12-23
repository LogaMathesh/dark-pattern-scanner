import type { Rect, TextBox } from './types.js';

const squash = (s: string) => s.normalize('NFKC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[\s\u200b]+/g, '').toLowerCase();

/** Finds the exact words of a quote in a screenshot. Null means they are not visible in it. */
export function locate(boxes: TextBox[], quote: string, near?: string): Rect | null {
  const q = squash(quote);
  if (q.length < 2) return null;
  const parts = boxes.map((b) => squash(b.t));
  // A box that says exactly this beats a longer sentence that happens to contain it.
  const exact = near ? -1 : parts.findIndex((p) => p === q);
  if (exact >= 0) return withTick(union([boxes[exact]]), boxes);
  const all = parts.join('');
  let at = all.indexOf(q);
  if (near && at >= 0) {
    const from = all.indexOf(squash(near));
    if (from >= 0) at = all.indexOf(q, from);
    else if (all.indexOf(q, at + 1) >= 0) return null; // several, and no telling which
  }
  // A running countdown has moved on by the time the picture is taken: match its shape instead of its digits.
  if (at < 0 && isClock(quote)) at = all.replace(/\d/g, '#').indexOf(q.replace(/\d/g, '#'));
  if (at < 0) return null;
  const hit: TextBox[] = [];
  for (let i = 0, pos = 0; i < parts.length && pos < at + q.length; pos += parts[i++].length) if (pos + parts[i].length > at && parts[i]) hit.push(boxes[i]);
  return withTick(union(hit), boxes);
}
export const isClock = (s: string) => /\d{1,2}\s*:\s*\d{2}|\d+\s*(h|hrs?|hours?|m|mins?|minutes?)\b\W*\d+\s*(m|mins?|minutes?|s|secs?|seconds?)\b/i.test(s);

/** Includes a tick box standing right beside the words. */
function withTick(r: Rect, boxes: TextBox[]): Rect {
  const tick = boxes.find((b) => !b.t && b.w < 40 && b.y < r.y + r.h && b.y + b.h > r.y && (r.x - (b.x + b.w) < 30 && b.x < r.x || b.x - (r.x + r.w) < 30 && b.x > r.x));
  return tick ? union([r, tick]) : r;
}
export function union(b: Rect[]): Rect {
  const x = Math.min(...b.map((r) => r.x)), y = Math.min(...b.map((r) => r.y));
  return { x, y, w: Math.max(...b.map((r) => r.x + r.w)) - x, h: Math.max(...b.map((r) => r.y + r.h)) - y };
}
