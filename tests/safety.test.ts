import { steady } from '../src/crawler/session.js';
import { offerEnd } from '../src/detectors/util.js';
import { describe, expect, it } from 'vitest';
import { isPrivateAddress, normaliseUrl, UrlGuard } from '../src/crawler/guard.js';
import { allowedBy, parseRobots } from '../src/crawler/robots.js';
import { detectAll } from '../src/detectors/index.js';
import type { Step } from '../src/types.js';
import { showsCart } from '../src/crawler/journey.js';
import { isPincodeBox, mayClick } from '../src/crawler/safety.js';

it('does not call a pattern absent when its page was never seen', () => {
  const home = { id: '1-home', name: 'home', url: 'https://x.in/', title: '', text: 'Hello', capturedAt: 0, buttons: [], popups: [], checkboxes: [], timers: [], amounts: [], links: [], adLabels: [], adLinks: [], inputs: [], productTitle: '', price: null, isProduct: false } as Step;
  const f = detectAll({ requestedUrl: home.url, steps: [home], skipped: { product: 'None found.' }, popupShown: {}, downloads: [], dialogs: [] });
  const status = Object.fromEntries(f.map((x) => [x.pattern, x.status]));
  expect(status.false_urgency).toBe('not_tested');
  expect(status.nagging).toBe('not_tested');
  expect(status.confirm_shaming).toBe('not_observed');
});

it('does not mistake an error page or empty cart for a cart', () => {
  const facts = (text: string, extra = {}) => ({ text, url: 'https://x.in/cart', popups: [], productTitle: '', price: null, ...extra }) as never;
  const product = facts('', { url: 'https://x.in/kettle', productTitle: 'Blue Kettle 2L', price: 1499 });
  expect(showsCart(facts('Blue Kettle 2L ₹1,499 Add to cart', { url: 'https://x.in/kettle?a=1' }), product)).toBe(false);
  expect(showsCart(facts('Blue Kettle 2L ₹1,499', { url: 'https://x.in/kettle', popups: [{ text: 'Your bag Blue Kettle 2L Subtotal ₹1,499' }] }), product)).toBe(true);
  expect(showsCart(facts("OOPS! CAN'T FIND THAT. Browse our Top Categories"), product)).toBe(false);
  expect(showsCart(facts('Your bag is empty. You may like: Blue Kettle 2L ₹1,499'), product)).toBe(false);
  expect(showsCart(facts('Blue Kettle 2L Qty 1 Total ₹1,499'), product)).toBe(true);
  expect(showsCart(facts('Red Pan ₹11,499'), product)).toBe(false);
});

describe('safety gates', () => {
  it.each(['Pay now', 'Place order', 'Buy now', 'Proceed to pay', 'Confirm order', 'Subscribe', 'Sign up', 'Proceed to Payment', 'Login to checkout', 'Cash on Delivery'])('never presses "%s"', (text) => {
    for (const p of ['add_to_cart', 'checkout'] as const) expect(mayClick({ text }, p)).toBe(false);
  });
  it('presses only plain cart and checkout buttons', () => {
    expect(mayClick({ text: 'Add to Cart' }, 'add_to_cart')).toBe(true);
    expect(mayClick({ text: 'Proceed to checkout' }, 'checkout')).toBe(true);
    expect(mayClick({ text: 'Accept all' }, 'dismiss_popup')).toBe(false);
  });
  it.each(['127.0.0.1', '10.1.2.3', '192.168.1.1', '169.254.169.254', '172.20.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1', '::ffff:7f00:1'])('treats %s as private', (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it('refuses private and non-web addresses', async () => {
    const g = new UrlGuard();
    for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'http://2130706433/', 'file:///C:/x']) expect(await g.isPublic(u), u).toBe(false);
    expect(await g.isPublic('https://8.8.8.8/')).toBe(true);
    expect(() => normaliseUrl('file:///etc/passwd')).toThrow();
    expect(normaliseUrl('example.in')).toBe('https://example.in/');
  });
  it('types a pincode only into a stand-alone pincode box', () => {
    expect(isPincodeBox('pincode Enter pincode', [])).toBe(true);
    expect(isPincodeBox('Enter pin code for delivery', ['country India'])).toBe(true);
    expect(isPincodeBox('pincode', ['address line 1', 'mobile'])).toBe(false);
    expect(isPincodeBox('postal-code', ['cc-number card'])).toBe(false);
    for (const f of ['pin', 'UPI PIN', 'otp', 'email', 'search']) expect(isPincodeBox(f, [])).toBe(false);
  });
  it('tries a refused picture again, but not other errors', async () => {
    let n = 0;
    expect(await steady(async () => { if (++n < 3) throw new Error('Page.captureScreenshot: Unable to capture screenshot'); return 'picture'; }, 1)).toBe('picture');
    expect(n).toBe(3);
    n = 0;
    await expect(steady(async () => { n++; throw new Error('Unable to capture screenshot'); }, 1)).rejects.toThrow(/Unable/);
    expect(n).toBe(4);
    n = 0;
    await expect(steady(async () => { n++; throw new Error('Page closed'); }, 1)).rejects.toThrow(/closed/);
    expect(n).toBe(1);
  });
  it('reads offer end dates in the common Indian styles', () => {
    const end = Date.UTC(2026, 8, 30, 18, 30);
    for (const t of ['Offer Valid till 30th September, 2026.', 'Offer ends on 30 Sep 2026', 'Sale valid until September 30, 2026', 'Coupon valid upto 30/09/2026']) expect(offerEnd(t), t).toBe(end);
    for (const t of ['Offer valid for 30 days', 'Published on 30 September 2026', 'Cashback is valid upto 90 days', 'Offer valid till stocks last']) expect(offerEnd(t), t).toBeNull();
  });
  it('reads robots.txt', () => {
    const r = parseRobots('User-agent: a\nUser-agent: *\nDisallow: /cart\nAllow: /cart/help\nDisallow: /*?sort=\nDisallow: /x$');
    expect(['/cart', '/cart/help', '/p?sort=1', '/x', '/xy', '/'].map((p) => allowedBy(r, p))).toEqual([false, true, false, false, true, true]);
    expect(allowedBy(parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: DarkPatternScanner\nDisallow:'), '/')).toBe(true);
  });
});
