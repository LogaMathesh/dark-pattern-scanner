import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) blocked.addSubnet(net, bits, 'ipv6');

export function isPrivateAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isPrivateAddress(mapped[1]);
  const v = isIP(ip);
  return v === 0 || blocked.check(ip, v === 6 ? 'ipv6' : 'ipv4') || /^::ffff:/i.test(ip);
}

/** Refuses anything that is not a public http(s) address. */
export class UrlGuard {
  private cache = new Map<string, Promise<boolean>>();
  constructor(private allowPrivate = false) {}

  async isPublic(raw: string): Promise<boolean> {
    let u: URL;
    try { u = new URL(raw); } catch { return false; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (this.allowPrivate) return true;
    const host = u.hostname.replace(/^\[|\]$/g, '');
    let hit = this.cache.get(host);
    if (!hit) {
      hit = isIP(host) ? Promise.resolve(!isPrivateAddress(host))
        : lookup(host, { all: true }).then((a) => a.length > 0 && a.every((x) => !isPrivateAddress(x.address)), () => false);
      this.cache.set(host, hit);
    }
    return hit;
  }
}

export function normaliseUrl(input: string): string {
  const s = input.trim();
  const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http and https addresses can be scanned.');
  if (u.username || u.password) throw new Error('Addresses containing a username or password are not accepted.');
  u.hash = '';
  return u.href;
}

const bare = (h: string) => h.replace(/^(www|m)\./, '');
export function sameSite(a: string, b: string): boolean {
  try {
    const x = bare(new URL(a).hostname), y = bare(new URL(b).hostname);
    return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
  } catch { return false; }
}
