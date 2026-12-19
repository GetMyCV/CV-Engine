import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ZIPPABLE,
  baseName,
  buildBundle,
  bundleFileName,
  cvWho,
  fileNames,
  fileSafe,
  formatsFor,
  letterWho,
  unavailableReason,
  whoFor,
} from '../lib/export/bundle';
import { emptyCv, normalizeCv } from '../lib/cv-model';
import type { CvData, DocumentRecord, LetterData, Project } from '../lib/types';

/**
 * A project's documents download as one ZIP, each file named after the person
 * and the job it is aimed at, so a recruiter sees a real name on the
 * attachment rather than "CV (3).docx".
 */

const project = {
  id: 'p1',
  ownerId: 'u1',
  name: 'Ayesha — Data Analyst',
  targetRole: 'Senior Data Analyst',
  company: 'Northwind',
  region: 'international',
  status: 'draft',
  color: '#000',
  notes: '',
  jobDescription: '',
  createdAt: '',
  updatedAt: '',
} as unknown as Project;

const cvDoc = (over: Partial<CvData['personal']> = {}, id = 'd1'): DocumentRecord => {
  const cv = emptyCv('international');
  cv.personal = { ...cv.personal, firstName: 'Ayesha', lastName: 'Senevirathne', headline: 'Data Analyst', email: 'a@b.com', ...over };
  cv.summary = 'Seven years turning operational data into decisions.';
  return { id, projectId: 'p1', ownerId: 'u1', kind: 'cv', title: 'CV — Analyst', data: cv, createdAt: '', updatedAt: '', versions: [] };
};

const letterDoc = (id = 'd2'): DocumentRecord => ({
  id,
  projectId: 'p1',
  ownerId: 'u1',
  kind: 'cover',
  title: 'Cover letter — Northwind',
  data: {
    templateId: 'classic',
    sender: { name: 'Ayesha Senevirathne', headline: 'Data Analyst', email: 'a@b.com', phone: '', city: 'Colombo', linkedin: '' },
    recipient: { name: '', title: '', organization: '', address: '' },
    date: '1 January 2026',
    subject: 'Application',
    salutation: 'Dear Sir or Madam,',
    blocks: [{ id: 'b', heading: '', body: 'Hello.' }],
    showHeadings: false,
    closing: 'Yours faithfully,',
    signature: 'Ayesha Senevirathne',
    wordTarget: 0,
    design: { designId: 'classic', accent: '', font: '', pageSize: 'A4', fontScale: 1 },
  } as unknown as LetterData,
  createdAt: '',
  updatedAt: '',
  versions: [],
});

const linkedInDoc = (id = 'd3'): DocumentRecord => ({
  id,
  projectId: 'p1',
  ownerId: 'u1',
  kind: 'linkedin',
  title: 'LinkedIn makeover',
  data: {
    banner: { name: 'Ayesha Senevirathne', headline: 'Data Analyst' },
    avatar: {},
    post: {},
    headline: 'Data Analyst | SQL, Python',
    about: 'Seven years in analytics.',
    checklist: {},
  } as never,
  createdAt: '',
  updatedAt: '',
  versions: [],
});

/** Reads the archive back with Python, which also verifies every CRC. */
async function unzip(blob: Blob): Promise<Record<string, string>> {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-'));
  const path = join(dir, 'b.zip');
  writeFileSync(path, Buffer.from(await blob.arrayBuffer()));
  const script = [
    'import json,sys,zipfile',
    'z = zipfile.ZipFile(sys.argv[1])',
    'assert z.testzip() is None',
    'print(json.dumps({n: z.read(n)[:40].decode("utf-8", "replace") for n in z.namelist()}))',
  ].join('\n');
  return JSON.parse(execFileSync('python3', ['-I', '-c', script, path], { encoding: 'utf8' }));
}

test('a file is named <FirstName><LastName>-<Kind>-<Job Position>', () => {
  assert.equal(baseName(whoFor(cvDoc(), project), 'x'), 'AyeshaSenevirathne-CV-Data-Analyst');
  // The job comes from that document's own headline, not the project's role.
  assert.equal(baseName(whoFor(cvDoc({ headline: 'Lead BI Engineer' }), project), 'x'), 'AyeshaSenevirathne-CV-Lead-BI-Engineer');
  // With no headline it falls back to the project's target role.
  assert.equal(baseName(whoFor(cvDoc({ headline: '' }), project), 'x'), 'AyeshaSenevirathne-CV-Senior-Data-Analyst');
  assert.equal(baseName(whoFor(letterDoc(), project), 'x'), 'AyeshaSenevirathne-Cover-Letter-Data-Analyst');
  // A LinkedIn headline reads "Role | skills | years"; only the role in front
  // of the first separator belongs in a filename.
  assert.equal(baseName(whoFor(linkedInDoc(), project), 'x'), 'AyeshaSenevirathne-LinkedIn-Data-Analyst');
  assert.equal(baseName({ person: 'Nimal Perera', position: 'QA Lead · Automation · 6 yrs', kind: 'cv' }, 'x'), 'NimalPerera-CV-QA-Lead');
});

