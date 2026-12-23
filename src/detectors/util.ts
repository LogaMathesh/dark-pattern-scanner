import type { Evidence, Finding, Journey, Step, StepName } from '../types.js';
export type Out = Omit<Finding, 'pattern'>;
export const step = (j: Journey, n: StepName): Step | undefined => j.steps.find((s) => s.name === n);
/** Steps a visitor sees, without the fresh-session copies. */
export const main = (j: Journey) => j.steps.filter((s) => s.name !== 'recheck');
export const ev = (s: Step, quote: string, note?: string): Evidence => ({ stepId: s.id, quote: quote.trim().slice(0, 300), note });
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
export const notTested = (reason: string, review?: Evidence[]): Out => ({ status: 'not_tested', reason, evidence: [], review: review?.length ? review.slice(0, 12) : undefined });
export const clear = (reason: string, review?: Evidence[]): Out => ({ status: 'not_observed', reason, evidence: [], review: review?.length ? review.slice(0, 12) : undefined });
export const suspect = (confidence: Finding['confidence'], reason: string, evidence: Evidence[], review?: Evidence[]): Out => ({ status: 'suspected', confidence, reason, evidence: evidence.slice(0, 8), review });

/** Text around each match, for a reader to judge. */
export function quotes(steps: Step[], re: RegExp, note?: string, max = 8): Evidence[] {
  const out: Evidence[] = [], seen = new Set<string>();
  for (const s of steps) for (const line of s.text.split('\n')) {
    const t = line.trim();
    if (t.length < 3 || !re.test(t) || seen.has(t)) continue;
    seen.add(t);
    const at = Math.max(0, t.search(re) - 100);
    out.push(ev(s, t.slice(at, at + 260), note));
    if (out.length >= max) return out;
  }
  return out;
}
/** The price as the product page writes it, so that it can be pointed at. */
export const priceOn = (s: Step) => new RegExp(`(?:₹|Rs\\.?|INR)\\s*${rupees(s.price!).slice(1)}`, 'i').exec(s.text)?.[0] ?? s.productTitle;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const UNTIL = /\b(?:valid|offer|ends?|expires?|expiry|sale)\b[^.\n]{0,40}?\b(?:till|until|up ?to|through|ends?(?: on)?|expires?(?: on)?|on)\b[:\s]*(?:(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?,?[\s-]+(20\d\d)|([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d\d)|(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d))/i;
/** The end of the day (India time) on which an offer says it stops, if the line states one. */
export function offerEnd(line: string): number | null {
  const m = UNTIL.exec(line);
  if (!m) return null;
  const month = m[2] ?? m[4];
  const mo = month ? MONTHS.indexOf(month.slice(0, 3).toLowerCase()) : Number(m[8]) - 1; // Indian order: day/month/year
  const d = Number(m[1] ?? m[5] ?? m[7]), y = Number(m[3] ?? m[6] ?? m[9]);
  if (mo < 0 || mo > 11 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo, d, 18, 30); // midnight IST after that day
}
export const ADDON = /insur|warrant|protection|protect plan|donat|charit|\btip\b|membership|subscription|assured? plan|care plan|contribution|gift wrap/i;
export const FEE = /\b(platform|handling|convenience|packag(ing|e)|packing|processing|service|small cart|surge|rain|cod|delivery|shipping)\b.*\b(fee|fees|charge|charges)\b|\b(delivery|shipping|handling|packaging)\b/i;
export const TOTAL = /\b(grand total|order total|total amount|amount payable|total payable|to pay|total)\b/i;
export const totalOf = (s: Step): number | null => {
  const rows = s.amounts.filter((a) => TOTAL.test(a.label) && !/sub-?total|saving|discount|\bmrp\b|total items/i.test(a.label));
  return rows.length ? rows[rows.length - 1].amount : null;
};
/** Paid extras in a cart that the scanner never chose. Offers with their own "Add" button do not count. */
export const addons = (s: Step) => s.amounts.filter((a) => a.amount > 0 && ADDON.test(a.label) && !a.offersAdd && !TOTAL.test(a.label) && !/\b(add|get|buy|save|worth|up ?to|above|over|free)\b/i.test(a.label));
