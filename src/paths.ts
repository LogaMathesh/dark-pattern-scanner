import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '1.1.0';
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const asset = (name: string) => join(ROOT, 'assets', name);

/** An app may pass an unset option through as "${user_config.x}"; treat that as empty. */
export const setting = (name: string): string => {
  const v = (process.env[name] ?? '').trim();
  return v.startsWith('${') ? '' : v;
};

/** Where reports and evidence live: the chosen folder, an existing "output" folder beside the code, or Documents. */
export const outputDir = () => {
  const local = join(ROOT, 'output');
  const d = setting('DPS_OUTPUT_DIR') || (existsSync(local) ? local : join(homedir(), 'Documents', 'Dark Pattern Reports'));
  mkdirSync(d, { recursive: true });
  return d;
};

/** Browser temp files go beside the reports, so scans work even when the system drive is full. */
export function useLocalTemp() {
  const tmp = join(outputDir(), '.work', 'tmp');
  mkdirSync(tmp, { recursive: true });
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = tmp;
}

/** The user's own copy of the site lists. The one inside the extension would be lost on update. */
export function listFile() {
  const own = join(outputDir(), 'site-lists.json');
  if (!existsSync(own)) copyFileSync(asset('site-lists.json'), own);
  return own;
}
