import { STOCK } from '../crawler/journey.js';
import type { Detector, Evidence, Journey } from '../types.js';
import { clear, ev, main, notTested, quotes, suspect } from './util.js';

const stock = (t: string) => { const m = STOCK.exec(t); return m ? { quote: m[0], n: Number(m[1] ?? m[2]) } : null; };
const CLAIM = /\b(hurry|selling fast|almost gone|limited time|ends (soon|today|tonight)|last chance|in high demand|only \d+ (\w+ )?left)\b|\b\d+\+? (people|others|customers|shoppers)\b.{0,30}\b(viewing|looking|bought|cart|watching)/i;

/** Review counts that the page itself contradicts: false popularity falls under this pattern. */
function contradictions(j: Journey): Evidence[] {
  return main(j).filter((s) => s.name === 'product').flatMap((s) => {
    const n = /\b([1-9]\d*)\s+(?:customer )?reviews\b/i.exec(s.text), none = /\bno (?:customer )?reviews\b[^\n]{0,80}/i.exec(s.text);
    return n && none ? [ev(s, n[0], 'The page claims reviews here.'), ev(s, none[0], 'The same page says there are none. Is the popularity claim false?')] : [];
  });
}

export default {
  id: 'false_urgency',
  run(j) {
    const strong: Evidence[] = [], soft: Evidence[] = [];
    for (const again of j.steps.filter((s) => s.name === 'recheck')) {
      const first = j.steps.find((s) => s.name !== 'recheck' && s.url === again.url);
      if (!first) continue;
      const elapsed = (again.capturedAt - first.capturedAt) / 1000;
      for (const [i, t] of first.timers.entries()) {
        const t2 = again.timers.find((x) => x.label === t.label) ?? again.timers[i];
        // A genuine deadline loses the elapsed time; a fake one starts over for each visitor.
        if (t2 && elapsed >= 8 && t2.seconds - (t.seconds - elapsed) > Math.max(5, elapsed * 0.6))
          strong.push(ev(first, t.text, 'The countdown on the first visit.'), ev(again, t2.text, `A new visitor ${Math.round(elapsed)} seconds later: the countdown had started again.`));
      }
      const a = stock(first.text), b = stock(again.text);
      if (a && b && b.n > a.n) soft.push(ev(first, a.quote, 'The stock claim on the first visit.'), ev(again, b.quote, 'A new visitor moments later: the stock had gone up.'));
    }
    // "Offer valid for a limited period" in small print is a legal term, not pressure to buy.
    const terms = /\b(modified|discontinued|withdrawn|prior (intimation|notice)|terms|clubbed)\b/i;
    const review = [...quotes(main(j), CLAIM, 'Urgency claim. Is there any sign that it is false?').filter((e) => !terms.test(e.quote)), ...contradictions(j)];
    if (strong.length) return suspect('high', 'A countdown restarts for every new visitor, so the deadline is not real.', [...strong, ...soft], review);
    if (soft.length) return suspect('medium', 'The stated stock rose between two visits moments apart.', soft, review);
    if (review.length || main(j).some((s) => s.timers.length)) return notTested('Urgency claims are shown, but the scan could not prove them true or false.', review);
    return clear('No countdowns or scarcity claims were found on the pages visited.');
  },
} satisfies Detector;
