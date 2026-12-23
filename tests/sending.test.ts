import { request } from 'node:http';
import { createServer, type Server, type Socket } from 'node:net';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

// Nothing here can reach Gmail or the helpline: a pretend mail server on this computer takes every message.
const out = mkdtempSync(join(tmpdir(), 'dps-send-')), GOOD = 'abcdabcdabcdabcd', ME = 'person@gmail.com';
process.env.DPS_TEST_MODE = '1'; process.env.DPS_OUTPUT_DIR = out;
const { Store } = await import('../src/store.js');
const { SigningPage } = await import('../src/send/page.js');
const { PATTERNS } = await import('../src/rules/index.js');
const { launchBrowser } = await import('../src/crawler/session.js');

interface Got { from: string; to: string[]; data: string }
let smtp: Server, inbox: Got[] = [], mode: 'ok' | 'drop' | 'refuse' = 'ok';
const talk = (s: Socket) => {
  let got: Got = { from: '', to: [], data: '' }, inData = false, buf = '';
  s.on('error', () => {}); s.write('220 test\r\n');
  s.on('data', (c) => {
    buf += c.toString('latin1');
    for (;;) {
      if (inData) {
        const e = buf.indexOf('\r\n.\r\n'); if (e < 0) return;
        got.data = buf.slice(0, e); buf = buf.slice(e + 5); inData = false;
        if (mode === 'drop') return void s.destroy();
        if (mode === 'refuse') { got = { from: '', to: [], data: '' }; s.write('550 blocked\r\n'); continue; }
        inbox.push(got); got = { from: '', to: [], data: '' }; s.write('250 ok\r\n'); continue;
      }
      const n = buf.indexOf('\r\n'); if (n < 0) return;
      const line = buf.slice(0, n); buf = buf.slice(n + 2);
      if (/^EHLO/i.test(line)) s.write('250-test\r\n250 AUTH PLAIN\r\n');
      else if (/^AUTH PLAIN/i.test(line)) s.write(Buffer.from(line.slice(11), 'base64').toString().split('\0')[2] === GOOD ? '235 ok\r\n' : '535 bad credentials\r\n');
      else if (/^MAIL FROM/i.test(line)) { got.from = line; s.write('250 ok\r\n'); }
      else if (/^RCPT TO/i.test(line)) { got.to.push(/<(.+?)>/.exec(line)![1]); s.write('250 ok\r\n'); }
      else if (/^DATA/i.test(line)) { inData = true; s.write('354 go\r\n'); }
      else if (/^QUIT/i.test(line)) s.end('221 bye\r\n');
      else s.write('250 ok\r\n');
    }
  });
};

const store = new Store(), pages = new SigningPage(store);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const who = { name: 'Asha Rao', place: 'Pune, Maharashtra', contact: '98000 00000', signature: PNG, remember: false };

/** A finished scan with one suspected pattern, without visiting anything. */
const scan = (reviewed = true) => {
  const id = store.createScan('https://shop.example/'), at = Date.now();
  const findings = PATTERNS.map((p) => ({ pattern: p.id, status: p.id === 'basket_sneaking' ? 'suspected' : 'not_observed', confidence: 'high', reason: 'The cart held a paid extra that was never chosen.', evidence: p.id === 'basket_sneaking' ? [{ stepId: '1-cart', quote: 'Protection plan ₹79' }] : [] }));
  const step = { id: '1-cart', name: 'cart', url: 'https://shop.example/cart', title: 'Cart', capturedAt: at, text: 'Protection plan ₹79', popups: [], checkboxes: [], amounts: [], timers: [], adLabels: [], buttons: [] };
  store.finish(id, 'complete', 'Finished', { url: 'https://shop.example/', startedAt: at, steps: [step], skipped: {} } as never, findings as never);
  if (reviewed) store.saveReviews(id, [{ ...findings.find((f) => f.status === 'suspected')!, reviewedAt: at } as never]);
  return id;
};
const open = async (id: string) => { const { file } = await pages.open(id); return /url=(http:[^"]+)"/.exec(readFileSync(file!, 'utf8'))![1]; };
const post = async (url: string, action: string, body: object, headers: Record<string, string> = {}) => {
  const r = await fetch(url + action, { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(url).origin, ...headers }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) as Record<string, any> };
};
const made = async (url: string, look = true) => { const r = await post(url, 'make', who); expect(r.status, r.error).toBe(200); if (look) await (await fetch(`${url}pdf/${r.draft}`)).arrayBuffer(); return r.draft as string; };
const mail = (draft: string, more: object = {}) => ({ draft, gmail: ME, password: 'abcd abcd abcd abcd', checked: true, ...more });
const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : [p]; });

