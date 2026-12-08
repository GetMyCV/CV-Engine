/**
 * Proves that every link on a CV and on a cover letter survives into the
 * exported PDF as a clickable annotation.
 *
 * "Download PDF" prints the document with the browser, so a link only reaches
 * the file if the browser writes a /URI annotation for it. This drives the
 * app's own export flow in headless Chromium, then reads the produced PDF and
 * checks that every anchor in the printed document is in there as a link.
 *
 *   npm run build && PORT=3100 npm start         # in one shell
 *   node scripts/check-pdf-links.mjs             # in another
 *
 * Options: --base <url> (default http://localhost:3100), --keep (leave the
 * PDFs on disk for a look).
 */
import { readFileSync, writeFileSync, unlinkSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const BASE = arg('base', 'http://localhost:3100').replace(/\/$/, '');
const KEEP = process.argv.includes('--keep');

/** Playwright is not a dependency of this app; it is whatever the machine has. */
function loadChromium() {
  const require = createRequire(import.meta.url);
  for (const id of ['playwright', 'playwright-core', '/opt/node-tools/node_modules/playwright/index.js']) {
    try {
      return require(id).chromium;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

/** The administrator's address, taken from the app so the two cannot drift. */
const adminEmail = () => {
  const src = readFileSync(new URL('../lib/admin.ts', import.meta.url), 'utf8');
  return src.match(/\|\|\s*'([^']+)'/)?.[1] ?? 'admin@example.com';
};

/** Every /URI value in the file, including the ones inside object streams. */
function pdfLinks(bytes) {
  const found = new Set();
  const scan = (buf) => {
    for (const m of buf.toString('latin1').matchAll(/\/URI\s*\(((?:\\.|[^\\)])*)\)/g)) {
      found.add(m[1].replace(/\\([()\\])/g, '$1'));
    }
  };
  scan(bytes);
  for (const m of bytes.toString('latin1').matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length;
    const end = bytes.indexOf('endstream', start);
    if (end < 0) continue;
    try {
      scan(inflateSync(bytes.subarray(start, end)));
    } catch {
      /* not a deflate stream */
    }
  }
  return found;
}

/** How many pages carry at least one link annotation. */
function pagesWithLinks(bytes) {
  const text = bytes.toString('latin1');
  let pages = 0;
  for (const m of text.matchAll(/\d+\s+0\s+obj([\s\S]*?)endobj/g)) {
    if (/\/Type\s*\/Page[^s]/.test(m[1]) && /\/Annots/.test(m[1])) pages++;
  }
  return pages;
}

const chromium = loadChromium();
if (!chromium) {
  console.log('SKIP: no Playwright on this machine — install it to run this check.');
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), 'cv-pdf-'));
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));

// window.print() opens a dialog no script can answer, so it is stubbed and the
// printed document is rendered with the same print stylesheet by page.pdf().
await page.addInitScript(() => {
  window.print = () => {};
});

const sign = async () => {
  await page.goto(`${BASE}/login?mode=signup`);
  // The form is behind a Suspense boundary, so wait for it to hydrate.
  await page.waitForSelector('input[type=password]', { timeout: 30_000 });
  await page.waitForTimeout(500);
  await page.getByLabel('Full name', { exact: true }).fill('PDF link check');
  await page.getByLabel('Email', { exact: true }).fill(adminEmail());
  await page.getByLabel('Password', { exact: true }).fill('check-pdf-links');
  await page.getByRole('button', { name: /Create account/ }).click();
  await page.waitForURL(/dashboard/, { timeout: 30_000 });
};

/** Types an address into the summary, where it used to come out as dead text. */
const addLinkToProse = async () => {
  const section = page.getByRole('button', { name: /summary/i }).first();
  if (await section.count()) await section.click();
  await page.waitForTimeout(400);
  const summary = page.locator('textarea[placeholder*="years of experience"]').first();
  if (!(await summary.count())) return null;
  const typed = 'Case studies at ayesha-portfolio.netlify.app and code at github.com/Ayesha/cv.';
  await summary.fill(typed);
  await page.waitForTimeout(800);
  return typed;
};

