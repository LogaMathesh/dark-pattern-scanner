import type { Detector } from '../types.js';
import { notTested, quotes, step, suspect } from './util.js';

export default {
  id: 'saas_billing',
  run(j) {
    const m = step(j, 'membership');
    if (!m) return notTested(j.skipped.membership ?? 'No membership page was reached.');
    const trial = quotes([m], /free trial|try (it )?free|\bfree for \d+/i, 'Trial offer. Does the page say what happens when it ends?');
    const after = quotes([m], /after (the |your )?(free )?trial|trial ends|then (₹|Rs)|auto-?renew|renews? automatically|charged|notif|remind/i, 'Terms after the trial or on renewal.');
    if (trial.length && !after.length) return suspect('low', 'A free trial is offered without saying what is charged when it ends.', trial.map((e) => ({ ...e, note: 'No charge, renewal or reminder terms were found on this page.' })));
    return notTested('Billing notices and renewals can only be seen with a paid account, which the scanner never creates.', [...trial, ...after]);
  },
} satisfies Detector;
