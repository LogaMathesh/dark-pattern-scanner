import { patternById } from '../rules/index.js';
import type { Detector, Finding, Journey } from '../types.js';
import bait_and_switch from './bait_and_switch.js';
import basket_sneaking from './basket_sneaking.js';
import confirm_shaming from './confirm_shaming.js';
import disguised_advertisement from './disguised_advertisement.js';
import drip_pricing from './drip_pricing.js';
import false_urgency from './false_urgency.js';
import forced_action from './forced_action.js';
import interface_interference from './interface_interference.js';
import nagging from './nagging.js';
import rogue_malware from './rogue_malware.js';
import saas_billing from './saas_billing.js';
import subscription_trap from './subscription_trap.js';
import trick_question from './trick_question.js';

// In the order of the guidelines.
export const DETECTORS: Detector[] = [false_urgency, basket_sneaking, confirm_shaming, forced_action, subscription_trap, interface_interference,
  bait_and_switch, drip_pricing, disguised_advertisement, nagging, trick_question, saas_billing, rogue_malware];

export function detectAll(j: Journey): Finding[] {
  return DETECTORS.map((d) => {
    if (j.blocked || !j.steps.length) return { pattern: d.id, status: 'not_tested', reason: j.blocked ?? 'No page could be captured.', evidence: [] };
    try {
      const r: Finding = { pattern: d.id, ...d.run(j) };
      // "Not observed" is only honest if the pages where the pattern would show were actually seen.
      const missing = patternById(d.id)!.needs.filter((n) => !j.steps.some((s) => s.name === n));
      if (r.status === 'not_observed' && missing.length) return { ...r, status: 'not_tested', reason: `Nothing was seen on the pages visited, but this step was missed: ${missing.join(', ')}. ${j.skipped[missing[0]] ?? ''}`.trim() };
      return r;
    } catch (e) {
      return { pattern: d.id, status: 'not_tested', reason: `The check failed: ${String(e).slice(0, 150)}`, evidence: [] };
    }
  });
}
