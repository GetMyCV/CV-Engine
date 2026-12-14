import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applied,
  applyDesign,
  changeFor,
  changes,
  designExists,
  designIdOf,
  hasOverride,
  isStyled,
  suggestedDesign,
  type Change,
} from '../lib/apply-design';
import { newDocument, newProject } from '../lib/projects';
import { emptyCv } from '../lib/cv-model';
import { newLetter } from '../lib/letters/model';
import { DESIGNS } from '../lib/designs';
import { templatesFor } from '../lib/letters/templates';
import type { CvData, DocKind, DocumentRecord, LetterData } from '../lib/types';
import type { Repo } from '../lib/store';

const project = () => newProject('owner-1', { id: 'p1', name: 'CV — Ayesha Fernando' });

function cvDoc(title: string, designId: string, extra: Partial<CvData['design']> = {}): DocumentRecord<CvData> {
  const cv = emptyCv('international', designId);
  cv.design = { ...cv.design, designId, ...extra };
  return newDocument(project(), 'cv', title, cv);
}

function letterDoc(title: string, designId: string, kind: 'cover' | 'motivation' | 'sop' = 'cover'): DocumentRecord<LetterData> {
  const l = newLetter(templatesFor(kind)[0]!, {}, null, project());
  l.design = { ...l.design, designId };
  return newDocument(project(), kind, title, l);
}

/** Some design with this ATS rating, so the test does not hard-code a family that may be renamed. */
const designWithAts = (ats: 'optimized' | 'friendly') => DESIGNS.find((d) => d.ats === ats)!.id;

const opts = { resetOverrides: true };

test('only the kinds that wear a design are offered', () => {
  assert.equal(isStyled(cvDoc('CV', 'ledger-navy')), true);
  assert.equal(isStyled(letterDoc('Letter', 'ledger-navy')), true);
  assert.equal(isStyled(letterDoc('SOP', 'ledger-navy', 'sop')), true);
  assert.equal(isStyled(newDocument(project(), 'linkedin', 'LinkedIn', {})), false, 'LinkedIn has no CV design');
});

test('a document already in the template is not a change', () => {
  const doc = cvDoc('CV', 'meridian-teal');
  const c = changeFor(doc, 'meridian-teal', opts);
  assert.equal(c.design, false);
  assert.equal(changes(c), false);
  assert.equal(c.warning, null, 'and nothing to warn about');
});

test('a hand-picked colour counts as a change on its own', () => {
  const doc = cvDoc('CV', 'meridian-teal', { accent: '#ff0000' });
  assert.equal(hasOverride(doc), true);
  const c = changeFor(doc, 'meridian-teal', opts);
  assert.equal(c.design, false, 'the template is the same');
  assert.equal(changes(c), true, 'but the colour would still be put back');
  assert.equal(changes(changeFor(doc, 'meridian-teal', { resetOverrides: false })), false, 'unless it is left alone');
});

test('applying sets the template and keeps the old one as a version', () => {
  const doc = cvDoc('CV', 'ledger-navy', { accent: '#ff0000', font: 'georgia' });
  const next = applied(doc, 'meridian-teal', opts);

  assert.equal((next.data as CvData).design.designId, 'meridian-teal');
  assert.equal((next.data as CvData).design.accent, '', 'the hand-picked colour is cleared');
  assert.equal((next.data as CvData).design.font, '', 'and the font with it');
  assert.equal(next.versions.length, 1);
  assert.match(next.versions[0]!.label, /Before/);
  assert.equal((next.versions[0]!.data as CvData).design.designId, 'ledger-navy', 'the version holds what was there');
  assert.equal((next.versions[0]!.data as CvData).design.accent, '#ff0000');
});

test('everything but the template is left exactly as it was', () => {
  const doc = cvDoc('CV', 'ledger-navy', { fontScale: 1.1, spacing: 'compact', pageSize: 'Letter', showPhoto: true });
  (doc.data as CvData).summary = 'Ten years in analytics.';
  const after = applied(doc, 'meridian-teal', opts).data as CvData;

  assert.equal(after.design.fontScale, 1.1, 'the admin’s type size is theirs, not the template’s');
  assert.equal(after.design.spacing, 'compact');
  assert.equal(after.design.pageSize, 'Letter', 'page size belongs to the region, not the design');
  assert.equal(after.design.showPhoto, true);
  assert.equal(after.summary, 'Ten years in analytics.', 'and the writing is untouched');
});

test('a letter takes the template through the same door', () => {
  const doc = letterDoc('Cover letter', 'ledger-navy');
  const after = applied(doc, 'meridian-teal', opts).data as LetterData;
  assert.equal(after.design.designId, 'meridian-teal');
  assert.equal(after.design.pageSize, (doc.data as LetterData).design.pageSize, 'its page size is left alone');
});

test('leaving Europass, and arriving at it, both say so', () => {
  const out = changeFor(cvDoc('CV', 'europass-navy'), 'meridian-teal', opts);
  assert.match(String(out.warning), /Europass/);
  const into = changeFor(cvDoc('CV', 'meridian-teal'), 'europass-navy', opts);
  assert.match(String(into.warning), /Europass restructures/);
});

test('a drop in ATS safety is said plainly, and never blocks', () => {
  // Ledger is single-column (optimized); a sidebar family is only friendly.
  const sidebar = designWithAts('friendly');
  const c = changeFor(cvDoc('CV', 'ledger-navy'), sidebar, opts);
  assert.match(String(c.warning), /ATS-safe/);
  assert.equal(changes(c), true, 'it is still applied if the admin wants it');
});

test('the client’s choice wins, then what the project already wears', () => {
  const docs = [cvDoc('CV', 'ledger-navy'), cvDoc('CV 2', 'ledger-navy'), cvDoc('CV 3', 'heritage-navy')];
  assert.equal(suggestedDesign(docs, 'meridian-teal'), 'meridian-teal', 'what the client chose');
  assert.equal(suggestedDesign(docs, null), 'ledger-navy', 'else the one most of them use');
  assert.equal(suggestedDesign(docs, 'not-a-real-design'), 'ledger-navy', 'a stale id is ignored');
  assert.equal(suggestedDesign([], null), '', 'and nothing is invented');
});

test('an unknown stored design is treated as none, not as a real one', () => {
  const doc = cvDoc('CV', 'ledger-navy');
  (doc.data as CvData).design.designId = 'retired-design';
  assert.equal(designIdOf(doc), 'retired-design');
  assert.equal(designExists('retired-design'), false);
  const c = changeFor(doc, 'meridian-teal', opts);
  assert.equal(c.design, true, 'so it is offered a real one');
  assert.equal(c.warning, null, 'with nothing claimed about what it used to be');
});

test('only the documents that would change are written', async () => {
  const saved: DocumentRecord[] = [];
  const repo = { saveDocument: async (d: DocumentRecord) => (saved.push(d), d) } as unknown as Repo;
  const list: Change[] = [
    changeFor(cvDoc('Changes', 'ledger-navy'), 'meridian-teal', opts),
    changeFor(cvDoc('Already there', 'meridian-teal'), 'meridian-teal', opts),
  ];

  const n = await applyDesign(repo, list, opts);
  assert.equal(n, 1);
  assert.deepEqual(saved.map((d) => d.title), ['Changes']);
  assert.equal((saved[0]!.data as CvData).design.designId, 'meridian-teal');
});
