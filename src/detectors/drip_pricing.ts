import type { Detector } from '../types.js';
import { FEE, priceOn, TOTAL, addons, clear, ev, notTested, rupees, step, suspect, totalOf } from './util.js';

const kind = (label: string) => /platform|handling|convenience|packag|packing|processing|service|small cart|surge|rain|cod|delivery|shipping/i.exec(label)?.[0].toLowerCase();

export default {
  id: 'drip_pricing',
  run(j) {
    const product = step(j, 'product'), cart = step(j, 'cart'), checkout = step(j, 'checkout');
    if (!product || !cart) return notTested(j.skipped.cart ?? 'The cart was not reached.');
    const seen = new Set<string>();
    const fees = [cart, checkout].filter((s) => !!s).flatMap((s) => s.amounts
      .filter((a) => a.amount > 0 && FEE.test(a.label) && !TOTAL.test(a.label) && !a.offersAdd && !/\b(above|over|free|save|add|spend|upto|up to)\b/i.test(a.label))
      .filter((a) => { const k = kind(a.label) ?? a.label; return !seen.has(k) && !!seen.add(k); })
      .map((a) => ({ s, a })));
    // Delivery menus put the price on the line after the name; elsewhere it must be on the same line.
    const menu = (step(j, 'options')?.text ?? '').split('\n');
    const shown = [...product.text.split('\n'), ...menu.map((t, i) => `${t} ${menu[i + 1] ?? ''}`)];
    // A fee counts as disclosed if the product page mentions that kind of fee with an amount.
    const told = (label: string) => shown.some((t) => t.toLowerCase().includes(kind(label) ?? label.toLowerCase()) && /₹|\bRs\b|\bINR\b/i.test(t));
    const hidden = fees.filter((f) => !told(f.a.label));
    if (hidden.length) {
      const late = hidden.some((f) => f.s.name === 'checkout');
      return suspect(late ? 'high' : 'medium', `Charges appeared in the ${late ? 'checkout' : 'cart'} that the product page did not mention.`,
        [...(product.price ? [ev(product, priceOn(product), 'The price on the product page. No such charge is mentioned there.')] : []),
          ...hidden.map((f) => ev(f.s, f.a.text, `First seen in the ${f.s.name}.`))]);
    }
    const end = checkout && totalOf(checkout) !== null ? checkout : cart, total = totalOf(end);
    if (total === null || !product.price) return notTested('The product price or the final total could not be read.');
    const known = fees.reduce((n, f) => n + f.a.amount, 0) + addons(end).reduce((n, a) => n + a.amount, 0);
    const tax = end.amounts.filter((a) => /\b(gst|tax(es)?)\b/i.test(a.label) && !/incl/i.test(a.label) && !TOTAL.test(a.label)).reduce((n, a) => n + a.amount, 0);
    if (total - product.price - known - tax > Math.max(2, product.price * 0.01))
      return suspect('low', `The total (${rupees(total)}) is higher than the product price (${rupees(product.price)}) with no explanation found.`, [ev(end, end.amounts.filter((a) => a.amount === total).pop()?.text ?? 'Total')]);
    if (!checkout) return notTested(`No late charges up to the cart, but checkout was not reached: ${j.skipped.checkout ?? 'unknown reason'}`);
    if (totalOf(checkout) === null) return notTested('No late charges up to the cart. The checkout page showed no total (it may ask for sign-in or details first), so later charges could not be seen.');
    return clear('No undisclosed charge was found between the product page and checkout. The payment step itself was not opened.');
  },
} satisfies Detector;
