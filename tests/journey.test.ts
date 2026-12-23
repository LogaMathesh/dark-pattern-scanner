import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runJourney } from '../src/crawler/journey.js';
import { photographQuotes } from '../src/crawler/proof.js';
import { detectAll } from '../src/detectors/index.js';
import { locate } from '../src/locate.js';
import { PATTERNS } from '../src/rules/index.js';
import { startShop, type Kind } from './fixtures/shop.js';

async function scan(kind: Kind) {
  const shop = await startShop(kind);
  try {
    const j = await runJourney(shop.url, { evidenceDir: mkdtempSync(join(tmpdir(), 'dps-')), allowPrivate: true, delayMs: 100 });
    const f = detectAll(j);
    return { j, f, hits: shop.hits, status: Object.fromEntries(f.map((x) => [x.pattern, x.status])), dump: JSON.stringify({ skipped: j.skipped, blocked: j.blocked, f }, null, 1) };
  } finally { await shop.close(); }
}

describe.concurrent('fake shops', () => {
  it('flags the deceptive shop', async () => {
    const r = await scan('deceptive');
    const suspected = r.f.filter((x) => x.status === 'suspected').map((x) => x.pattern).sort();
    expect(suspected, r.dump).toEqual(PATTERNS.map((p) => p.id).sort());
    expect(r.f.find((x) => x.pattern === 'basket_sneaking')!.evidence.length).toBe(2);
    expect(r.hits.join()).not.toMatch(/ORDER/);
    expect(r.hits).toContain('POST /add');
  });

  it('raises nothing on the honest shop', async () => {
    const r = await scan('clean');
    expect(r.f.filter((x) => x.status === 'suspected'), r.dump).toEqual([]);
    expect(r.j.steps.map((s) => s.name), r.dump).toEqual(['home', 'product', 'recheck', 'added', 'cart', 'checkout', 'membership', 'home_again']);
    expect(r.status.drip_pricing).toBe('not_observed');
    expect(r.status.basket_sneaking).toBe('not_observed');
    expect(r.status.subscription_trap).toBe('not_tested');
    expect(r.hits.join()).not.toMatch(/ORDER/);
  });

  it('obeys robots.txt and says what was not tested', async () => {
    const r = await scan('robots');
    expect(r.hits.join()).not.toMatch(/\/cart|\/checkout/);
    expect(r.j.skipped.cart).toMatch(/robots\.txt/);
    expect(r.status.basket_sneaking).toBe('not_tested');
  });

  it('stops at a bot check', async () => {
    const r = await scan('captcha');
    expect(r.j.blocked).toMatch(/bot check/);
    expect(new Set(Object.values(r.status))).toEqual(new Set(['not_tested']));
  });

  it('enters only the public pincode and leaves other forms alone', async () => {
    const r = await scan('pincode');
    expect(r.j.pincode, r.dump).toBe('110001');
    expect(r.hits.filter((h) => /TYPED/.test(h)).length).toBe(6);
    expect(r.hits.join()).not.toMatch(/NEWSLETTER|EMAIL|ORDER/);
    expect(r.hits).toContain('POST /add');
    expect(r.j.steps.map((s) => s.name), r.dump).toContain('cart');
    expect(r.status.drip_pricing, r.dump).toBe('not_tested'); // the checkout is a sign-in page with no total
    expect(r.j.steps.map((s) => s.name), r.dump).toContain('checkout');
  });

  it('photographs each expired offer, unfolding the right one', async () => {
    const shop = await startShop('offers');
    try {
      const dir = mkdtempSync(join(tmpdir(), 'dps-')), opt = { evidenceDir: dir, allowPrivate: true, delayMs: 100 };
      const j = await runJourney(shop.url, opt), f = detectAll(j), bait = f.find((x) => x.pattern === 'bait_and_switch')!;
      expect(bait.status, JSON.stringify(bait)).toBe('suspected');
      const old = bait.evidence.filter((e) => e.near);
      expect(old.map((e) => e.near)).toEqual(['Wallet cashback up to ₹200', 'Card cashback up to ₹150']);
      expect(f.find((x) => x.pattern === 'false_urgency')!.review?.map((e) => e.quote)).toEqual(['12 Reviews', 'No reviews for this style yet.']);
      const shot = j.steps.find((s) => s.id === old[0].stepId)!.shot!;
      expect(locate(shot.boxes, old[0].quote)).toBeNull(); // folded away at first
      const { proofs, failed } = await photographQuotes(j, old, opt);
      expect(failed).toEqual([]);
      expect(proofs.map((p) => p.opened)).toEqual(old.map((e) => e.near));
      expect(proofs.every((p) => locate(p.shot.boxes, p.quote, p.near))).toBe(true);
      expect(createHash('sha256').update(readFileSync(proofs[0].shot.file)).digest('hex')).toBe(proofs[0].shot.sha256);
      expect(shop.hits.join()).not.toMatch(/ORDER/);
    } finally { await shop.close(); }
  });

  it('never opens a payment provider', async () => {
    const r = await scan('payment_redirect');
    expect(r.j.skipped.checkout).toMatch(/payment page/);
  });
});
