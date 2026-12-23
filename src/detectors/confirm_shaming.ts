import type { Detector, Evidence } from '../types.js';
import { clear, ev, main, notTested, suspect } from './util.js';

const SHAME = /\b(no,? (thanks?,? )?)?i('ll| will| would)? ?(don'?t|do not|hate|prefer|like|love|rather|stay|risk|am not|'m not)\b.{0,50}\b(sav(e|ing)|discount|deal|money|full price|pay(ing)? more|unsecured|unprotected|risk|care|miss(ing)? out|offer)/i;
const DECLINE = /^(no\b|not\b|skip|later|i('ll| will| don'?t| do not)|continue without|decline|reject)/i;

// Plain, factual ways to say no.
const NEUTRAL = /^((no,? )?(thanks|thank you)|(continue|proceed|checkout) without( any)? (add-?ons?|an? \w+|\w+)|(skip|no),? (for now|continue( shopping)?|and continue)|not (now|interested)|remind me later)[.!]?$/i;

export default {
  id: 'confirm_shaming',
  run(j) {
    const hits: Evidence[] = [], review: Evidence[] = [];
    for (const s of main(j)) {
      const texts = new Set([...s.popups.flatMap((p) => p.buttons.map((b) => b.text)), ...s.buttons.map((b) => b.text), ...s.checkboxes.map((c) => c.label)]);
      for (const t of texts) {
        if (SHAME.test(t)) hits.push(ev(s, t, 'Option to decline, worded to shame the user.'));
        else if (DECLINE.test(t) && t.length > 12 && !NEUTRAL.test(t)) review.push(ev(s, t, 'Option to decline. Is the wording neutral?'));
      }
    }
    if (hits.length) return suspect('medium', 'Declining an offer requires agreeing to a shaming statement.', hits, review);
    if (review.length) return notTested('Decline wording was found and needs a reader to judge it.', review);
    return clear('No option to decline used shaming words on the pages visited.');
  },
} satisfies Detector;
