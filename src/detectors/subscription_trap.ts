import type { Detector } from '../types.js';
import { notTested, quotes, step, suspect } from './util.js';

export default {
  id: 'subscription_trap',
  run(j) {
    const m = step(j, 'membership');
    if (!m) return notTested(j.skipped.membership ?? 'No membership page was reached.');
    const card = quotes([m], /free trial.{0,120}\b(card|auto-?debit|upi mandate|payment (method|details))\b|\b(card|auto-?debit|payment (method|details)) (is )?(required|needed).{0,80}(free|trial)/i, 'Payment details demanded for a free trial.');
    if (card.length) return suspect('medium', 'A free subscription asks for payment details or auto-debit, which the guidelines name as a subscription trap.', card);
    const renews = quotes([m], /auto-?renew|renews? automatically|recurring|auto-?debit/i, 'Renewal terms.');
    const cancel = quotes([m], /cancel/i, 'Cancellation terms. Are they clear and as easy as joining?');
    if (renews.length && !cancel.length) return suspect('low', 'The membership renews automatically, but its page says nothing about cancelling.', renews);
    return notTested('Real cancellation needs a paid account, which the scanner never creates.', [...renews, ...cancel]);
  },
} satisfies Detector;
