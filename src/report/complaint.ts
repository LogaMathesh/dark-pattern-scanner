import { spawn, type SpawnOptions } from 'node:child_process';
import { dirname } from 'node:path';
import type { FinalFinding } from '../review.js';
import { patternById } from '../rules/index.js';
import type { Scan } from '../store.js';
import { when } from './html.js';

// From https://consumerhelpline.gov.in/public/contact, read on 20 December 2026.
export const CHANNELS = {
  whatsapp: { number: '+91 8800001915' },
  portal: { signup: 'https://consumerhelpline.gov.in/user/signup.php', login: 'https://consumerhelpline.gov.in/user/' },
  phone: { numbers: ['1915', '1800 11 4000'], hours: '8 AM to 8 PM, except national holidays' },
};

/** Printed on the letter. The signature is a PNG in base64, checked by the signing page. */
export interface Complainant { name?: string; place?: string; contact?: string; signature?: string }

const one = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

export function complaintText(scan: Scan, findings: FinalFinding[], who: Complainant): { full: string; short: string } {
  const bad = findings.filter((f) => f.status === 'suspected');
  if (!bad.length) throw new Error('No pattern is suspected in this scan, so there is nothing to complain about.');
  const name = (f: FinalFinding) => patternById(f.pattern)!.name;
  const open = `I wish to report suspected dark patterns on ${new URL(scan.url).origin}, seen on ${when(scan.createdAt)}.`;
  const close = 'I request that this be examined under the Guidelines for Prevention and Regulation of Dark Patterns, 2023.';
  const items = bad.map((f, i) => {
    const e = f.evidence[0], s = scan.journey?.steps.find((x) => x.id === e?.stepId);
    return `${i + 1}. ${name(f)}: ${f.reason}${e ? `\n   Shown on the page: "${one(e.quote, 160)}"\n   Address: ${s?.url ?? scan.url}` : ''}`;
  });
  const full = `Subject: Suspected dark patterns on ${new URL(scan.url).hostname}\n\n${open}\n\n${items.join('\n\n')}\n\nThe visit was made with an automated tool, as a guest. No order was placed. The attached PDF shows each point in marked screenshots, with addresses and times.\n\n${close}\n\nName: ${who.name ?? ''}\nCity and state: ${who.place ?? ''}\nPhone or email: ${who.contact ?? ''}`;
  // WhatsApp links have a practical length limit, so several findings share the space.
  const room = Math.max(120, Math.floor(1100 / bad.length));
  const short = `${open}\n\n${bad.map((f, i) => `${i + 1}. ${name(f)}: ${one(f.reason, room)}`).join('\n')}\n\nThe attached PDF shows each point in marked screenshots. ${close}`;
  return { full, short };
}
export const whatsappLink = (text: string) => `https://wa.me/918800001915?text=${encodeURIComponent(text)}`;

const launch = (cmd: string, args: string[], o: SpawnOptions = {}) => new Promise<boolean>((done) => {
  const p = spawn(cmd, args, { detached: true, stdio: 'ignore', ...o });
  p.once('error', () => done(false)); p.once('spawn', () => done(true)); p.unref();
});

/** Opens the signing page in the user's own browser. */
export function openInBrowser(url: string): Promise<boolean> {
  const [cmd, args]: [string, string[]] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  return launch(cmd, args);
}
/** Shows a file selected in its folder, ready to attach. */
export function showInFolder(file: string) {
  if (process.platform === 'win32') return launch('explorer.exe', [`/select,"${file}"`], { windowsVerbatimArguments: true });
  return process.platform === 'darwin' ? launch('open', ['-R', file]) : launch('xdg-open', [dirname(file)]);
}
