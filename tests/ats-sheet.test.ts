import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAPERS } from '../lib/ats/report';

/**
 * The report sheet is laid out once, at the width of a printed page, and
 * scaled to fit whatever screen it is shown on. Two rules keep it that way,
 * and breaking either produced the bug this file exists for: on a phone the
 * report reflowed into something narrower than the PDF, and the columns of
 * the details block printed on top of each other.
 */
const sheet = readFileSync(new URL('../components/ats/AtsReportSheet.tsx', import.meta.url), 'utf8');
const fit = readFileSync(new URL('../components/ats/FitWidth.tsx', import.meta.url), 'utf8');

test('the sheet is a printed page wide, not a fraction of the screen', () => {
  // It used to be `w-full max-w-[794px]`, which laid the page out at phone
  // width on a phone. It is now the exact width of the chosen paper, which
  // the next test pins to the paper table.
  assert.match(sheet, /style=\{\{ width, /, 'the width is a number from the paper, not a class');
  assert.doesNotMatch(sheet, /w-full max-w-\[794px\]/, 'that is the reflowing version');
  const a4 = PAPERS.find((p) => p.id === 'A4')!;
  assert.equal(a4.width, 794, '794px is A4 at 96dpi, which is what the print window lays out');
});

test('nothing inside the sheet changes with the size of the screen', () => {
  // Tailwind's breakpoints follow the viewport, not the element. A `sm:` class
  // inside the sheet means a phone lays the page out one way and a laptop
  // another — so the PDF would depend on the device that made it.
  const offenders = [...sheet.matchAll(/\b(sm|md|lg|xl|2xl):[a-z0-9-]+/g)].map((m) => m[0]).filter((c) => !c.startsWith('print:'));
  assert.deepEqual(offenders, [], 'use a layout that works at page width instead');
});

test('a long name has somewhere to go instead of the next column', () => {
  // A client called "Jathurshaa Singarajah" in a cell sized for "Ayesha" is
  // what ran the two columns of the details block together. The header details
  // are now a wrapping row, not a grid of fixed-width label columns.
  assert.match(sheet, /flex flex-wrap gap-x-5/, 'the header details wrap');
  assert.doesNotMatch(sheet, /w-24 shrink-0/, 'a fixed label column beside free text is what collided');
  assert.ok(sheet.includes('min-w-0'), 'and flex children can shrink rather than overflow');
});

test('chart labels are cut to fit rather than drawn past the plot', () => {
  // SVG text does not wrap and does not clip: a long category or CV title
  // would simply be painted over whatever sits beside it.
  const charts = readFileSync(new URL('../components/ats/ReportCharts.tsx', import.meta.url), 'utf8');
  assert.match(charts, /c\.category\.length > \d+ \?/, 'category labels are truncated');
  assert.match(charts, /r\.label\.length > \d+ \?/, 'CV titles in the comparison are truncated');
  // A segment label only goes inside the segment when it fits.
  assert.match(charts, /const fits = /, 'and an in-bar label is only drawn when it fits');
});

test('the charts keep their colour when printed', () => {
  // Chromium drops background fills in print unless told otherwise, which
  // would leave every bar and the gauge blank on the PDF.
  assert.match(sheet, /printColorAdjust: 'exact'/);
  assert.match(sheet, /WebkitPrintColorAdjust: 'exact'/);
});

test('status colour is never the only thing carrying the meaning', () => {
  const charts = readFileSync(new URL('../components/ats/ReportCharts.tsx', import.meta.url), 'utf8');
  // Each tile takes a label, and the bands are named as well as coloured, so a
  // black-and-white print and a red/green reader get the same report.
  assert.match(charts, /label: string/, 'tiles carry a word');
  for (const word of ['Excellent', 'Good', 'Needs work', 'Poor']) {
    assert.ok(charts.includes(`word: '${word}'`), `the ${word} band is named, not just coloured`);
  }
});

test('the preview is scaled rather than reflowed', () => {
  assert.match(fit, /transform: `scale\(/, 'the page is scaled');
  assert.match(fit, /transformOrigin: 'top left'/);
  assert.match(fit, /ResizeObserver/, 'and follows the space it is given');
  // A scaled element keeps its original height in the layout unless the
  // wrapper claims the scaled height back, which would leave a gap below.
  assert.match(fit, /scrollHeight \* next/, 'the wrapper takes the scaled height');
  assert.match(fit, /Math\.min\(1,/, 'and never blows the page up past full size');
});

test('A5 is half an A4 sheet, at the same resolution', () => {
  // 148×210mm at 96dpi. Getting this wrong means the print window asks for A5
  // paper and lays the content out for something else.
  const a4 = PAPERS.find((p) => p.id === 'A4')!;
  const a5 = PAPERS.find((p) => p.id === 'A5')!;
  assert.deepEqual([a5.width, a5.height], [559, 794]);
  assert.equal(a5.height, a4.width, 'A5 portrait is A4 turned and halved');
  assert.ok(Math.abs(a4.width / a4.height - a5.width / a5.height) < 0.01, 'same proportions');
});

test('the sheet takes its width from the paper rather than a hard-coded page', () => {
  assert.match(sheet, /paperById\(paper\)/, 'the sheet asks the paper how wide it is');
  assert.doesNotMatch(sheet, /w-\[794px\]/, 'a fixed A4 width would ignore the A5 choice');
});

test('A5 drops the commentary rather than trimming the findings', () => {
  // One sheet per CV comes from leaving out the bands that explain and
  // reassure. Cutting the list of what to fix would make a worse CV look
  // like a better one.
  assert.match(sheet, /const full = paper === 'A4'/);
  assert.match(sheet, /full && bundle\.audience === 'client' && <WhatWasChecked/);
  assert.match(sheet, /full && bundle\.audience === 'client' && <Strengths/);
  const priorities = sheet.slice(sheet.indexOf('function Priorities'), sheet.indexOf('function MissingWords'));
  assert.doesNotMatch(priorities, /\.slice\(0,|A5_MAX|\.length > \d+ \? cv\.priorities/, 'every finding is still listed');
});

test('a finding is never cut in half by a page break', () => {
  // Overflowing onto a second sheet is allowed; splitting a finding across the
  // join is not.
  const priorities = sheet.slice(sheet.indexOf('function Priorities'), sheet.indexOf('function MissingWords'));
  assert.match(priorities, /break-inside-avoid/, 'each finding holds together');
  for (const band of ['Where the score comes from', 'Keywords from the advert']) {
    const at = sheet.indexOf(band);
    assert.ok(at > 0, `${band} exists`);
    assert.match(sheet.slice(Math.max(0, at - 320), at), /break-inside-avoid/, `${band} holds together`);
  }
});
