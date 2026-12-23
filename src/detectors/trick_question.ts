import type { Detector, Evidence } from '../types.js';
import { clear, ev, main, notTested, suspect } from './util.js';

const DOUBLE = /\b(un-?tick|un-?check|do not (tick|check)|don'?t (tick|check))\b.{0,80}\b(not|don'?t|opt(ing)? out|stop|unsubscribe)\b|\b(don'?t|do not|not)\b.{0,50}\b(opt(ing)? out|not (to )?(receive|get)|unsubscribe|stop receiving)\b/i;

export default {
  id: 'trick_question',
  run(j) {
    const hits: Evidence[] = [], review: Evidence[] = [], seen = new Set<string>();
    const look = (s: ReturnType<typeof main>[number], t: string, note: string) => {
      if (!t || seen.has(t)) return;
      seen.add(t);
      if (DOUBLE.test(t)) hits.push(ev(s, t, 'Double negative: ticking or agreeing means the opposite of what it seems.'));
      else review.push(ev(s, t, note));
    };
    for (const s of main(j)) {
      for (const c of s.checkboxes) if (!c.radio && c.label.split(' ').length >= 5) look(s, c.label, `Checkbox, ${c.checked ? 'ticked' : 'not ticked'}. Is its meaning clear?`);
      for (const p of s.popups) if (p.text.includes('?')) look(s, p.text.slice(0, 250), 'Pop-up question. Do the answers match it?');
    }
    if (hits.length) return suspect('medium', 'A choice is worded with a confusing double negative.', hits, review.slice(0, 8));
    if (review.length) return notTested('Choices were found whose wording needs a reader to judge.', review);
    return clear('No confusing choices were found on the pages visited.');
  },
} satisfies Detector;
