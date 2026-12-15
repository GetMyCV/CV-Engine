import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RULES, listBreak, rulesFrom } from '../lib/paginate';
import { defaultBreaks, emptyCv, normalizeCv } from '../lib/cv-model';
import type { CvData } from '../lib/types';

const sheet = (breaks?: string) => ({ dataset: breaks === undefined ? {} : { breaks } }) as unknown as Parameters<typeof rulesFrom>[0];

test('a sheet with no rules on it prints the way it always did', () => {
  assert.deepEqual(rulesFrom(sheet()), DEFAULT_RULES, 'a letter has no settings and must not change');
  assert.equal(DEFAULT_RULES.keepEntries, true, 'entries stay whole by default');
  assert.equal(DEFAULT_RULES.keepSections, false, 'whole sections are opt-in, because they can cost a page');
});

test('what the renderer writes is what the paginator reads', () => {
  const cv = emptyCv();
  cv.design.breaks = { keepEntries: false, keepSections: true, minLines: 3, keepTogether: ['education'], newPage: ['references'] };
  assert.deepEqual(rulesFrom(sheet(JSON.stringify(cv.design.breaks))), cv.design.breaks);
});

test('nonsense on the sheet falls back rather than breaking the page', () => {
  assert.deepEqual(rulesFrom(sheet('not json')), DEFAULT_RULES);
  assert.deepEqual(rulesFrom(sheet('{}')), DEFAULT_RULES, 'an empty object is the defaults');
  const odd = rulesFrom(sheet(JSON.stringify({ minLines: 99, keepTogether: 'education', newPage: [1, 'skills'] })));
  assert.equal(odd.minLines, 4, 'an absurd minimum is clamped to something a page can hold');
  assert.deepEqual(odd.keepTogether, [], 'a string where a list belongs is ignored');
  assert.deepEqual(odd.newPage, ['skills'], 'and only the real keys survive');
  assert.equal(rulesFrom(sheet(JSON.stringify({ minLines: 0 }))).minLines, 1, 'zero would strand everything');
});

test('a break that would leave too little behind moves the whole list', () => {
  // Five bullets; the break falls at the second, leaving one behind.
  assert.deepEqual(listBreak(1, 5, 2), { move: 'whole-list' });
  assert.deepEqual(listBreak(2, 5, 3), { move: 'whole-list' });
});

test('a break that would carry too little over starts earlier', () => {
  // Five bullets, the last one crosses: take the one before it as well.
  assert.deepEqual(listBreak(4, 5, 2), { move: 'from', index: 3 });
  assert.deepEqual(listBreak(4, 5, 3), { move: 'from', index: 2 });
});

test('a break with room on both sides is left where it falls', () => {
  assert.deepEqual(listBreak(3, 8, 2), { move: 'from', index: 3 });
  assert.deepEqual(listBreak(2, 8, 2), { move: 'from', index: 2 });
});

test('the first item never moves on its own, and "any number" means any', () => {
  assert.deepEqual(listBreak(0, 5, 3), { move: 'from', index: 0 }, 'the whole list is already moving');
  assert.deepEqual(listBreak(1, 5, 1), { move: 'from', index: 1 }, 'turned off, a break falls where it falls');
});

test('a two-item list cannot satisfy a minimum of two, and says so without looping', () => {
  const plan = listBreak(1, 2, 2);
  assert.deepEqual(plan, { move: 'whole-list' }, 'so the pair travels together');
});

test('a CV saved before page breaks existed gets the defaults, not undefined', () => {
  const { breaks: _gone, ...designWithout } = emptyCv().design;
  const old = { ...emptyCv(), design: designWithout } as unknown as Partial<CvData>;
  const fixed = normalizeCv(old);
  assert.deepEqual(fixed.design.breaks, defaultBreaks());
});

test('a half-written setting is filled in rather than trusted', () => {
  const half = { design: { breaks: { keepSections: true } } } as unknown as Partial<CvData>;
  const fixed = normalizeCv(half);
  assert.equal(fixed.design.breaks.keepSections, true, 'what was saved is kept');
  assert.equal(fixed.design.breaks.keepEntries, true, 'and the rest comes from the defaults');
  assert.deepEqual(fixed.design.breaks.newPage, []);
});