beforeAll(async () => { smtp = createServer(talk); await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r)); process.env.DPS_TEST_SMTP_PORT = String((smtp.address() as { port: number }).port); });
afterAll(() => { smtp?.close(); });
beforeEach(() => { inbox = []; mode = 'ok'; });

it('sends exactly the PDF that was shown, to the helpline only', async () => {
  const id = scan(), url = await open(id), draft = await made(url);
  const shown = Buffer.from(await (await fetch(`${url}pdf/${draft}`)).arrayBuffer());
  // Trying to name another recipient changes nothing.
  const r = await post(url, 'send', mail(draft, { to: 'someone@else.example', recipient: 'x@y.example' }));
  expect(r.status, r.error).toBe(200);
  expect(inbox).toHaveLength(1);
  expect(inbox[0].to).toEqual(['nch-ca@gov.in']);
  expect(inbox[0].from).toContain(ME);
  const part = inbox[0].data.split(/Content-Type: application\/pdf/)[1];
  const b64 = part.slice(part.indexOf('\r\n\r\n')).split('\r\n--')[0].replace(/\s/g, '');
  expect(Buffer.from(b64, 'base64').equals(shown)).toBe(true);
  expect(store.getScan(id).sent).toMatchObject([{ channel: 'email', to: 'nch-ca@gov.in' }]);
  // A second time needs a second yes.
  const twice = await post(url, 'send', mail(draft));
  expect([twice.status, inbox.length]).toEqual([409, 1]);
  expect((await post(url, 'send', mail(draft, { again: true }))).status).toBe(200);
  expect(files(out).filter((f) => { const t = readFileSync(f, 'latin1'); return t.includes(GOOD) || t.includes('abcd abcd abcd abcd'); })).toEqual([]);
});

it('refuses to send before the PDF is seen, checked and reviewed', async () => {
  const url = await open(scan()), draft = await made(url, false);
  expect((await post(url, 'send', mail(draft))).error).toMatch(/Look at the PDF/);
  await (await fetch(`${url}pdf/${draft}`)).arrayBuffer();
  expect((await post(url, 'send', mail(draft, { checked: false }))).error).toMatch(/Tick the box/);
  const newer = await made(url);
  expect((await post(url, 'send', mail(draft))).error).toMatch(/PDF has changed/);
  expect(newer).not.toBe(draft);
  const raw = await open(scan(false)), d2 = await made(raw);
  expect((await post(raw, 'send', mail(d2))).error).toMatch(/not been reviewed/);
  expect(inbox).toEqual([]);
  // A test to oneself is allowed, and never goes to the helpline or counts as sent.
  const t = await post(raw, 'send', mail(d2, { test: true, checked: false }));
  expect(t.status, t.error).toBe(200);
  expect(inbox.map((m) => m.to)).toEqual([[ME]]);
  expect(inbox[0].data).toMatch(/Subject: TEST/);
});

it('explains mail problems honestly', async () => {
  const id = scan(), url = await open(id), draft = await made(url);
  expect((await post(url, 'send', mail(draft, { password: 'zzzz zzzz zzzz zzzz' }))).error).toMatch(/did not accept.*Nothing was sent/);
  expect((await post(url, 'send', mail(draft, { password: 'MyRealPassword1!' }))).error).toMatch(/16 letters/);
  expect((await post(url, 'send', mail(draft, { gmail: 'a@b.com, c@d.com' }))).error).toMatch(/full Gmail address/);
  mode = 'refuse';
  expect((await post(url, 'send', mail(draft))).error).toMatch(/refused the message. Nothing was sent/);
  mode = 'drop';
  const r = await post(url, 'send', mail(draft));
  expect([r.unsure, /not certain/.test(r.error)]).toEqual([true, true]);
  const port = process.env.DPS_TEST_SMTP_PORT; process.env.DPS_TEST_SMTP_PORT = '1';
  expect((await post(url, 'send', mail(draft))).error).toMatch(/could not be reached. Nothing was sent/);
  process.env.DPS_TEST_SMTP_PORT = port;
  expect(store.getScan(id).sent).toBeUndefined();
});

