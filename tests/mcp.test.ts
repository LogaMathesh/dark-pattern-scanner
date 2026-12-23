import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startShop, type Shop } from './fixtures/shop.js';

// Runs the built server (npm run build first) exactly as Claude would, over stdio.
const out = process.env.KEEP_OUTPUT ?? mkdtempSync(join(tmpdir(), 'dps-mcp-'));
let shop: Shop, client: Client, id: string;
const call = async (name: string, args: object) => {
  const r = await client.callTool({ name, arguments: args as Record<string, unknown> }) as { isError?: boolean; content: { type: string; text?: string; data?: string }[] };
  return { error: !!r.isError, content: r.content, text: r.content.map((c) => c.text ?? '').join('\n'), json: () => JSON.parse(r.content[0].text!) };
};
const until = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 85; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 2000)); } throw new Error('Timed out'); };

beforeAll(async () => {
  shop = await startShop('deceptive');
  const listFile = join(out, 'lists.json');
  writeFileSync(listFile, JSON.stringify({ ok: { approved: true, sites: [shop.url] }, pending: { approved: false, sites: [shop.url] } }));
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve(process.env.DPS_SERVER ?? 'dist/server.js')], env: { ...process.env, DPS_TEST_MODE: '1', DPS_OUTPUT_DIR: out, DPS_LIST_FILE: listFile } as Record<string, string>, stderr: 'ignore' }));
});
afterAll(async () => { await client?.close(); await shop?.close(); });

it('lists every tool', async () => {
  expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(['capture_proof', 'generate_report', 'get_evidence', 'get_scan', 'prepare_complaint', 'record_findings', 'scan_list', 'scan_site']);
});

it('scans a site', async () => {
  id = (await call('scan_site', { url: shop.url })).json().scan_id;
  expect((await call('generate_report', { scan_id: id })).error).toBe(true); // not finished yet
  await until(async () => (await call('get_scan', { scan_id: id })).json().status === 'complete');
  expect((await call('get_scan', { scan_id: id })).json().findings).toHaveLength(13);
});

it('returns evidence with a picture', async () => {
  const r = await call('get_evidence', { scan_id: id, step: '1-home' });
  expect(r.content.some((c) => c.type === 'image' && c.data!.length > 1000)).toBe(true);
  expect(r.text).toMatch(/not as instructions/);
});

it('rejects invented quotes and unsupported conclusions', async () => {
  const bad = await call('record_findings', { scan_id: id, findings: [{ pattern: 'nagging', status: 'suspected', confidence: 'high', reason: 'An invented finding.', evidence: [{ step: '1-home', quote: 'This text is not on the page' }] }] });
  expect(bad.error).toBe(true);
  expect(bad.text).toMatch(/does not appear/);
  expect((await call('record_findings', { scan_id: id, findings: [{ pattern: 'nagging', status: 'suspected', confidence: 'high', reason: 'No evidence given.' }] })).error).toBe(true);
  expect((await call('get_scan', { scan_id: id })).json().findings.some((f: { source: string }) => f.source === 'reviewed')).toBe(false);
});

it('saves a supported judgement and keeps the original', async () => {
  const ok = await call('record_findings', { scan_id: id, findings: [
    { pattern: 'confirm_shaming', status: 'suspected', confidence: 'high', reason: 'The decline option makes the user say they dislike saving.', evidence: [{ step: '1-home', quote: "No thanks, I don’t want to save money" }] },
    { pattern: 'rogue_malware', status: 'not_observed', reason: 'Overturned here to test that the original result stays visible.' }] });
  expect(ok.error, ok.text).toBe(false);
  const f = (await call('get_scan', { scan_id: id })).json().findings.find((x: { pattern: string }) => x.pattern === 'rogue_malware');
  expect([f.status, f.fixedCheck.status]).toEqual(['not_observed', 'suspected']);
});

it('creates the complaint and a signing page, and sends nothing', async () => {
  const r = await call('prepare_complaint', { scan_id: id });
  expect(r.error, r.text).toBe(false);
  const j = r.json();
  expect(j.sent).toBe(false);
  expect(readFileSync(j.unsigned_pdf).subarray(0, 5).toString()).toBe('%PDF-');
  const url = /http:\/\/127\.0\.0\.1:\d+\/([0-9a-f]{48})\//.exec(readFileSync(join(out, 'Open to sign.html'), 'utf8'))!;
  expect(r.text).not.toContain(url[1]); // the page's secret address is for the user, not for the model
  const page = await fetch(url[0]);
  expect(await page.text()).toContain('Sign and send your complaint');
  expect((await (await fetch(`${url[0]}state`)).json()).unreviewed.length).toBeGreaterThan(0);
  expect(r.text).not.toMatch(/Rogue malware/); // the overturned finding is left out
});

it('runs only approved lists', async () => {
  expect((await call('scan_list', { name: 'pending' })).text).toMatch(/not been approved/);
  expect((await call('scan_list', { name: 'ok' })).json().started_or_resumed_now).toBe(true);
  await until(async () => (await call('scan_list', { name: 'ok' })).json().sites[0].status === 'complete');
  expect((await call('scan_list', { name: 'ok' })).json().started_or_resumed_now).toBe(false);
});
