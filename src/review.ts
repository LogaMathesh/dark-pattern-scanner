import { PATTERNS, patternById } from './rules/index.js';
import type { Scan } from './store.js';
import type { Finding } from './types.js';

export interface FinalFinding extends Finding { source: 'fixed check' | 'reviewed'; fixedCheck?: Finding }

/** A review replaces the fixed check's result, but the original stays visible. */
export function finalFindings(scan: Scan): FinalFinding[] {
  const reviews = new Map(scan.reviews.map((r) => [r.pattern, r]));
  return PATTERNS.map((p) => {
    const fixed = scan.findings.find((f) => f.pattern === p.id) ?? { pattern: p.id, status: 'not_tested' as const, reason: 'No result.', evidence: [] };
    const r = reviews.get(p.id);
    return r ? { ...r, source: 'reviewed', fixedCheck: fixed } : { ...fixed, source: 'fixed check' };
  });
}

const norm = (s: string) => s.normalize('NFKC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();

/** Checks a judgement against the saved evidence. Returns a list of problems; empty means it can be stored. */
export function validateReview(scan: Scan, f: Finding): string[] {
  const p = patternById(f.pattern);
  if (!p) return [`"${f.pattern}" is not one of the 13 patterns.`];
  const steps = scan.journey?.steps ?? [], errors: string[] = [];
  for (const e of f.evidence) {
    const s = steps.find((x) => x.id === e.stepId);
    if (!s) { errors.push(`Step "${e.stepId}" does not exist in this scan.`); continue; }
    const q = norm(e.quote);
    const hay = norm([s.text, s.title, ...s.buttons.map((b) => b.text), ...s.checkboxes.map((c) => c.label), ...s.popups.map((x) => x.text), ...s.amounts.map((a) => a.text)].join('\n'));
    if (q.length < 2 || !hay.includes(q)) errors.push(`The quote "${e.quote.slice(0, 80)}" does not appear in step ${e.stepId}. Quote the page exactly.`);
  }
  if (f.status === 'suspected' && !f.evidence.length) errors.push('A suspected pattern needs at least one exact quote as evidence.');
  if (f.status === 'suspected' && !f.confidence) errors.push('A suspected pattern needs a confidence level.');
  if (f.status === 'not_observed') {
    const missing = p.needs.filter((n) => !steps.some((s) => s.name === n));
    if (missing.length) errors.push(`"${p.name}" cannot be marked not_observed, because these steps were not captured: ${missing.join(', ')}. Use not_tested.`);
  }
  return errors;
}
