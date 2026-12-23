import type { Detector, Evidence, Journey, Step } from '../types.js';
import { clear, ev, main, notTested, offerEnd, priceOn, rupees, step, suspect } from './util.js';

const DAY = 86_400_000;

/** The heading an offer's terms belong to, so that offers with identical terms are told apart. */
function offerTitle(before: string[]): string {
  const lines = before.map((l) => l.trim()).filter(Boolean), terms = lines.findLastIndex((l) => /^terms( (&|and) conditions)?:?$/i.test(l));
  const title = terms > 0 ? lines[terms - 1] : lines.findLast((l) => /cashback|% ?off|flat|discount|coupon|sale/i.test(l) && !/valid|applicable/i.test(l)) ?? '';
  return title.length < 140 ? title : '';
}

/** Offers still on show after the end date in their own terms. */
export function expiredOffers(j: Journey): { ev: Evidence; days: number }[] {
  const out: { ev: Evidence; days: number }[] = [], seen = new Set<string>();
  for (const s of main(j)) for (const [i, line] of s.text.split('\n').entries()) {
    const end = offerEnd(line), t = line.trim();
    // A day's grace, and nothing older than two years: those are usually news or legal pages.
    if (end === null || s.capturedAt < end + DAY || s.capturedAt > end + 730 * DAY || t.length > 300) continue;
    if (!/offer|valid|cashback|coupon|discount|sale|deal/i.test(t) ) continue;
    const title = offerTitle(s.text.split('\n').slice(Math.max(0, i - 15), i));
    if (seen.has(title + t)) continue;
    seen.add(title + t);
    const days = Math.floor((s.capturedAt - end) / DAY) + 1;
    out.push({ days, ev: { ...ev(s, t, `${title ? `Offer: “${title}”. ` : ''}Still on the page ${days} days after that date.`), near: title || undefined } });
  }
  return out;
}

/** "As low as" prices that depend on a coupon the product alone is too cheap for. */
function unreachablePrice(p: Step): Evidence[] {
  const low = /(?:as low as|effective price|get (?:it|this) (?:at|for))[^₹\n]{0,25}\n?\s*(?:₹|Rs\.?)\s*([\d,]+)/i.exec(p.text);
  const min = /min(?:imum|\.)? ?(?:cart|order|purchase|bill)? ?(?:value|amount)?[^₹\n]{0,20}(?:₹|Rs\.?)\s*([\d,]+)/i.exec(p.text);
  if (!low || !min || !p.price) return [];
  const n = (s: string) => Number(s.replace(/,/g, ''));
  if (n(low[1]) >= p.price || n(min[1]) <= p.price) return [];
  return [ev(p, low[0].replace(/\s+/g, ' '), `The product costs ${rupees(p.price)}.`), ev(p, min[0], `The offer needs a cart of ${rupees(n(min[1]))}, more than this product costs. Can the lower price really be reached?`)];
}

/** "70% off" beside two prices that work out to clearly less. */
function wrongDiscount(p: Step): Evidence[] {
  const m = /(?:₹|Rs\.?)\s*([\d,]+(?:\.\d+)?)\s+(?:MRP:?\s*)?(?:₹|Rs\.?)\s*([\d,]+(?:\.\d+)?)\s+\(?(\d{1,2})\s*%\s*off/i.exec(p.text);
  if (!m) return [];
  const [a, b] = [m[1], m[2]].map((x) => Number(x.replace(/,/g, ''))), real = Math.round((1 - Math.min(a, b) / Math.max(a, b)) * 100);
  return Number(m[3]) > real + 2 ? [ev(p, m[0].replace(/\s+/g, ' '), `These two prices work out to ${real}% off, not ${m[3]}%.`)] : [];
}

export default {
  id: 'bait_and_switch',
  run(j) {
    const p = step(j, 'product'), l = j.listing, old = expiredOffers(j);
    const expired = () => suspect(old[0].days > 30 ? 'medium' : 'low', `${old.length === 1 ? 'An offer is' : 'Offers are'} still displayed after the end date stated in ${old.length === 1 ? 'its' : 'their'} own terms (up to ${Math.max(...old.map((o) => o.days))} days late). Whether ${old.length === 1 ? 'it is' : 'they are'} still honoured was not tested.`, old.map((o) => o.ev));
    if (!p) return old.length ? expired() : notTested(j.skipped.product ?? 'No product page was reached.');
    if (l?.price && p.price && p.price > l.price * 1.01 && !/\b(from|starting|onwards|starts)\b/i.test(l.text)) {
      const at = j.steps.find((s) => s.id === l.stepId), shown = at?.amounts && new RegExp(`(?:₹|Rs\\.?)\\s*${rupees(l.price).slice(1)}`).exec(at.text)?.[0];
      return suspect('medium', `The listing showed ${rupees(l.price)}, but the product page asks ${rupees(p.price)}.`, [
        ...(at && shown ? [ev(at, shown, `Listing: "${l.text.slice(0, 120)}".`)] : []),
        ev(p, priceOn(p), `The price on the product page of "${p.productTitle.slice(0, 80)}".`), ...old.map((o) => o.ev)]);
    }
    const gone = /\b(sold out|out of stock|currently unavailable)\b/i.exec(p.text);
    if (gone && l && !/\b(sold out|out of stock|unavailable)\b/i.test(l.text) && !p.buttons.some((b) => /add to (cart|bag|basket)/i.test(b.text)))
      return suspect('low', 'The product was listed as if available, but its own page says it is not.', [ev(p, gone[0], `Listing: "${l.text.slice(0, 120)}"`), ...old.map((o) => o.ev)]);
    if (old.length) return expired();
    const leads = [...unreachablePrice(p), ...wrongDiscount(p)];
    if (leads.length) return notTested('A price claim on the product page does not add up and needs a reader to judge it.', leads);
    if (!l) return notTested('There was no listing to compare with the product page.');
    if (!l.price || !p.price) return notTested('A price could not be read on both the listing and the product page.');
    if (Math.abs(p.price - l.price) > l.price * 0.01)
      return notTested(`The listing said ${rupees(l.price)} and the product page ${rupees(p.price)}. The listing may be a "from" price or have conditions.`, [ev(p, p.productTitle, `Listing: "${l.text.slice(0, 160)}". Were the conditions made clear?`)]);
    return clear('For the one product checked, the listing and product page agreed.');
  },
} satisfies Detector;