test('the kind in the middle keeps a CV and its letter apart', () => {
  // The whole point of the middle word: these two are downloaded one after the
  // other into the same folder, and without it the second lands as "(1)".
  const cv = baseName(whoFor(cvDoc(), project), 'x');
  const letter = baseName(whoFor(letterDoc(), project), 'x');
  assert.notEqual(cv, letter);
  assert.match(cv, /-CV-/);
  assert.match(letter, /-Cover-Letter-/);
});

test('every kind has a filename word, capitalised', () => {
  const words = (['cv', 'cover', 'motivation', 'sop', 'linkedin'] as const).map((kind) =>
    baseName({ person: 'Nimal Perera', position: 'QA Lead', kind }, 'x'),
  );
  assert.deepEqual(words, [
    'NimalPerera-CV-QA-Lead',
    'NimalPerera-Cover-Letter-QA-Lead',
    'NimalPerera-Motivation-Letter-QA-Lead',
    'NimalPerera-SOP-QA-Lead',
    'NimalPerera-LinkedIn-QA-Lead',
  ]);
  // `DOC_KINDS[].short` is sentence case for the screen ("Cover letter"); a
  // filename wants every word capitalised, so it must not be reused here.
  for (const word of words) assert.doesNotMatch(word, /-[A-Z][a-z]+-letter-/);
});

test('the editor names a CV exactly as the ZIP would', () => {
  // The two used to disagree — the editor produced a lowercased slug — so the
  // same CV arrived under two different names depending on the button pressed.
  const doc = cvDoc();
  const cv = normalizeCv(doc.data as Partial<CvData>);
  assert.equal(baseName(cvWho(cv, project), doc.title), baseName(whoFor(doc, project), doc.title));
  assert.equal(baseName(letterWho(letterDoc().data as LetterData, project, 'cover'), 'x'), baseName(whoFor(letterDoc(), project), 'x'));
});

test('a project with no target position still names the file', () => {
  const none = { ...project, targetRole: '' } as Project;
  assert.equal(baseName(whoFor(cvDoc(), none), 'x'), 'AyeshaSenevirathne-CV-Data-Analyst');
  // Neither a headline nor a target role leaves the person and the kind.
  assert.equal(baseName(whoFor(cvDoc({ headline: '' }), none), 'x'), 'AyeshaSenevirathne-CV');
});

test('a name the browser would throw away is folded to ASCII', () => {
  // Chromium discards the whole filename of a Blob download, saving it as
  // "download", if one character is outside ASCII — so the accent goes, not
  // the name.
  assert.equal(fileSafe('Senevirathné'), 'Senevirathne');
  assert.equal(fileSafe('Ayesha — Data Analyst'), 'Ayesha-Data-Analyst');
  assert.equal(fileSafe('Data Analyst · Colombo'), 'Data-Analyst-Colombo');
  assert.equal(fileSafe('O’Brien'), "O'Brien");
  assert.equal(fileSafe('Zoë Müller-Nilsson'), 'Zoe-Muller-Nilsson');
  // A script with no ASCII form leaves nothing, and the caller falls back.
  assert.equal(fileSafe('අයේෂා'), '');
  assert.equal(baseName({ person: 'අයේෂා', position: 'විශ්ලේෂක' , kind: 'cv' }, 'Client CV'), 'Client-CV');
  assert.equal(bundleFileName({ name: 'Ayesha — Data Analyst' } as Project), 'Ayesha-Data-Analyst-documents.zip');
});

test('a name a file system would reject is cleaned up', () => {
  assert.equal(fileSafe('Chief / Head: "Data" *Lead*?'), 'Chief-Head-Data-Lead');
  assert.equal(fileSafe('  spaced   out  '), 'spaced-out');
  assert.equal(fileSafe('...trimmed...'), 'trimmed');
  assert.equal(fileSafe(''), '');
  // Nothing usable at all still produces a filename rather than ".docx". With
  // no title either, the kind is a better last resort than "document": the
  // person opening "CV.docx" at least knows what they have.
  assert.equal(baseName({ person: '', position: '', kind: 'cv' }, 'Untitled document'), 'Untitled-document');
  assert.equal(baseName({ person: '', position: '', kind: 'cv' }, ''), 'CV');
  assert.equal(baseName({ person: '', position: '', kind: 'cover' }, ''), 'Cover-Letter');
});

test('each kind offers only the formats it has', () => {
  // Only a CV is scored, so only a CV offers the ATS report.
  assert.deepEqual(formatsFor('cv'), ['pdf', 'docx', 'txt', 'json', 'ats']);
  assert.deepEqual(formatsFor('cover'), ['pdf', 'docx', 'txt', 'json']);
  assert.match(unavailableReason('cover', 'ats')!, /not scored/);
  assert.deepEqual(formatsFor('linkedin'), ['txt', 'json', 'images']);
  assert.equal(unavailableReason('cv', 'docx'), null);
  assert.match(unavailableReason('cv', 'images')!, /no images/);
  assert.match(unavailableReason('linkedin', 'docx')!, /not a Word document/);
  // PDF can be ticked on a printed document — it leaves by the print window
  // rather than in the ZIP — but never on a LinkedIn kit.
  assert.equal(unavailableReason('cv', 'pdf'), null);
  assert.match(unavailableReason('linkedin', 'pdf')!, /not a printed page/);
  assert.ok(!ZIPPABLE.includes('pdf'), 'and it is never packed');
});

