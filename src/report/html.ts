import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { ADDON, FEE, rupees, TOTAL } from '../detectors/util.js';
import { isClock } from '../locate.js';
import { VERSION } from '../paths.js';
import type { FinalFinding } from '../review.js';
import { patternById, RULES } from '../rules/index.js';
import type { Scan } from '../store.js';
import type { StepName } from '../types.js';
import type { Complainant } from './complaint.js';
import type { Exhibit } from './exhibits.js';

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (o: Intl.DateTimeFormatOptions) => (t: number) => new Intl.DateTimeFormat('en-IN', { ...o, timeZone: 'Asia/Kolkata' }).format(t);
export const day = fmt({ dateStyle: 'long' });
export const when = (t: number) => `${day(t)}, ${fmt({ timeStyle: 'short' })(t)} IST`;
const exact = (t: number) => `${fmt({ dateStyle: 'medium', timeStyle: 'medium' })(t)} IST`;
const STATUS = { suspected: 'Suspected', not_observed: 'Not observed', not_tested: 'Not tested' } as const;
const PAGE: Record<StepName, string> = { home: 'Home page', listing: 'Product list', product: 'Product page', options: 'Delivery options', added: 'After "Add to cart"', cart: 'Cart', checkout: 'Checkout', membership: 'Membership page', home_again: 'Home page, second look', recheck: 'Same page as a new visitor' };
const list = (a: string[]) => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;

const CSS = `
:root{--ink:#17202b;--soft:#55606e;--line:#c9d0d8;--navy:#1b3a5c;--wash:#f3f6f9;--red:#b3121d}
*{box-sizing:border-box}body{font:10pt/1.5 "Segoe UI","Helvetica Neue",Arial,sans-serif;color:var(--ink);margin:0}
h1{font-size:23pt;line-height:1.15;font-weight:600;margin:0 0 5pt;color:var(--navy)}
h2{font-size:14.5pt;line-height:1.25;font-weight:600;color:var(--navy);margin:24pt 0 8pt;padding-bottom:4pt;border-bottom:1.5pt solid var(--navy);break-after:avoid}
h3{font-size:12.5pt;font-weight:600;margin:0 0 5pt;break-after:avoid}
h4{font-size:10pt;font-weight:600;margin:10pt 0 2pt;break-after:avoid}
p{margin:0 0 6pt;orphans:3;widows:3}.soft{color:var(--soft)}.small{font-size:8.5pt}.url{overflow-wrap:anywhere}.page{break-before:page}
table{border-collapse:collapse;width:100%}tr{break-inside:avoid}thead{display:table-header-group}
th,td{text-align:left;vertical-align:top;padding:5pt 8pt;border-bottom:.75pt solid var(--line)}th{font-weight:600;background:var(--wash)}
.facts th{width:34mm;background:none;padding-left:0}.facts td{padding-right:0}
.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.nw{white-space:nowrap}
.bad{color:var(--red);font-weight:600;white-space:nowrap}
.tally{display:flex;margin:12pt 0;border:.75pt solid var(--line)}.tally div{flex:1;padding:8pt 12pt}.tally div+div{border-left:.75pt solid var(--line)}
.tally b{display:block;font-size:21pt;line-height:1.1;font-weight:600}.tally .hit b{color:var(--red)}
.note{background:var(--wash);padding:9pt 12pt;margin:12pt 0;break-inside:avoid}.note p:last-child{margin:0}
.finding+.finding{break-before:page}
figure{margin:10pt 0 14pt;break-inside:avoid}figure>img{display:block;width:100%;border:.75pt solid #8d97a3}
.exh{display:flex;justify-content:space-between;gap:10pt;background:var(--navy);color:#fff;padding:4pt 9pt;font-weight:600}.exh span{font-weight:400}
figcaption{padding:6pt 0 0}.mark{display:flex;gap:7pt;margin:0 0 4pt}.mark i{flex:none;width:13pt;height:13pt;background:var(--red);color:#fff;font:700 8.5pt/13pt sans-serif;text-align:center;margin-top:1pt;border-radius:1.5pt}
.mark.off i{background:var(--soft)}.q{font-weight:600;overflow-wrap:anywhere}
.shots{display:grid;grid-template-columns:repeat(3,1fr);gap:11pt 9pt}.shots div{break-inside:avoid}.shots img{display:block;width:100%;aspect-ratio:1280/900;object-fit:cover;object-position:top;border:.75pt solid var(--line);margin-bottom:3pt}
.hash{font:7.5pt/1.4 Consolas,Menlo,monospace;overflow-wrap:anywhere}
.letter p{margin-bottom:9pt}.sign td{padding:7pt 0 3pt;border-bottom:.75pt solid var(--ink)}.sign th{background:none;border:0;width:38mm;padding:7pt 0 3pt}
.sign th{vertical-align:bottom}.sig{display:block;max-height:15mm;max-width:78mm}
`;

