import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normaliseUrl, sameSite } from './crawler/guard.js';
import { runJourney } from './crawler/journey.js';
import { detectAll } from './detectors/index.js';
import { listFile, outputDir } from './paths.js';
import type { Batch, Store } from './store.js';

export interface ScannerOptions { allowPrivate?: boolean; delayMs?: number; listFile?: string }
interface SiteList { [name: string]: { approved: boolean; note?: string; sites: string[] } }

export class Scanner {
  private queue: Promise<void> = Promise.resolve();
  private activeBatches = new Set<string>();
  private latest = new Map<string, string>();
  constructor(readonly store: Store, private opt: ScannerOptions = {}) {}

  /** Queues a scan and returns at once. Scans run one at a time. */
  start(url: string, productUrl?: string, batchId: string | null = null): { id: string; done: Promise<void> } {
    const target = normaliseUrl(url);
    const product = productUrl ? normaliseUrl(productUrl) : undefined;
    if (product && !sameSite(product, target)) throw new Error('The product address must be on the same website.');
    const id = this.store.createScan(target, batchId);
    const beat = setInterval(() => this.store.progress(id, this.latest.get(id) ?? 'Waiting for its turn'), 45_000);
    const done = this.queue.then(() => this.run(id, target, product)).finally(() => { clearInterval(beat); this.latest.delete(id); });
    this.queue = done.catch(() => {});
    return { id, done };
  }

  private async run(id: string, url: string, productUrl?: string) {
    const say = (m: string) => { this.latest.set(id, m); this.store.progress(id, m); };
    const evidenceDir = join(outputDir(), 'evidence', `${new URL(url).hostname.replace(/[^a-z0-9.-]/gi, '_')}-${id}`);
    try {
      mkdirSync(evidenceDir, { recursive: true });
      const journey = await runJourney(url, { evidenceDir, productUrl, allowPrivate: this.opt.allowPrivate, delayMs: this.opt.delayMs, onProgress: say });
      const findings = detectAll(journey);
      for (const s of journey.steps) s.links = []; // only needed while navigating
      this.store.finish(id, journey.blocked ? 'blocked' : 'complete', journey.blocked ?? 'Finished', journey, findings);
    } catch (e) {
      this.store.finish(id, 'failed', e instanceof Error ? e.message.split('\n')[0] : String(e), null, []);
    }
  }

  lists(): SiteList { return JSON.parse(readFileSync(this.opt.listFile ?? listFile(), 'utf8')); }

  /** Scans a few named sites one after another. */
  scanSites(sites: string[]): { batch: Batch; startedNow: boolean } {
    const urls = [...new Set(sites.map(normaliseUrl))];
    return this.runBatch(this.store.createBatch('custom', urls));
  }

  /** Starts a list, or resumes it if an earlier run did not finish. */
  scanList(name: string, restart = false): { batch: Batch; startedNow: boolean } {
    if (name === 'custom') {
      const last = this.store.latestBatch(name);
      if (!last) throw new Error('No sites have been given yet. Pass them in "sites", or name a saved list.');
      if (this.activeBatches.has(last.id)) return { batch: last, startedNow: false };
      return this.runBatch(restart ? this.store.createBatch(name, last.sites) : last);
    }
    const lists = this.lists(), list = Object.hasOwn(lists, name) ? lists[name] : undefined;
    if (!list) throw new Error(`There is no list called "${name}". Available: ${Object.keys(lists).join(', ')}.`);
    if (!list.approved) throw new Error(`The list "${name}" has not been approved. Review its sites in site-lists.json (in the reports folder) and set "approved" to true.`);
    const sites = [...new Set(list.sites.map(normaliseUrl))];
    let batch = this.store.latestBatch(name);
    if (batch && this.activeBatches.has(batch.id)) return { batch, startedNow: false };
    if (!batch || restart) batch = this.store.createBatch(name, sites);
    return this.runBatch(batch);
  }
  private runBatch(b: Batch): { batch: Batch; startedNow: boolean } {
    const batch = b, settled = this.settled(b), todo = b.sites.filter((s) => !settled.has(s));
    if (!todo.length) return { batch, startedNow: false };
    this.activeBatches.add(b.id);
    void (async () => {
      // One after another, so a single scan you ask for can slip in between.
      for (const site of todo) try { await this.start(site, undefined, b.id).done; } catch { /* recorded on the scan */ }
      this.activeBatches.delete(b.id);
    })();
    return { batch, startedNow: true };
  }
  private settled(b: Batch) {
    return new Set(this.store.batchScans(b.id).filter((s) => s.status !== 'interrupted' && s.status !== 'failed').map((s) => s.url));
  }
}