test('file names carry the folder and the extension', () => {
  assert.deepEqual(fileNames(cvDoc(), project, 'docx', true), ['CV/AyeshaSenevirathne-CV-Data-Analyst.docx']);
  assert.deepEqual(fileNames(cvDoc(), project, 'docx', false), ['AyeshaSenevirathne-CV-Data-Analyst.docx']);
  assert.deepEqual(fileNames(cvDoc(), project, 'json', false), ['AyeshaSenevirathne-CV-Data-Analyst.cv-engine.json']);
  assert.deepEqual(fileNames(letterDoc(), project, 'txt', true), ['Cover-letter/AyeshaSenevirathne-Cover-Letter-Data-Analyst.txt']);
  assert.equal(fileNames(linkedInDoc(), project, 'images', false).length, 3);
});

test('the ZIP holds exactly what was ticked, correctly named', async () => {
  const docs = [cvDoc(), letterDoc()];
  const { blob, names, skipped } = await buildBundle(docs, project, { d1: ['docx', 'txt', 'json', 'pdf'], d2: ['txt'] }, true);
  assert.deepEqual(skipped, [], 'nothing was dropped');
  assert.deepEqual(names.sort(), [
    'CV/AyeshaSenevirathne-CV-Data-Analyst.cv-engine.json',
    'CV/AyeshaSenevirathne-CV-Data-Analyst.docx',
    'CV/AyeshaSenevirathne-CV-Data-Analyst.txt',
    'Cover-letter/AyeshaSenevirathne-Cover-Letter-Data-Analyst.txt',
  ]);

  const out = await unzip(blob);
  assert.deepEqual(Object.keys(out).sort(), names.sort());
  assert.match(out['CV/AyeshaSenevirathne-CV-Data-Analyst.txt']!, /AYESHA SENEVIRATHNE|Ayesha/i, 'the text file holds the CV');
  assert.match(out['CV/AyeshaSenevirathne-CV-Data-Analyst.docx']!, /^PK/, 'the Word file is a real .docx');
  assert.match(out['CV/AyeshaSenevirathne-CV-Data-Analyst.cv-engine.json']!, /^\{/);
});

test('a PDF is never put in the archive', async () => {
  const { names } = await buildBundle([cvDoc()], project, { d1: ['pdf'] }, false);
  assert.deepEqual(names, [], 'ticking only PDF produces no ZIP entry');
});

test('two documents that would share a name are kept apart', async () => {
  // Same person, same headline, both CVs: the folder cannot separate them, so
  // the archive numbers the second rather than overwriting the first.
  const { names } = await buildBundle([cvDoc({}, 'a'), cvDoc({}, 'b')], project, { a: ['txt'], b: ['txt'] }, true);
  assert.deepEqual(names, ['CV/AyeshaSenevirathne-CV-Data-Analyst.txt', 'CV/AyeshaSenevirathne-CV-Data-Analyst.txt']);
  const out = await unzip((await buildBundle([cvDoc({}, 'a'), cvDoc({}, 'b')], project, { a: ['txt'], b: ['txt'] }, true)).blob);
  assert.deepEqual(Object.keys(out).sort(), ['CV/AyeshaSenevirathne-CV-Data-Analyst (2).txt', 'CV/AyeshaSenevirathne-CV-Data-Analyst.txt']);
});

test('a LinkedIn kit gives text and JSON outside a browser, and says so for images', async () => {
  const { names, skipped } = await buildBundle([linkedInDoc()], project, { d3: ['txt', 'json', 'images'] }, false);
  assert.equal(names.filter((n) => n.endsWith('.txt')).length, 1);
  assert.equal(names.filter((n) => n.endsWith('.cv-engine.json')).length, 1);
  // No canvas in Node, so the images are reported rather than silently missing.
  assert.equal(names.filter((n) => n.endsWith('.png')).length, 0);
  assert.match(skipped.join(' '), /images can only be drawn in a browser/);
});

test('the download itself is named after the project', () => {
  assert.equal(bundleFileName(project), 'Ayesha-Data-Analyst-documents.zip');
  assert.equal(bundleFileName(null), 'Project-documents.zip');
});

test('an ATS report can be ticked for a CV and lands in the archive', async () => {
  const { blob, names, skipped } = await buildBundle([cvDoc()], project, { d1: ['ats'] }, true);
  assert.deepEqual(skipped, []);
  assert.deepEqual(names, ['CV/AyeshaSenevirathne-CV-Data-Analyst.ats-report.txt']);

  const out = await unzip(blob);
  const text = out['CV/AyeshaSenevirathne-CV-Data-Analyst.ats-report.txt']!;
  assert.match(text, /ATS SCORE REPORT/, 'and it really is the report');
});
