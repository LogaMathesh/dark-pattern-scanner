import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, join } from 'node:path';
import { asset, outputDir, setting } from '../paths.js';
import { CHANNELS, type Complainant, complaintText, openInBrowser, showInFolder, whatsappLink } from '../report/complaint.js';
import { unproven } from '../report/exhibits.js';
import { generatePdf } from '../report/pdf.js';
import { finalFindings } from '../review.js';
import { patternById } from '../rules/index.js';
import type { Store } from '../store.js';
import { HELPLINE_EMAIL, MailError, sendMail } from './mail.js';

/**
 * The page where the person signs and, if they wish, sends the complaint.
 * It is the only way to send: no MCP tool can do it, and tool results never contain this page's secret address.
 */
const LIFE_MS = 30 * 60_000, MAX_BODY = 1_500_000;
const testMode = () => process.env.DPS_TEST_MODE === '1';

/** The exact document that was shown. This copy is what gets sent, whatever happens to the file. */
interface Draft { id: string; pdf: Buffer; path: string; who: Required<Complainant>; shown: boolean }
interface Session { token: string; scanId: string; draft?: Draft; busy: boolean; timer: NodeJS.Timeout }
class Refused extends Error { constructor(readonly code: number, message: string, readonly extra: object = {}) { super(message); } }

const profileFile = () => join(outputDir(), '.work', 'profile.json');
const linkFile = () => join(outputDir(), 'Open to sign.html');
const readProfile = (): Partial<Complainant> => { try { return JSON.parse(readFileSync(profileFile(), 'utf8')); } catch { return {}; } };

const field = (v: unknown, label: string, max: number) => {
  const t = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';
  if (!t) throw new Refused(400, `Enter your ${label}.`);
  if (t.length > max) throw new Refused(400, `Your ${label} is too long.`);
  return t;
};
/** Accepts only a real PNG of sensible size. */
const picture = (v: unknown) => {
  const b64 = typeof v === 'string' ? /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(v)?.[1] : undefined;
  if (!b64) throw new Refused(400, 'Add your signature.');
  const b = Buffer.from(b64, 'base64');
  const png = b.length > 32 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && b.toString('latin1', 12, 16) === 'IHDR';
  if (!png || b.length > 600_000 || b.readUInt32BE(16) > 2400 || b.readUInt32BE(20) > 1200) throw new Refused(400, 'That signature picture cannot be used. Try a smaller one, or draw it.');
  return b64;
};

export class SigningPage {
  private server?: Server; private sessions = new Map<string, Session>();
  constructor(private store: Store) {}

  /** Opens the page in the person's browser. If that fails, returns a file they can open instead. */
  async open(scanId: string): Promise<{ opened: boolean; file?: string }> {
    for (const s of this.sessions.values()) if (s.scanId === scanId) this.end(s);
    const token = randomBytes(24).toString('hex');
    const s: Session = { token, scanId, busy: false, timer: setTimeout(() => {}, 0) };
    this.sessions.set(token, s); this.touch(s);
    const url = `http://127.0.0.1:${await this.listen()}/${token}/`;
    if (!testMode() && await openInBrowser(url)) return { opened: true };
    writeFileSync(linkFile(), `<!doctype html><meta charset="utf-8"><title>Sign the complaint</title><meta http-equiv="refresh" content="0;url=${url}"><a href="${url}">Open the signing page</a>`);
    return { opened: false, file: linkFile() };
  }

