import { join } from 'node:path';
import { launchBrowser } from '../crawler/session.js';
import { outputDir } from '../paths.js';
import { finalFindings } from '../review.js';
import type { Store } from '../store.js';
import type { Complainant } from './complaint.js';
import { buildExhibits } from './exhibits.js';
import { day, esc, reportHtml } from './html.js';

/** Creates the report, or the complaint (a signed letter followed by the report). */
export async function generatePdf(store: Store, scanId: string, letter?: Complainant): Promise<{ path: string; exhibits: number }> {
  const scan = store.getScan(scanId);
  if (scan.status !== 'complete' && scan.status !== 'blocked') throw new Error(`This scan is ${scan.status}. ${scan.progress}`);
  const findings = finalFindings(scan), host = new URL(scan.url).hostname.replace(/^www\./, '').replace(/[^a-z0-9.-]/gi, '_');
  const browser = await launchBrowser();
  try {
    const exhibits = await buildExhibits(browser, scan, findings);
    // Text from the website is escaped; scripts and network are off as a second barrier.
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    const page = await context.newPage();
    await page.setContent(reportHtml({ scan, findings, exhibits, letter }), { waitUntil: 'load' });
    const path = join(outputDir(), `${letter ? 'Complaint' : 'Report'} - ${host} - ${new Date(scan.createdAt + 19_800_000).toISOString().slice(0, 10)} - ${scan.id}.pdf`);
    const foot = 'font:7.5px sans-serif;width:100%;margin:0 16mm;color:#55606e;display:flex;justify-content:space-between';
    await page.pdf({
      path, format: 'A4', printBackground: true, tagged: true, outline: true, margin: { top: '17mm', bottom: '18mm', left: '16mm', right: '16mm' },
      displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: `<div style="${foot}"><span>Suspected dark patterns: ${esc(host)}, ${esc(day(scan.createdAt))}, reference ${scan.id}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
    });
    return { path, exhibits: exhibits.length };
  } catch (e) {
    if (/EBUSY|EPERM|EACCES/.test(String(e))) throw new Error('The PDF could not be saved. If it is open in another program, close it and try again.');
    throw e;
  } finally { await browser.close(); }
}
