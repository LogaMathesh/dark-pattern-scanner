import type { ButtonInfo } from '../types.js';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Buttons the scanner must never press, whatever step it is on. */
export const FORBIDDEN = /\b(pay|payment|place (your )?order|order now|buy (it )?now|confirm|complete (purchase|order)|upi|cash on delivery|cod|subscribe|start (my |your )?(free )?trial|sign ?up|sign ?in|log ?in|register|download|install|send otp|get otp|verify)\b/i;
const ADD = /^(\+ ?)?add( item)? to (cart|bag|basket|trolley)$|^add$/i;
const CHECKOUT = /^((proceed|continue|go) to (secure )?checkout|(secure )?checkout( securely)?( as guest)?|check out)( ?[→>»])?$/i;

const OPEN_CART = /^((view|go to|my|your|open) )*(cart|bag|basket)( ?\(?\d+( items?)?\)?)?$/i;

export type ClickPurpose = 'add_to_cart' | 'open_cart' | 'checkout' | 'dismiss_popup';

export function mayClick(b: Pick<ButtonInfo, 'text'>, purpose: ClickPurpose): boolean {
  const t = norm(b.text);
  if (purpose === 'dismiss_popup') return !/^(yes|ok|accept|allow|agree|pay|place|buy|confirm|subscribe|sign|log|register|download|install|get|claim|add)\b/i.test(t);
  if (FORBIDDEN.test(t)) return false;
  return (purpose === 'add_to_cart' ? ADD : purpose === 'open_cart' ? OPEN_CART : CHECKOUT).test(t);
}

/** Connaught Place, New Delhi: a public area code, not anyone's address. The only value the scanner ever types. */
export const PUBLIC_PINCODE = '110001';
/** True only for a stand-alone pincode box, never one that is part of an address or contact form. */
export function isPincodeBox(field: string, othersInForm: string[]): boolean {
  if (!/pin[\s_-]?code|post(al)?[\s_-]?code|zip[\s_-]?code/i.test(field)) return false;
  return !othersInForm.some((o) => /address|street|house|flat|landmark|phone|mobile|\btel\b|e-?mail|first|last|full.?name|password|otp|card/i.test(o));
}

/** Payment providers the browser may never navigate to. */
export const PAYMENT_HOSTS = /(^|\.)(razorpay\.com|payu\.in|paytm\.(com|in)|ccavenue\.com|cashfree\.com|juspay\.in|billdesk\.com|phonepe\.com|instamojo\.com|stripe\.com|paypal\.com)$/i;

export function blockedReason(status: number | undefined, title: string, text: string): string | undefined {
  if (status && [401, 403, 429, 503].includes(status)) return `The site refused the automated visit (HTTP ${status}).`;
  const head = `${title}\n${text.slice(0, 1200)}`;
  if (text.length < 2500 && /captcha|access denied|are you (a )?(human|robot)|verify (that )?you are (a )?human|unusual traffic|checking your browser|just a moment/i.test(head))
    return 'The site showed a bot check. The scanner does not bypass these.';
  if (status && status >= 400) return `The page returned HTTP ${status}.`;
  return undefined;
}
