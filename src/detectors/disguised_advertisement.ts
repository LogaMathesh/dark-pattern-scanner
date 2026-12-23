import type { Detector, Evidence } from '../types.js';
import { ev, main, notTested, suspect } from './util.js';

export default {
  id: 'disguised_advertisement',
  run(j) {
    const weak: Evidence[] = [], bare: Evidence[] = [], review: Evidence[] = [];
    for (const s of main(j)) {
      for (const a of s.adLabels) {
        if ((a.contrast !== null && a.contrast < 3) || a.fontSize < 9) weak.push(ev(s, a.text, `Advert label is hard to see: ${a.fontSize}px, contrast ${a.contrast ?? 'unknown'}:1.`));
        else review.push(ev(s, a.text, 'Advert label. Is it clear next to the content?'));
      }
      for (const l of s.adLinks) if (!l.labelled && l.text) bare.push(ev(s, l.text, `The link goes through an advertising address (${l.href.slice(0, 80)}) but no label was found.`));
    }
    if (weak.length) return suspect('medium', 'Paid placements are labelled so faintly that they pass for normal results.', [...weak, ...bare]);
    if (bare.length) return suspect('low', 'Links that look like paid placements carry no advert label.', bare);
    if (review.length) return notTested('Labelled adverts were found and need a reader to judge how clear they are.', review);
    return notTested('No sign of paid placements was found on the pages visited. Search results, where adverts are most likely, are not visited.');
  },
} satisfies Detector;
