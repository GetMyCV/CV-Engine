import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
  assert.match(sheet, /w-\[794px\]/, '794px is A4 at 96dpi, which is what the print window lays out');
});

test('nothing inside the sheet changes with the size of the screen', () => {
  // Tailwind's breakpoints follow the viewport, not the element. A `sm:` class
  // inside the sheet means a phone lays the page out one way and a laptop
  // another — so the PDF would depend on the device that made it.
  const offenders = [...sheet.matchAll(/\b(sm|md|lg|xl|2xl):[a-z0-9-]+/g)].map((m) => m[0]).filter((c) => !c.startsWith('print:'));
  assert.deepEqual(offenders, [], 'use a layout that works at page width instead');
});

test('long names and titles wrap inside their own box', () => {
  // A client called "Jathurshaa Singarajah" in a cell sized for "Ayesha" is
  // what ran the two columns of the details block together.
  for (const marker of ['min-w-0 flex-1 break-words font-medium', 'break-words py-1.5 pr-2']) {
    assert.ok(sheet.includes(marker), `missing wrap guard: ${marker}`);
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
