import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { outputDir } from './paths.js';
import type { Finding, Journey, Proof } from './types.js';

export type ScanStatus = 'running' | 'complete' | 'blocked' | 'failed' | 'interrupted';
/** A judgement added by Claude (or a person) after reading the evidence. */
export interface Review extends Finding { reviewedAt: number }
export interface Scan {
  id: string; url: string; status: ScanStatus; progress: string; createdAt: number; updatedAt: number; batchId: string | null;
  journey: Journey | null; findings: Finding[]; reviews: Review[]; proofs: Proof[]; sent?: Sent[];
}
/** A complaint handed to the user's mail service, and the fingerprint of the PDF that went with it. */
export interface Sent { channel: 'email'; to: string; at: number; messageId: string; sha256: string }
export interface Batch { id: string; list: string; sites: string[]; updatedAt: number }

const STALE_MS = 180_000;

/** One JSON file per scan. Files are replaced whole, so a crash never leaves half a record. */
export class Store {
  private scans: string; private batches: string;
  constructor(dir = join(outputDir(), '.work')) {
    this.scans = join(dir, 'scans'); this.batches = join(dir, 'batches');
    mkdirSync(this.scans, { recursive: true }); mkdirSync(this.batches, { recursive: true });
  }
  private write(file: string, data: unknown) {
    const tmp = `${file}.${randomUUID().slice(0, 6)}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    // Antivirus or sync tools on Windows can hold a file for a moment.
    for (let i = 0; ; i++) try { renameSync(tmp, file); return; } catch (e) { if (i >= 20) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); }
  }
  private file(id: string) {
    if (!/^[0-9a-f]{8}$/.test(id)) throw new Error('That is not a valid scan ID.');
    return join(this.scans, `${id}.json`);
  }
  private raw(id: string): Scan {
    if (!existsSync(this.file(id))) throw new Error(`There is no scan with ID "${id}".`);
    return JSON.parse(readFileSync(this.file(id), 'utf8')) as Scan;
  }
  private change(id: string, fn: (s: Scan) => void) { const s = this.raw(id); fn(s); this.write(this.file(id), s); }

  createScan(url: string, batchId: string | null = null): string {
    const id = randomUUID().slice(0, 8), now = Date.now();
    this.write(this.file(id), { id, url, status: 'running', progress: 'Waiting for its turn', createdAt: now, updatedAt: now, batchId, journey: null, findings: [], reviews: [], proofs: [] } satisfies Scan);
    return id;
  }
  progress(id: string, text: string) { this.change(id, (s) => { s.progress = text; s.updatedAt = Date.now(); }); }
  finish(id: string, status: ScanStatus, text: string, journey: Journey | null, findings: Finding[]) {
    this.change(id, (s) => Object.assign(s, { status, progress: text, updatedAt: Date.now(), journey, findings }));
  }
  getScan(id: string): Scan {
    const s = this.raw(id);
    // The server may have been closed mid-scan; a live scan reports at least every minute.
    if (s.status === 'running' && Date.now() - s.updatedAt > STALE_MS) { s.status = 'interrupted'; s.progress = 'The server stopped during this scan. Start it again.'; }
    return s;
  }
  private all(): Scan[] {
    return readdirSync(this.scans).filter((f) => /^[0-9a-f]{8}\.json$/.test(f)).flatMap((f) => { try { return [this.getScan(f.slice(0, 8))]; } catch { return []; } })
      .sort((a, b) => b.createdAt - a.createdAt);
  }
  recent(n: number): Scan[] { return this.all().slice(0, n); }
  /** Scans of a batch, newest first. */
  batchScans(batchId: string): Scan[] { return this.all().filter((s) => s.batchId === batchId); }
  saveReviews(scanId: string, list: Review[]) {
    this.change(scanId, (s) => { s.reviews = [...s.reviews.filter((r) => !list.some((f) => f.pattern === r.pattern)), ...list]; });
  }
  saveSent(scanId: string, sent: Sent) { this.change(scanId, (s) => { s.sent = [...s.sent ?? [], sent]; }); }
  saveProofs(scanId: string, list: Proof[]) {
    this.change(scanId, (s) => { s.proofs = [...s.proofs.filter((p) => !list.some((n) => n.stepId === p.stepId && n.quote === p.quote && n.near === p.near)), ...list]; });
  }

  latestBatch(list: string): Batch | undefined {
    return readdirSync(this.batches).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(this.batches, f), 'utf8')) as Batch)
      .filter((b) => b.list === list).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  }
  createBatch(list: string, sites: string[]): Batch {
    const b = { id: randomUUID().slice(0, 8), list, sites, updatedAt: Date.now() };
    this.write(join(this.batches, `${b.id}.json`), b);
    return b;
  }
}
