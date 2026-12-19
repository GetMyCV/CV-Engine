import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIENCES,
  CATEGORY_NOTES,
  buildCvReport,
  buildReport,
  categoryScores,
  gradeNote,
  historyOf,
  priorityChecks,
  recordScore,
  reportText,
  reportable,
  strengths,
  trendOf,
  visibleChecks,
} from '../lib/ats/report';
import type { AtsCheck } from '../lib/ats';
import { emptyCv, normalizeCv, sampleCv } from '../lib/cv-model';
import type { AtsScoreEntry, CvData, DocumentRecord, Project } from '../lib/types';

const project: Project = {
  id: 'p1',
  ownerId: 'u1',
  name: 'Ayesha — Data Analyst',
  targetRole: 'Senior Data Analyst',
  company: 'Dialog Axiata',
  region: 'international',
  jobDescription: 'Seeking a senior data analyst with SQL, Python, Power BI and stakeholder reporting experience.',
} as Project;

const doc = (data: CvData, id = 'd1', title = 'CV — Analyst'): DocumentRecord => ({
  id,
  projectId: 'p1',
  ownerId: 'u1',
  kind: 'cv',
  title,
  data,
  createdAt: '',
  updatedAt: '',
  versions: [],
});

const check = (over: Partial<AtsCheck> = {}): AtsCheck => ({
  id: 'x',
  category: 'Content quality',
  label: 'A check',
  status: 'pass',
  detail: 'Detail.',
  weight: 5,
  ...over,
});

/* ------------------------------------------------------------- scoring */

test('a category scores on the weight it earned, with a warning worth half', () => {
  const [cat] = categoryScores([
    check({ status: 'pass', weight: 10 }),
    check({ status: 'warn', weight: 10 }),
    check({ status: 'fail', weight: 10 }),
  ]);
  assert.equal(cat.possible, 30);
  assert.equal(cat.earned, 15, 'pass 10 + warn 5 + fail 0');
  assert.equal(cat.percent, 50);
  assert.equal(cat.failed, 1);
  assert.equal(cat.warned, 1);
});

test('a category made only of notes is left out rather than shown as nought', () => {
  const cats = categoryScores([
    check({ category: 'Region rules', status: 'info', weight: 0 }),
    check({ category: 'Content quality', status: 'pass', weight: 4 }),
  ]);
  assert.deepEqual(cats.map((c) => c.category), ['Content quality']);
});

test('categories keep the order the checks arrived in', () => {
  const cats = categoryScores([
    check({ category: 'Length & format' }),
    check({ category: 'Contact & header' }),
    check({ category: 'Length & format' }),
  ]);
  assert.deepEqual(cats.map((c) => c.category), ['Length & format', 'Contact & header']);
});

test('what to fix comes out fails first, heaviest first', () => {
  const list = priorityChecks([
    check({ id: 'warn-heavy', status: 'warn', weight: 9 }),
    check({ id: 'fail-light', status: 'fail', weight: 2 }),
    check({ id: 'fail-heavy', status: 'fail', weight: 8 }),
    check({ id: 'passed', status: 'pass', weight: 10 }),
    check({ id: 'note', status: 'info', weight: 0 }),
  ]);
  assert.deepEqual(list.map((c) => c.id), ['fail-heavy', 'fail-light', 'warn-heavy'], 'passes and notes are not fixes');
});

test('strengths are the heaviest passes, capped at six', () => {
  const many = Array.from({ length: 9 }, (_, i) => check({ id: `p${i}`, status: 'pass', weight: i + 1 }));
  const out = strengths(many);
  assert.equal(out.length, 6);
  assert.deepEqual(out.map((c) => c.weight), [9, 8, 7, 6, 5, 4], 'heaviest first');
  assert.equal(strengths([check({ status: 'pass', weight: 0 })]).length, 0, 'a zero-weight pass is not a strength');
});

test('a client never sees the internal notes', () => {
  const checks = [check({ status: 'info' }), check({ status: 'pass' }), check({ status: 'fail' })];
  assert.equal(visibleChecks(checks, 'client').length, 2);
  assert.equal(visibleChecks(checks, 'internal').length, 3);
  assert.deepEqual(AUDIENCES.map((a) => a.id), ['client', 'internal']);
});

/* ------------------------------------------------------------- history */

const entry = (at: string, score: number): AtsScoreEntry => ({ at, score, grade: 'Good' });

