import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { inspectPdf, reportAdvice } from '../lib/pdf-report';

/**
 * "Download PDF" prints with the browser, and the destination the user picks
 * decides what the file is. Printing through a system PDF driver — "Microsoft
 * Print to PDF" and the like — draws every letter as an outline and discards
 * every link: the CV looks right, an ATS reads a blank page and nothing is
 * clickable. These cover the check that tells the two apart.
 */

before(async () => {
  // In the browser webpack resolves the worker; in Node it has to be pointed at.
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = createRequire(import.meta.url).resolve('pdfjs-dist/build/pdf.worker.min.mjs');
});

/** Builds a one-page PDF with a correct cross-reference table. */
function makePdf({ text = true, link = '', producer = 'Skia/PDF m140' }: { text?: boolean; link?: string; producer?: string }) {
  const lines = text
    ? Array.from({ length: 24 }, (_, i) => `BT /F1 11 Tf 50 ${780 - i * 24} Td (Line ${i} of a curriculum vitae with plenty of real selectable text on it) Tj ET`).join('\n')
    : // No text at all: a filled rectangle, the shape a printer driver leaves behind.
      '0 0 0 rg 50 50 400 700 re f';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R${link ? ' /Annots [6 0 R]' : ''} >>`,
    `<< /Length ${lines.length} >>\nstream\n${lines}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    link ? `<< /Type /Annot /Subtype /Link /Rect [50 700 300 720] /Border [0 0 0] /A << /S /URI /URI (${link}) >> >>` : '<< >>',
    `<< /Producer (${producer}) >>`,
  ];

  let pdf = '%PDF-1.7\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const startxref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${startxref}\n%%EOF\n`;

  const bytes = Buffer.from(pdf, 'latin1');
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

test('a PDF saved by the browser reads as text with its links', async () => {
  const r = await inspectPdf(makePdf({ link: 'https://github.com/ayesha' }), 1);
  assert.equal(r.verdict, 'good');
  assert.ok(r.hasText, 'the text layer is there');
  assert.deepEqual(r.links, ['https://github.com/ayesha']);
  assert.equal(r.printedByDriver, false);
  assert.match(reportAdvice(r), /ready to send/);
});

test('a PDF printed through a system driver is called out by name', async () => {
  const r = await inspectPdf(makePdf({ text: false, producer: 'Microsoft: Print To PDF' }), 5);
  assert.equal(r.verdict, 'dead');
  assert.equal(r.hasText, false, 'no text could be extracted');
  assert.equal(r.links.length, 0);
  assert.equal(r.printedByDriver, true);
  const advice = reportAdvice(r);
  assert.match(advice, /Microsoft: Print To PDF/, 'the advice names the tool that made it');
  assert.match(advice, /applicant tracking system/, 'and says why it matters');
  assert.match(advice, /Save as PDF/, 'and what to do instead');
});

test('text but no links is reported against what the document holds', async () => {
  const withLinks = await inspectPdf(makePdf({}), 3);
  assert.equal(withLinks.verdict, 'no-links', 'three links were expected and none arrived');
  assert.match(reportAdvice(withLinks), /Save as PDF/);

  // A CV with no addresses on it is not failed for having no links.
  const none = await inspectPdf(makePdf({}), 0);
  assert.equal(none.verdict, 'good');
});

test('the print flow asks for the destination before opening the window', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../components/PrintPortal.tsx', import.meta.url), 'utf8');
  assert.match(src, /Save as PDF/, 'the destination is named');
  assert.match(src, /Microsoft Print to PDF/, 'and the wrong one is called out');
  assert.match(src, /inspectPdf/, 'and the saved file can be checked afterwards');
  // The sheet must not be printed before the destination step is past.
  assert.match(src, /step !== 'destination'\s*\n?\s*\? createPortal/, 'nothing prints from the first step');
});
