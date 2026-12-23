import type { Detector, Evidence } from '../types.js';
import { clear, notTested, suspect } from './util.js';

export default {
  id: 'nagging',
  run(j) {
    const all = Object.values(j.popupShown);
    const back = all.filter((p) => p.dismissed >= 1 && p.count > p.dismissed || p.dismissed >= 2).filter((p) => p.count >= 2);
    const toEv = (p: (typeof all)[number], note: string): Evidence => ({ stepId: p.stepIds[p.stepIds.length - 1], quote: p.text.slice(0, 200), note });
    const first = (p: (typeof all)[number]): Evidence => ({ stepId: p.stepIds[0], quote: p.text.slice(0, 200), note: 'The first time. The scanner closed it.' });
    if (back.length) {
      const worst = Math.max(...back.map((p) => p.count));
      return suspect(worst >= 3 ? 'high' : 'medium', `A pop-up came back after being dismissed (shown ${worst} times in one short visit).`,
        back.flatMap((p) => [first(p), toEv(p, `Shown ${p.count} times, closed ${p.dismissed} times.`)]));
    }
    // A panel that opens because "Add to cart" was pressed is an answer to the visitor, not an interruption.
    const stuck = all.filter((p) => !p.dismissed && !p.stepIds.every((id) => /-(added|cart|checkout)$/.test(id)));
    if (stuck.length) return notTested('A pop-up could not be closed by the scanner, so its return could not be tested.', stuck.map((p) => toEv(p, 'Can a user refuse this?')));
    return clear(all.length ? 'Pop-ups stayed away once dismissed.' : 'No pop-ups appeared during the visit.');
  },
} satisfies Detector;