test('a run is recorded against the CV', () => {
  const out = recordScore(emptyCv(), 62, 'Needs work', '2026-12-03T10:00:00.000Z');
  assert.deepEqual(historyOf(out), [{ at: '2026-12-03T10:00:00.000Z', score: 62, grade: 'Needs work' }]);
});

test('running the same report twice in a day is one data point', () => {
  const once = recordScore(emptyCv(), 62, 'Needs work', '2026-12-03T10:00:00.000Z');
  const twice = recordScore(once, 62, 'Needs work', '2026-12-03T16:00:00.000Z');
  assert.equal(historyOf(twice).length, 1, 'the identical score is dropped');
  assert.equal(twice, once, 'and the CV is handed back untouched, so nothing is saved');
});

test('a score that moved during the day replaces the day, it does not stack', () => {
  const start = recordScore(emptyCv(), 62, 'Needs work', '2026-12-03T10:00:00.000Z');
  const better = recordScore(start, 79, 'Good', '2026-12-03T16:00:00.000Z');
  assert.deepEqual(historyOf(better).map((h) => h.score), [79]);
  const nextDay = recordScore(better, 88, 'Excellent', '2026-12-04T09:00:00.000Z');
  assert.deepEqual(historyOf(nextDay).map((h) => h.score), [79, 88], 'a new day is a new row');
});

test('the history is capped so it cannot grow without end', () => {
  let cv: CvData = emptyCv();
  for (let i = 0; i < 40; i++) cv = recordScore(cv, i, 'Good', `2026-01-${String((i % 28) + 1).padStart(2, '0')}T09:00:00.000Z`);
  assert.ok(historyOf(cv).length <= 24, `kept ${historyOf(cv).length}`);
  assert.equal(historyOf(cv).at(-1)!.score, 39, 'and the newest run is the one kept');
});

test('the trend measures the whole climb, not the last step', () => {
  const t = trendOf([entry('2026-12-03T00:00:00.000Z', 62), entry('2026-12-11T00:00:00.000Z', 79)], 88);
  assert.equal(t.first!.score, 62);
  assert.equal(t.previous!.score, 79);
  assert.equal(t.delta, 26, '88 against the 62 it started at');

  const firstRun = trendOf([], 62);
  assert.equal(firstRun.delta, null, 'nothing to compare on the first run');
});

/* ------------------------------------------------------------ building */

test('a report over one CV carries the score, the categories and the fixes', () => {
  const r = buildCvReport(doc(normalizeCv(sampleCv('international'))), project, 'client');
  assert.ok(r.report.score >= 0 && r.report.score <= 100, `score in range (${r.report.score})`);
  assert.ok(r.categories.length > 1, 'more than one category');
  assert.ok(r.person.length > 0, 'and it names the person');
  assert.equal(r.docId, 'd1');
  for (const c of r.checks) assert.notEqual(c.status, 'info', 'a client copy holds no notes');
});

test('a report over several CVs ranks them and averages the scores', () => {
  const strong = normalizeCv(sampleCv('international'));
  const weak = emptyCv();
  const bundle = buildReport([doc(strong, 'a', 'Strong CV'), doc(weak, 'b', 'Empty CV')], project, 'internal');

  assert.equal(bundle.cvs.length, 2);
  assert.equal(bundle.best!.docId, 'a', 'the filled CV scores higher than the empty one');
  assert.equal(bundle.worst!.docId, 'b');
  assert.equal(bundle.average, Math.round((bundle.cvs[0].report.score + bundle.cvs[1].report.score) / 2));
  assert.ok(bundle.keywords.length > 0, 'the job description gives keywords to match against');
});

test('one CV has no worst, because there is nothing to compare it with', () => {
  const bundle = buildReport([doc(normalizeCv(sampleCv('international')))], project, 'client');
  assert.equal(bundle.worst, null);
  assert.equal(bundle.best!.docId, 'd1');
  assert.equal(bundle.average, bundle.cvs[0].report.score, 'the average of one is itself');
});

test('letters are not scored', () => {
  const docs: DocumentRecord[] = [doc(emptyCv(), 'cv'), { ...doc(emptyCv(), 'letter'), kind: 'cover' }];
  assert.deepEqual(reportable(docs).map((d) => d.id), ['cv']);
  assert.equal(buildReport(docs, project, 'client').cvs.length, 1);
});

test('a project with no job description still reports, without a keyword table', () => {
  const bundle = buildReport([doc(normalizeCv(sampleCv('international')))], { ...project, jobDescription: '' } as Project, 'client');
  assert.deepEqual(bundle.keywords, []);
  assert.ok(bundle.cvs[0].report.score > 0, 'everything else still scores');
});

