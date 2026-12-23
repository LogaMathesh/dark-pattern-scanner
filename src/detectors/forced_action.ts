import type { Detector, Evidence } from '../types.js';
import { clear, ev, main, quotes, step, suspect } from './util.js';

const APP_ONLY = /\b(only available (on|in|through) (our |the )?app|(download|install) (our |the )?app to (continue|proceed|buy|order|checkout|view)|app[- ]only)\b/i;

export default {
  id: 'forced_action',
  run(j) {
    const hits: Evidence[] = quotes(main(j), APP_ONLY, 'The user must install an app to go on.', 3);
    for (const s of main(j)) {
      for (const p of s.popups) if (!p.closeRef && p.inputs.some((i) => /phone|mobile|tel|email/.test(i)) && s.name !== 'checkout')
        hits.push(ev(s, p.text.slice(0, 200), 'This pop-up asks for contact details and no way to close it was found.'));
      for (const c of s.checkboxes) if (c.required && /newsletter|offers|promotion|marketing|whatsapp updates/i.test(c.label))
        hits.push(ev(s, c.label, 'Marketing sign-up is mandatory.'));
    }
    const checkout = step(j, 'checkout');
    const login = checkout && checkout.inputs.some((i) => /password|otp|phone|mobile|tel|email/.test(i)) && !/guest/i.test(checkout.text);
    const review = login ? [ev(checkout, checkout.text.slice(0, 200), 'Contact details or login asked for at checkout, with no guest option seen. Often needed for delivery, so not a violation by itself.')] : undefined;
    if (hits.length) return suspect('medium', 'The user must do something unrelated, or give contact details, to continue.', hits, review);
    return clear(checkout ? 'No unrelated action was demanded on the pages visited.' : 'No unrelated action was demanded before checkout. Checkout itself was not reached.', review);
  },
} satisfies Detector;