interface Input { scan: Scan; findings: FinalFinding[]; exhibits: Exhibit[]; letter?: Complainant }

export function reportHtml({ scan, findings, exhibits, letter }: Input): string {
  const j = scan.journey, steps = j?.steps ?? [], host = new URL(scan.url).hostname;
  const bad = findings.filter((f) => f.status === 'suspected');
  const count = (s: string) => findings.filter((f) => f.status === s).length;
  const of = (f: FinalFinding) => exhibits.filter((e) => e.pattern === f.pattern);
  const refs = (f: FinalFinding) => list(of(f).map((e) => String(e.n)));
  const name = (f: FinalFinding) => patternById(f.pattern)!.name;
  const unreviewed = findings.some((f) => f.source === 'fixed check' && f.status === 'suspected');
  const pageName = (id: string) => { const s = steps.find((x) => x.id === id); return s ? PAGE[s.name] : id; };
  const picture = (file?: string) => { if (!file || !existsSync(file)) return ''; return `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`; };

  const figure = (e: Exhibit) => {
    const marked = e.marks.every((m) => m.visible);
    const tall = e.height / e.width > 0.72 ? ` style="width:auto;max-width:100%;max-height:118mm;margin:0 auto"` : '';
    return `<figure><div class="exh">Exhibit ${e.n}<span>${esc(pageName(e.stepId))}, ${esc(when(e.capturedAt))}</span></div>
<img${tall} src="data:image/jpeg;base64,${e.image}" alt="Exhibit ${e.n}: screenshot of the ${esc(pageName(e.stepId).toLowerCase())}">
<figcaption>${e.marks.map((m) => `<div class="mark${m.visible ? '' : ' off'}"><i>${m.n}</i><div><span class="q">“${esc(m.quote)}”</span>${m.note ? ` ${esc(m.note)}` : ''}</div></div>`).join('')}
${e.marks.some((m) => m.visible && isClock(m.quote)) ? '<p class="small soft">The countdown kept running, so the picture may show a few seconds less than the quote.</p>' : ''}
${marked ? '' : '<p class="small">These words were in the page text but are not visible in this picture. Check them on the live page.</p>'}
<p class="small soft url">${e.opened ? `Shown after opening “${esc(e.opened)}” on the page. ` : ''}${esc(e.url)}<br>Original picture: ${esc(e.file)}</p></figcaption></figure>`;
  };

  const finding = (f: FinalFinding, i: number) => {
    const p = patternById(f.pattern)!;
    return `<section class="finding"><h3>${i + 1}. ${esc(p.name)} <span class="soft" style="font-weight:400">(item ${p.item} of the 13)</span></h3>
<h4>What was seen</h4><p>${esc(f.reason)}</p>
<h4>Why it may be a dark pattern</h4><p>${esc(p.definition)}${p.exception ? ` ${esc(p.exception)}` : ''} <span class="soft">(Paraphrased from the guidelines.)</span></p>
<h4>Confidence: ${esc(f.confidence)}</h4><p>${f.source === 'reviewed' ? 'The evidence was read and judged, not only matched by an automatic check.' : 'Flagged by an automatic check only. Not yet reviewed.'}</p>
<h4>How to check this yourself</h4><p>${esc(p.verify)}</p>
${of(f).map(figure).join('')}</section>`;
  };

  const row = (f: FinalFinding) => {
    const changed = f.fixedCheck && f.fixedCheck.status !== f.status ? ` <span class="soft">(The automatic check alone said: ${STATUS[f.fixedCheck.status].toLowerCase()}.)</span>` : '';
    return `<tr><td class="num">${patternById(f.pattern)!.item}</td><td>${esc(name(f))}</td><td class="${f.status === 'suspected' ? 'bad' : 'nw'}">${STATUS[f.status]}</td><td>${esc(f.reason)}${changed}</td></tr>`;
  };

  const title = `${letter ? 'Complaint' : 'Report'} on suspected dark patterns: ${host}`;
  const originals = [...steps.flatMap((s) => s.shot ? [{ s: s.shot, w: PAGE[s.name] }] : []), ...(scan.proofs ?? []).map((p) => ({ s: p.shot, w: `${pageName(p.stepId)}, second visit` }))];

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
${letter && bad.length ? letterHtml() : ''}
<section${letter && bad.length ? ' class="page"' : ''}>
<h1>Dark pattern report</h1><p style="font-size:13pt" class="url">${esc(host)}</p>
<table class="facts"><tr><th>Website</th><td class="url">${esc(scan.url)}</td></tr><tr><th>Visited</th><td>${esc(when(scan.createdAt))}</td></tr>
<tr><th>Pages recorded</th><td>${steps.length ? esc(list([...new Set(steps.map((s) => PAGE[s.name].toLowerCase()))])) : 'None'}</td></tr>
<tr><th>Measured against</th><td>${esc(RULES.guidelines)}. ${esc(RULES.authority)}</td></tr><tr><th>Reference</th><td>${esc(scan.id)}</td></tr></table>
<div class="tally"><div class="hit"><b>${count('suspected')}</b>suspected</div><div><b>${count('not_observed')}</b>not observed</div><div><b>${count('not_tested')}</b>not tested</div></div>
${j?.blocked ? `<p><strong>This website could not be checked.</strong> ${esc(j.blocked)} This says nothing about whether it uses dark patterns.</p>` : ''}
${bad.length ? `<table><thead><tr><th>Suspected pattern</th><th>What was seen</th><th>Confidence</th><th>Exhibits</th></tr></thead>${bad.map((f) => `<tr><td><strong>${esc(name(f))}</strong></td><td>${esc(f.reason)}</td><td>${esc(f.confidence)}</td><td class="nw">${refs(f) || 'None'}</td></tr>`).join('')}</table>` : j?.blocked ? '' : '<p>No dark pattern was suspected on the pages visited. This is not a certificate that the website has none.</p>'}
<div class="note"><p><strong>Read this first.</strong> This report records what one automated visit saw. It raises suspicions with evidence; it does not decide that any law was broken. Pages can differ by visitor, place and time. It was prepared by a member of the public and is not a government document.</p>${unreviewed ? '<p><strong>Some suspected patterns come from automatic checks alone and have not been reviewed.</strong></p>' : ''}</div>
</section>
${bad.length ? `<section class="page"><h2 style="margin-top:0">Findings and proof</h2><p class="soft">The pictures are cropped to the relevant part. Red boxes and numbers were added to point at the exact words; nothing else was changed. The unmarked originals are kept and listed at the end.</p>${bad.map(finding).join('')}</section>` : ''}
${priceTrail()}
${steps.length ? `<h2>The visit in pictures</h2><div class="shots">${steps.filter((s) => s.screenshot).map((s) => `<div><img src="${picture(s.screenshot)}" alt="${esc(PAGE[s.name])}"><strong>${esc(PAGE[s.name])}</strong><br><span class="small soft url">${esc(exact(s.capturedAt))}<br>${esc(short(s.url))}</span></div>`).join('')}</div>` : ''}
<h2>All 13 patterns</h2><table><thead><tr><th>No.</th><th>Pattern</th><th>Result</th><th>Why</th></tr></thead>${findings.map(row).join('')}</table>
<p class="small soft" style="margin-top:6pt"><strong>Not observed</strong> covers only the pages in this report. <strong>Not tested</strong> means it could not be checked; it is not a sign of guilt or innocence.</p>
<h2>How the visit was made</h2>
<p>A real browser opened the website as a guest, chose one product, added it to the cart and went no further than the start of checkout. It did not log in, give personal details, place an order or pay. It named itself as an automated visitor, followed the site's robots.txt and did not work around any block.${j?.pincode ? ` It entered the public pincode ${esc(j.pincode)} (New Delhi) to see delivery options, so charges may differ elsewhere.` : ''}</p>
${Object.entries(j?.skipped ?? {}).filter(([k]) => k !== 'recheck').map(([k, v]) => `<p><strong>${esc(PAGE[k as StepName])} not seen:</strong> ${esc(v)}</p>`).join('')}
<p class="soft">Dark Pattern Scanner ${VERSION}${j?.browser ? `, ${esc(j.browser)}` : ''}, desktop view, 1280 pixels wide. Report created ${esc(when(Date.now()))}.</p>
${originals.length ? `<h2>Original pictures</h2><p>Each unmarked picture has a SHA-256 fingerprint, taken when it was saved. If a file is changed later, its fingerprint no longer matches. The files can be supplied on request.</p>
<table><thead><tr><th>Picture</th><th>Taken</th><th>SHA-256 fingerprint</th></tr></thead>${originals.map(({ s, w }) => `<tr><td>${esc(w)}<br><span class="small soft">${esc(basename(s.file))}</span></td><td class="small">${esc(exact(s.capturedAt))}</td><td class="hash">${esc(s.sha256)}</td></tr>`).join('')}</table>` : ''}
</body></html>`;

  function short(u: string) { const x = new URL(u), p = x.pathname; return `${x.hostname.replace(/^www\./, '')}${p.length > 42 ? `${p.slice(0, 40)}…` : p}`; }

  /** How the price grew from the product page to the last total seen. */
  function priceTrail(): string {
    const product = steps.find((s) => s.name === 'product'), cart = steps.find((s) => s.name === 'cart'), out = steps.find((s) => s.name === 'checkout');
    if (!product?.price || !cart) return '';
    const seen = new Set<string>();
    const rows = [cart, ...(out ? [out] : [])].flatMap((s) => s.amounts.filter((a) => (FEE.test(a.label) || ADDON.test(a.label) || TOTAL.test(a.label)) && !a.offersAdd && a.amount > 0 && !/\b(above|over|save|saving|discount|add|upto|up to)\b/i.test(a.label))
      .filter((a) => { const k = `${s.name}${a.label}${a.amount}`; return !seen.has(k) && !!seen.add(k); }).map((a) => ({ s, a })));
    if (!rows.length) return '';
    return `<h2>How the price changed</h2><table><thead><tr><th>Where</th><th>Item, as written on the page</th><th class="num">Amount</th></tr></thead>
<tr><td>Product page</td><td>${esc(product.productTitle || 'Product price')}</td><td class="num">${rupees(product.price)}</td></tr>
${rows.map(({ s, a }) => { const t = TOTAL.test(a.label); return `<tr><td>${PAGE[s.name]}</td><td>${t ? '<strong>' : ''}${esc(a.label.replace(/[\s:–-]+$/, ''))}${t ? '</strong>' : ''}</td><td class="num">${t ? '<strong>' : ''}${rupees(a.amount)}${t ? '</strong>' : ''}</td></tr>`; }).join('')}</table>`;
  }

  function letterHtml(): string {
    const c = letter!;
    const line = (label: string, v?: string) => `<tr><th>${label}</th><td>${v ? esc(v) : '&nbsp;'}</td></tr>`;
    return `<section class="letter"><p>${esc(day(Date.now()))}</p>
<p>To<br><strong>National Consumer Helpline</strong><br>Department of Consumer Affairs, Government of India</p><p>For the attention of the Central Consumer Protection Authority</p>
<p style="margin:16pt 0"><strong>Subject: Suspected dark patterns on ${esc(host)}</strong></p>
<p>Sir or Madam,</p>
<p>I wish to report ${bad.length === 1 ? 'a suspected dark pattern' : `${bad.length} suspected dark patterns`} on <span class="url">${esc(new URL(scan.url).origin)}</span>, seen on ${esc(when(scan.createdAt))}.</p>
${bad.length > 6 ? `<p>They are: ${esc(list(bad.map(name)))}. The table on the next page says what was seen in each case.</p>`
  : `<table style="margin:4pt 0 12pt"><thead><tr><th>Pattern</th><th>What was seen</th><th>Exhibits</th></tr></thead>${bad.map((f) => `<tr><td><strong>${esc(name(f))}</strong></td><td>${esc(f.reason)}</td><td class="nw">${refs(f) || 'None'}</td></tr>`).join('')}</table>`}
<p>The enclosed report shows each point in marked screenshots, with the page address and time. The visit was made with an automated tool, as a guest. No order was placed and no money was paid.</p>
<p>I request that this be examined under the Guidelines for Prevention and Regulation of Dark Patterns, 2023, issued under Section 18 of the Consumer Protection Act, 2019. These are my observations, and I leave the conclusion to the authority.</p>
<div style="break-inside:avoid"><p>Yours faithfully,</p>
<table class="sign" style="width:120mm"><tr><th>Signature</th><td>${c.signature ? `<img class="sig" src="data:image/png;base64,${esc(c.signature)}" alt="Signature">` : '&nbsp;'}</td></tr>${line('Name', c.name)}${line('City and state', c.place)}${line('Phone or email', c.contact)}</table>
<p class="small soft" style="margin-top:14pt">Enclosed: dark pattern report, reference ${esc(scan.id)}, with ${exhibits.length} exhibit${exhibits.length === 1 ? '' : 's'}.</p></div></section>`;
  }
}
