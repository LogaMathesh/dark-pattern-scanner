import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import type { Page } from 'playwright-core';
import { asset } from '../paths.js';
import type { Shot, TextBox } from '../types.js';
import { read, sleep, steady } from './session.js';

const BOXES = readFileSync(asset('text-boxes.js'), 'utf8');
const MAX_HEIGHT = 7000;
// Moving banners are held still for the moment of the photograph, so the recorded positions match it.
const HOLD = '(() => { window.__dpsHeld = document.getAnimations().filter((a) => a.playState === "running"); window.__dpsHeld.forEach((a) => a.pause()); })()';
const RELEASE = '(() => { (window.__dpsHeld || []).forEach((a) => { try { a.play(); } catch {} }); })()';

const save = (file: string, image: Buffer) => { writeFileSync(file, image); return createHash('sha256').update(image).digest('hex'); };

/** Scrolls through the page once so that pictures below the fold load, then returns to the top. */
export async function scrollThrough(page: Page) {
  for (let i = 1; i <= 7; i++) {
    const more = await read<boolean>(page, `(() => { scrollTo({ top: ${i * 850}, behavior: 'instant' }); return document.documentElement.scrollHeight > ${i * 850} + innerHeight; })()`);
    await sleep(180);
    if (!more) break;
  }
  await toTop(page);
  await sleep(400);
}
export const toTop = (page: Page) => read<void>(page, `(() => { scrollTo({ top: 0, behavior: 'instant' }); })()`);

/** Photographs the page from the top, and records where its text sits. Nothing on the page is altered. */
export async function longShot(page: Page, file: string): Promise<Shot> {
  await toTop(page);
  await sleep(150);
  await read(page, HOLD);
  const height = Math.min(MAX_HEIGHT, Math.max(900, await read<number>(page, 'document.documentElement.scrollHeight')));
  // Positions are read again with each try, so they always belong to the picture that is kept.
  const { boxes, image } = await steady(async () => ({
    boxes: (await read<TextBox[]>(page, BOXES)).filter((b) => b.y + b.h <= height),
    image: await page.screenshot({ type: 'jpeg', quality: 72, fullPage: true, clip: { x: 0, y: 0, width: 1280, height }, timeout: 30_000 }),
  }));
  await read(page, RELEASE).catch(() => {});
  return { file, sha256: save(file, image), width: 1280, height, boxes, capturedAt: Date.now() };
}

/** Photographs only what is on screen now. */
export async function screenShot(page: Page, file: string): Promise<Shot> {
  await read(page, HOLD);
  const at = await read<{ x: number; y: number }>(page, '({ x: scrollX, y: scrollY })');
  const { boxes, image } = await steady(async () => ({
    boxes: (await read<TextBox[]>(page, BOXES)).map((b) => ({ ...b, x: b.x - at.x, y: b.y - at.y })).filter((b) => b.y >= 0 && b.y + b.h <= 900),
    image: await page.screenshot({ type: 'jpeg', quality: 80, timeout: 30_000 }),
  }));
  await read(page, RELEASE).catch(() => {});
  return { file, sha256: save(file, image), width: 1280, height: 900, boxes, capturedAt: Date.now() };
}
