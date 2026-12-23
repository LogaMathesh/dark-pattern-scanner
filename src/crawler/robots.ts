import { VERSION } from '../paths.js';
import type { UrlGuard } from './guard.js';

export const BOT_NAME = 'DarkPatternScanner';
interface Rule { allow: boolean; path: string }

export function parseRobots(txt: string, bot = BOT_NAME.toLowerCase()): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let cur: { agents: string[]; rules: Rule[] } | undefined, lastWasAgent = false;
  for (const line of txt.split(/\r?\n/)) {
    const m = /^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i.exec(line.replace(/#.*/, ''));
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === 'user-agent') {
      if (!lastWasAgent || !cur) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(m[2].toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && m[2]) cur.rules.push({ allow: key === 'allow', path: m[2] });
    }
  }
  const own = groups.filter((g) => g.agents.includes(bot));
  return (own.length ? own : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
}

/** Linear-time wildcard match, so a hostile robots.txt cannot hang the scan. */
function matches(rule: string, path: string): boolean {
  const anchored = rule.endsWith('$');
  const parts = (anchored ? rule.slice(0, -1) : rule).split('*');
  if (!path.startsWith(parts[0])) return false;
  let pos = parts[0].length;
  for (let i = 1; i < parts.length; i++) {
    if (anchored && i === parts.length - 1) return path.length - parts[i].length >= pos && path.endsWith(parts[i]);
    const at = path.indexOf(parts[i], pos);
    if (at < 0) return false;
    pos = at + parts[i].length;
  }
  return !anchored || pos === path.length;
}

export function allowedBy(rules: Rule[], path: string): boolean {
  let best: Rule | undefined;
  for (const r of rules) {
    if (!matches(r.path, path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return best?.allow ?? true;
}

export class Robots {
  private cache = new Map<string, Promise<Rule[]>>();
  constructor(private guard: UrlGuard) {}

  async allowed(url: string): Promise<boolean> {
    const u = new URL(url);
    let rules = this.cache.get(u.origin);
    if (!rules) this.cache.set(u.origin, (rules = this.load(u.origin)));
    return allowedBy(await rules, u.pathname + u.search);
  }

  private async load(origin: string): Promise<Rule[]> {
    let url = `${origin}/robots.txt`;
    try {
      for (let hop = 0; hop < 5; hop++) {
        if (!(await this.guard.isPublic(url))) break;
        const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'user-agent': `${BOT_NAME}/${VERSION}` } });
        if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location')!, url).href; continue; }
        if (r.status >= 400 && r.status < 500) return []; // no robots.txt published
        if (r.ok) return parseRobots((await r.text()).slice(0, 500_000));
        break;
      }
    } catch { /* treated as unavailable below */ }
    return [{ allow: false, path: '/' }]; // unreachable: stay out, per RFC 9309
  }
}