const exportPdf = async (file) => {
  await page.getByRole('button', { name: /^\s*Export\s*$/ }).click();
  await page.getByRole('button', { name: /Download PDF/ }).click();
  // The export asks for the print destination first; the sheet is only
  // rendered once that step is past.
  await page.getByRole('button', { name: 'Open the print window' }).click({ force: true });
  await page.waitForFunction(() => document.querySelector('.print-only [data-cv-sheet] a') !== null, null, { timeout: 15_000 });
  await page.waitForTimeout(800);
  const anchors = await page.evaluate(() => Array.from(document.querySelectorAll('.print-only [data-cv-sheet] a')).map((a) => a.href));
  const path = join(dir, file);
  await page.pdf({ path, width: '794px', height: '1123px', printBackground: true });
  return { anchors: [...new Set(anchors)], bytes: readFileSync(path), path };
};

/** The browser writes a bare host with a trailing slash, so both count. */
const inSet = (set, href) => set.has(href) || set.has(href.replace(/\/$/, '')) || set.has(`${href}/`);

const check = (label, anchors, bytes) => {
  const inPdf = pdfLinks(bytes);
  const missing = anchors.filter((href) => !inSet(inPdf, href));
  console.log(`${label}: ${anchors.length} links on the document, ${inPdf.size} in the PDF, on ${pagesWithLinks(bytes)} page(s)`);
  for (const href of anchors) console.log(`   ${missing.includes(href) ? '✗' : '✓'} ${href}`);
  if (!anchors.length) problems.push(`${label}: the document had no links at all`);
  if (missing.length) problems.push(`${label}: ${missing.length} link(s) did not reach the PDF: ${missing.join(', ')}`);
};

try {
  await sign();

  // A CV in a real design, started from the sample content.
  await page.goto(`${BASE}/templates`);
  await page.locator('[data-cv-sheet]').first().click({ force: true });
  await page.getByRole('button', { name: 'Use this design' }).click();
  await page.waitForURL(/\/edit\/cv/, { timeout: 30_000 });
  await page.waitForTimeout(1500);
  const typed = await addLinkToProse();
  const cv = await exportPdf('cv.pdf');
  check('CV', cv.anchors, cv.bytes);
  if (typed) {
    const inPdf = pdfLinks(cv.bytes);
    for (const href of ['https://ayesha-portfolio.netlify.app', 'https://github.com/Ayesha/cv']) {
      if (!inSet(inPdf, href)) problems.push(`CV: an address typed into the summary is not clickable in the PDF (${href})`);
      else console.log(`   ✓ typed into the summary: ${href}`);
    }
  }

  // The matching cover letter.
  const projectHref = await page.locator('a[href*="/project?id="]').first().getAttribute('href');
  await page.goto(`${BASE}${projectHref}`);
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: '+ Cover letter' }).click();
  await page.waitForTimeout(800);
  // Modal buttons sit behind a backdrop-filter layer, which Playwright reads as
  // obscured even though a real click lands, so the click is forced.
  await page.getByRole('button', { name: 'Create', exact: true }).click({ force: true });
  await page.waitForURL(/\/edit\/letter/, { timeout: 30_000 });
  await page.waitForTimeout(2000);
  const letter = await exportPdf('letter.pdf');
  check('Cover letter', letter.anchors, letter.bytes);

  if (!KEEP) for (const f of ['cv.pdf', 'letter.pdf']) try { unlinkSync(join(dir, f)); } catch {}
  else console.log(`PDFs kept in ${dir}`);
} catch (err) {
  problems.push(`the run failed: ${err.message}`);
  try { writeFileSync(join(dir, 'failure.png'), await page.screenshot()); console.log(`screenshot: ${join(dir, 'failure.png')}`); } catch {}
} finally {
  await browser.close();
}

if (problems.length) {
  console.error(`\nFAILED\n${problems.map((p) => ` - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('\nOK: every link on the document is clickable in the exported PDF.');