  private touch(s: Session) { clearTimeout(s.timer); s.timer = setTimeout(() => this.end(s), LIFE_MS); s.timer.unref(); }
  private end(s: Session) {
    clearTimeout(s.timer); this.sessions.delete(s.token);
    if (!this.sessions.size) { this.server?.close(); this.server?.closeIdleConnections(); this.server = undefined; if (existsSync(linkFile())) rmSync(linkFile(), { force: true }); }
  }
  private async listen(): Promise<number> {
    if (!this.server) {
      const server = createServer((q, r) => void this.handle(q, r));
      await new Promise<void>((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
      server.unref();
      this.server = server;
    }
    return (this.server.address() as AddressInfo).port;
  }

  private async handle(q: IncomingMessage, r: ServerResponse) {
    const reply = (code: number, type: string, body: string | Buffer, csp = "default-src 'none'") => {
      r.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin', 'content-security-policy': csp });
      r.end(body);
    };
    const json = (code: number, v: object) => reply(code, 'application/json', JSON.stringify(v));
    try {
      const host = `127.0.0.1:${q.socket.localPort}`;
      // A website cannot reach this page: the address is secret, and the host and origin must be exactly ours.
      if (q.headers.host !== host) throw new Refused(403, 'Wrong address.');
      const [, token = '', action = '', arg = ''] = new URL(q.url ?? '/', `http://${host}`).pathname.split('/');
      const s = [...this.sessions.values()].find((x) => x.token.length === token.length && timingSafeEqual(Buffer.from(x.token), Buffer.from(token)));
      if (!s) throw new Refused(404, 'This page has expired. Ask Claude to prepare the complaint again.');
      this.touch(s);
      if (q.method === 'GET' && !action) {
        const nonce = randomBytes(16).toString('base64');
        return reply(200, 'text/html; charset=utf-8', readFileSync(asset('sign.html'), 'utf8').replaceAll('__NONCE__', nonce),
          `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
      }
      if (q.method === 'GET' && action === 'state') return json(200, this.state(s));
      if (q.method === 'GET' && action === 'pdf') {
        if (!s.draft || s.draft.id !== arg) throw new Refused(404, 'That version was replaced by a newer one.');
        s.draft.shown = true;
        r.setHeader('content-disposition', `inline; filename="${basename(s.draft.path).replace(/[^\w .()-]/g, '_')}"`);
        return reply(200, 'application/pdf', s.draft.pdf, "default-src 'none'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'");
      }
      if (q.method !== 'POST') throw new Refused(405, 'Not allowed.');
      if (q.headers.origin !== `http://${host}` || !/^application\/json\b/.test(q.headers['content-type'] ?? '')) throw new Refused(403, 'Not allowed.');
      const body = await this.body(q);
      if (s.busy) throw new Refused(409, 'Still working on the last step. Wait a moment.');
      s.busy = true;
      try {
        if (action === 'make') return json(200, await this.make(s, body));
        if (action === 'send') return json(200, await this.send(s, body));
        if (action === 'show') { this.current(s, body); if (!testMode()) showInFolder(s.draft!.path); return json(200, { ok: true }); }
      } finally { s.busy = false; }
      throw new Refused(404, 'Not found.');
    } catch (e) {
      if (e instanceof Refused) return json(e.code, { error: e.message, ...e.extra });
      if (e instanceof MailError) return json(502, { error: e.message, unsure: e.unsure });
      return json(500, { error: e instanceof Error ? e.message : 'Something went wrong. Try again.' });
    }
  }

  private async body(q: IncomingMessage): Promise<Record<string, unknown>> {
    const parts: Buffer[] = []; let n = 0;
    for await (const c of q) { n += (c as Buffer).length; if (n > MAX_BODY) throw new Refused(413, 'That is too large.'); parts.push(c as Buffer); }
    try { const v = JSON.parse(Buffer.concat(parts).toString('utf8')); if (v && typeof v === 'object') return v; } catch { /* handled below */ }
    throw new Refused(400, 'That could not be read.');
  }

  private state(s: Session) {
    const scan = this.store.getScan(s.scanId), findings = finalFindings(scan), saved = readProfile();
    const unreviewed = findings.filter((f) => f.status === 'suspected' && f.source === 'fixed check').map((f) => patternById(f.pattern)!.name);
    return {
      site: new URL(scan.url).hostname, patterns: findings.filter((f) => f.status === 'suspected').map((f) => patternById(f.pattern)!.name),
      unreviewed, unproven: unproven(scan, findings).length, sentAt: scan.sent?.at(-1)?.at ?? null,
      who: { name: saved.name ?? setting('DPS_NAME'), place: saved.place ?? setting('DPS_PLACE'), contact: saved.contact ?? setting('DPS_CONTACT'), signature: saved.signature ?? '' },
      remembered: existsSync(profileFile()), gmail: setting('DPS_GMAIL'), hasPassword: !!setting('DPS_GMAIL') && !!setting('DPS_GMAIL_APP_PASSWORD'),
      helpline: HELPLINE_EMAIL, whatsapp: CHANNELS.whatsapp.number, portal: CHANNELS.portal, phone: CHANNELS.phone,
    };
  }

  private async make(s: Session, b: Record<string, unknown>) {
    const who = { name: field(b.name, 'name', 100), place: field(b.place, 'city and state', 120), contact: field(b.contact, 'phone or email', 120), signature: picture(b.signature) };
    s.draft = undefined;
    const { path } = await generatePdf(this.store, s.scanId, who);
    if (b.remember === true) writeFileSync(profileFile(), JSON.stringify(who), { mode: 0o600 });
    else rmSync(profileFile(), { force: true });
    s.draft = { id: randomBytes(8).toString('hex'), pdf: readFileSync(path), path, who, shown: false };
    const scan = this.store.getScan(s.scanId), t = complaintText(scan, finalFindings(scan), who);
    return { draft: s.draft.id, file: basename(path), text: t.full, whatsappLink: whatsappLink(t.short) };
  }

  private current(s: Session, b: Record<string, unknown>): Draft {
    if (!s.draft || s.draft.id !== b.draft) throw new Refused(409, 'The PDF has changed. Look at the new one first.');
    return s.draft;
  }

  private async send(s: Session, b: Record<string, unknown>) {
    const d = this.current(s, b), test = b.test === true, scan = this.store.getScan(s.scanId), findings = finalFindings(scan);
    if (!test) {
      if (!d.shown) throw new Refused(409, 'Look at the PDF first.');
      if (b.checked !== true) throw new Refused(400, 'Tick the box to confirm that you have checked the complaint.');
      if (findings.some((f) => f.status === 'suspected' && f.source === 'fixed check')) throw new Refused(409, 'Some findings have not been reviewed. Ask Claude to review them, then prepare the complaint again.');
      if (scan.sent?.length && b.again !== true) throw new Refused(409, 'This complaint was already sent. Tick the box to send it again.', { sentAt: scan.sent.at(-1)!.at });
    }
    const typed = typeof b.password === 'string' ? b.password : '', address = typeof b.gmail === 'string' ? b.gmail : '';
    const stored = !typed && address.trim().toLowerCase() === setting('DPS_GMAIL').toLowerCase();
    const { full } = complaintText(scan, findings, d.who), [subject, , ...rest] = full.split('\n');
    const r = await sendMail({ user: address, password: stored ? setting('DPS_GMAIL_APP_PASSWORD') : typed, name: d.who.name, subject: subject.replace(/^Subject: /, ''), text: rest.join('\n'), pdf: d.pdf, filename: basename(d.path), test });
    const at = Date.now();
    if (!test) this.store.saveSent(s.scanId, { channel: 'email', to: r.to, at, messageId: r.messageId, sha256: createHash('sha256').update(d.pdf).digest('hex') });
    return { sent: true, test, to: r.to, at };
  }
}
