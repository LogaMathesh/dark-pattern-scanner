import type { Detector } from '../types.js';
import { ADDON, addons, clear, ev, notTested, step, suspect } from './util.js';

export default {
  id: 'basket_sneaking',
  run(j) {
    const cart = step(j, 'cart');
    if (!cart) return notTested(j.skipped.cart ?? 'The cart was not reached.');
    const pages = [cart, step(j, 'checkout')].filter((s) => !!s);
    // Skip items whose name is itself the product (e.g. buying an insurance plan).
    const name = (step(j, 'product')?.productTitle ?? '').toLowerCase();
    const own = (label: string) => name.length > 5 && label.toLowerCase().includes(name.slice(0, 40));
    const found = pages.flatMap((s) => [
      ...s.checkboxes.filter((c) => c.checked && !c.radio && ADDON.test(c.label) && /₹|\bRs\b|\bINR\b/i.test(c.label)).map((c) => ev(s, c.label, 'This paid extra was already ticked.')),
      ...addons(s).filter((a) => !own(a.label)).map((a) => ev(s, a.text, 'The scanner added one product only and never chose this.')),
    ]);
    const unique = found.filter((e, i) => found.findIndex((x) => x.quote === e.quote) === i);
    if (unique.length) return suspect('high', 'The cart contained a paid extra that was never selected.', unique);
    return clear('No paid extras were found beyond the product added. Disclosed delivery fees and taxes do not count under the guidelines.');
  },
} satisfies Detector;