it('keeps other websites and bad input out', async () => {
  const url = await open(scan()), root = new URL(url).origin;
  expect((await fetch(`${root}/${'0'.repeat(48)}/state`)).status).toBe(404);
  expect((await fetch(`${root}/`)).status).toBe(404);
  expect((await post(url, 'make', who, { origin: 'https://evil.example' })).status).toBe(403);
  expect((await post(url, 'make', who, { 'content-type': 'text/plain' })).status).toBe(403);
  const { port, pathname } = new URL(url);
  const rebound = await new Promise<number>((r) => request({ host: '127.0.0.1', port, path: `${pathname}state`, headers: { host: `evil.example:${port}` } }, (x) => { x.resume(); r(x.statusCode!); }).end());
  expect(rebound).toBe(403);
  for (const signature of ['', 'data:image/svg+xml;base64,PHN2Zy8+', `data:image/png;base64,${Buffer.from('not a png at all, just some words').toString('base64')}`, 'data:image/png;base64,AAAA"><script>alert(1)</script>'])
    expect((await post(url, 'make', { ...who, signature })).status, signature).toBe(400);
  expect((await post(url, 'make', { ...who, name: '  ' })).error).toMatch(/Enter your name/);
  expect((await post(url, 'make', { ...who, signature: 'x'.repeat(2_000_000) }).catch(() => ({ status: 413 }))).status).toBe(413);
  // Opening the page again ends the old address.
  const id = scan(), first = await open(id); await open(id);
  expect((await fetch(`${first}state`)).status).toBe(404);
});

it('works in a real browser: sign, read, test, send, and save nothing unless asked', async () => {
  const id = scan(), url = await open(id), browser = await launchBrowser();
  try {
    const page = await browser.newPage(), errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error' && !/50\d|40\d/.test(m.text())) errors.push(m.text()); });
    await page.goto(url);
    expect(await page.locator('#remember').isChecked()).toBe(false);
    expect(await page.locator('#checked').isChecked()).toBe(false);
    await page.getByLabel('Name', { exact: true }).fill('Asha Rao'); await page.getByLabel('City and state').fill('Pune'); await page.getByLabel('Phone or email').fill('asha@example.in');
    await page.getByRole('button', { name: 'Create signed PDF' }).click();
    expect(await page.locator('#makeMsg').textContent()).toBe('Add your signature.');
    const b = (await page.locator('#pad').boundingBox())!;
    await page.mouse.move(b.x + 80, b.y + 90); await page.mouse.down(); await page.mouse.move(b.x + 160, b.y + 50, { steps: 6 }); await page.mouse.move(b.x + 260, b.y + 110, { steps: 6 }); await page.mouse.up();
    const loaded = page.locator('#pdf').evaluate((f) => new Promise((ok) => f.addEventListener('load', () => setTimeout(ok, 500), { once: true })));
    await page.getByRole('button', { name: 'Create signed PDF' }).click();
    await page.locator('#ready').waitFor({ timeout: 60_000 });
    await page.getByLabel('Gmail address').fill(ME); await page.getByLabel('App password').fill(GOOD);
    await page.getByRole('button', { name: 'Send complaint' }).click();
    expect(await page.locator('#sendMsg').textContent()).toMatch(/Tick the box/);
    expect(inbox).toEqual([]);
    await loaded; // as a person would, read the PDF before ticking the box
    await page.getByLabel(/I have read the PDF/).check();
    await page.getByRole('button', { name: 'Send complaint' }).click();
    await page.getByText('Gmail accepted your complaint').waitFor();
    expect(inbox.map((m) => m.to)).toEqual([['nch-ca@gov.in']]);
    // Changing a detail hides the old PDF and its Send button.
    await page.getByLabel('City and state').fill('Nashik');
    expect(await page.locator('#ready').isVisible()).toBe(false);
    expect(files(out).some((f) => f.endsWith('profile.json'))).toBe(false);
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
});
