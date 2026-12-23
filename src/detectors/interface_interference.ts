import type { Detector, Evidence } from '../types.js';
import { ADDON, clear, ev, main, suspect } from './util.js';

const NO = /^(no\b|not now|skip|later|maybe later|reject|decline|deny|i don'?t|i('ll| will)|continue without|only necessary)/i;

export default {
  id: 'interface_interference',
  run(j) {
    const hits: Evidence[] = [], review: Evidence[] = [];
    for (const s of main(j)) {
      for (const p of s.popups) {
        const no = p.buttons.find((b) => NO.test(b.text));
        const yes = p.buttons.filter((b) => b !== no && b.text.length > 1 && !/^(x|×|✕|✖|close)$/i.test(b.text)).sort((a, b) => b.width * b.height - a.width * a.height)[0];
        if (no && yes) {
          const faint = no.contrast !== null && no.contrast < 3 && (yes.contrast === null || yes.contrast > no.contrast + 1);
          const tiny = no.fontSize < 11 && yes.fontSize >= no.fontSize * 1.4;
          if (faint || tiny) hits.push(ev(s, no.text, `The way to decline is ${[faint && `faint (contrast ${no.contrast}:1)`, tiny && `tiny (${no.fontSize}px)`].filter(Boolean).join(' and ')}, next to a prominent "${yes.text.slice(0, 40)}".`));
        } else if (!p.closeRef && p.buttons.length) review.push(ev(s, p.text.slice(0, 200), 'No way to refuse or close this pop-up was found.'));
      }
      for (const c of s.checkboxes) if (c.checked && !ADDON.test(c.label) && /newsletter|marketing|promotion|offers|whatsapp|share my|third part/i.test(c.label))
        hits.push(ev(s, c.label, 'This consent box was already ticked.'));
    }
    // A dearer option chosen for the shopper when a cheaper one of the same kind exists.
    for (const s of main(j)) for (const c of s.checkboxes.filter((x) => x.radio && x.checked)) {
      const cost = (t: string) => { const m = /(?:₹|\bRs\.?)\s*([\d,]+)/i.exec(t); return m ? Number(m[1].replace(/,/g, '')) : /\bfree\b/i.test(t) ? 0 : null; };
      const mine = cost(c.label), other = s.checkboxes.filter((x) => x.radio && x.group === c.group && x !== c).find((x) => { const n = cost(x.label); return n !== null && mine !== null && n < mine; });
      if (other) review.push(ev(s, c.label, `Chosen in advance, although "${other.label.slice(0, 60)}" costs less.`));
    }
    const uniq = hits.filter((e, i) => hits.findIndex((x) => x.quote === e.quote) === i);
    if (uniq.length) return suspect('medium', 'The design favours the option the seller prefers and hides the alternative.', uniq, review);
    return clear('No faint, tiny or pre-ticked choices were measured on the pages visited.', review);
  },
} satisfies Detector;