test('with no project at all the report still builds', () => {
  const bundle = buildReport([doc(normalizeCv(sampleCv('international')))], null, 'internal');
  assert.equal(bundle.project.region, 'international');
  assert.equal(bundle.cvs.length, 1);
});

/* -------------------------------------------------------------- output */

test('the text report says what it is, for whom, and when', () => {
  const at = '2026-12-19T09:00:00.000Z';
  const text = reportText(buildReport([doc(normalizeCv(sampleCv('international')))], project, 'client', at));

  assert.match(text, /ATS SCORE REPORT/);
  assert.match(text, /19 Dec 2026/, 'dated in the format a reader expects');
  assert.match(text, /client copy/);
  assert.match(text, /Project:\s+Ayesha — Data Analyst/);
  assert.match(text, /Score: \d+\/100/);
  assert.match(text, /Keywords from the job description/);
});

test('the client copy keeps the weights and the raw check list out of it', () => {
  const docs = [doc(normalizeCv(sampleCv('international')))];
  const client = reportText(buildReport(docs, project, 'client', '2026-12-19T09:00:00.000Z'));
  const internal = reportText(buildReport(docs, project, 'internal', '2026-12-19T09:00:00.000Z'));

  assert.doesNotMatch(client, /Every check/, 'no raw list');
  assert.doesNotMatch(client, /\bw\d+\b/, 'no weights');
  assert.doesNotMatch(client, /Stats:/, 'no word counts');
  assert.match(client, /Already working/, 'but it does say what is going well');

  assert.match(internal, /Every check/);
  assert.match(internal, /Stats: \d+ words/);
  assert.doesNotMatch(internal, /Already working/, 'the internal copy does not need the reassurance');
});

test('a report over several CVs opens with a table to compare them', () => {
  const text = reportText(
    buildReport([doc(normalizeCv(sampleCv('international')), 'a', 'Strong'), doc(emptyCv(), 'b', 'Empty')], project, 'internal', '2026-12-19T09:00:00.000Z'),
  );
  assert.match(text, /SUMMARY/);
  assert.match(text, /average across 2 CVs/);
});

test('the trend is printed once there is something to compare', () => {
  const withHistory = recordScore(normalizeCv(sampleCv('international')), 40, 'Poor', '2026-12-03T09:00:00.000Z');
  const text = reportText(buildReport([doc(withHistory)], project, 'client', '2026-12-19T09:00:00.000Z'));
  assert.match(text, /Since 3 Dec 2026: \+\d+ \(was 40\)/);
});

test('every grade has a sentence a client can read', () => {
  for (const grade of ['Excellent', 'Good', 'Needs work', 'Poor'] as const) {
    assert.ok(gradeNote(grade).length > 30, `${grade} explains itself`);
    assert.doesNotMatch(gradeNote(grade), /weight|ATS score|check/i, `${grade} is in plain words`);
  }
});

test('a client report over several CVs says what is working for each of them', () => {
  // The strengths block started out only on the single-CV page, so a client
  // report covering three CVs lost the positives entirely.
  const bundle = buildReport(
    [doc(normalizeCv(sampleCv('international')), 'a', 'First'), doc(normalizeCv(sampleCv('international')), 'b', 'Second')],
    project,
    'client',
  );
  for (const cv of bundle.cvs) assert.ok(cv.strengths.length > 0, `${cv.title} has strengths to show`);
});

test('the tiles count the weighted checks, not the notes', () => {
  const r = buildCvReport(doc(normalizeCv(sampleCv('international'))), project, 'client');
  const { passed, warned, failed } = r.counts;
  assert.equal(passed + warned + failed, r.report.checks.filter((c) => c.weight > 0).length, 'every weighted check lands in exactly one tile');
  assert.equal(
    warned + failed,
    priorityChecks(r.report.checks.filter((c) => c.weight > 0)).length,
    'and the two that need work add up to the fix list',
  );
});

test('every category the report can show says what it looks at', () => {
  // A client handed "Structure & sections 100%" asks what was measured. A
  // category with no note would print a bare heading and a dash.
  const seen = buildCvReport(doc(normalizeCv(sampleCv('international'))), project, 'client').categories;
  assert.ok(seen.length >= 5, `the sample exercises most categories (${seen.length})`);
  for (const c of seen) {
    const note = CATEGORY_NOTES[c.category];
    assert.ok(note && note.length > 40, `${c.category} has a real explanation`);
    assert.doesNotMatch(note, /\bweight|\bcheck id|\bATS score\b/i, `${c.category} is written for a client`);
  }
});
