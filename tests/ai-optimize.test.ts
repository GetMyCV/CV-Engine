import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyUnit, applyUnits, cleanResult, isChange, optimizableSections, optimizableUnits, unitsIn } from '../lib/ai/optimize';
import { emptyCv } from '../lib/cv-model';
import type { CvData } from '../lib/types';

function sample(): CvData {
  const cv = emptyCv('international');
  cv.summary = 'Hard-working team player with a passion for data.';
  cv.experience = [
    { ...cv.experience[0]!, id: 'x1', title: 'Analyst', employer: 'Dialog', current: true, description: 'Did reporting.', bullets: ['Built dashboards', 'Ran the weekly numbers'] },
    { ...cv.experience[0]!, id: 'x2', title: 'Junior', employer: 'Virtusa', current: false, description: '', bullets: [] },
  ];
  cv.education = [{ ...cv.education[0]!, id: 'ed1', degree: 'BSc', institution: 'Colombo', bullets: ['Dissertation on churn'] }];
  cv.projects = [{ id: 'p1', name: 'Churn model', role: 'Lead', url: '', startDate: '', endDate: '', description: 'A model.', tech: 'Python' }];
  cv.awards = [{ id: 'a1', title: 'Best analyst', issuer: 'Dialog', date: '2024-01', description: 'Won it.' }];
  cv.volunteering = [{ id: 'v1', role: 'Tutor', organization: 'Code Club', city: '', startDate: '', endDate: '', current: false, description: 'Taught python.' }];
  cv.custom = [{ id: 'c1', heading: 'Speaking', entries: [{ id: 'ce1', title: 'PyCon', subtitle: 'Talk', date: '2024', description: 'Spoke about churn.' }] }];
  return cv;
}

test('every kind of writing in a CV is offered, and nothing else', () => {
  const ids = optimizableUnits(sample()).map((u) => u.id);
  assert.deepEqual(ids, [
    'summary::text',
    'experience:x1:description',
    'experience:x1:bullets',
    'education:ed1:bullets',
    'projects:p1:description',
    'awards:a1:description',
    'volunteering:v1:description',
    'custom:c1:ce1',
  ]);
});

test('facts are never offered up for rewriting', () => {
  const units = optimizableUnits(sample());
  const text = units.map((u) => u.text).join('\n');
  assert.ok(!text.includes('Dialog'), 'an employer is a fact');
  assert.ok(!text.includes('Colombo'), 'so is an institution');
  assert.ok(!text.includes('2024-01'), 'and a date');
  assert.ok(!text.includes('Python'), 'and the technology list');
});

test('an empty field is not sent to Claude to improve', () => {
  const ids = optimizableUnits(sample()).map((u) => u.id);
  assert.ok(!ids.includes('experience:x2:description'), 'the blank intro line is skipped');
  assert.ok(!ids.includes('experience:x2:bullets'), 'and so are the missing bullets');
  assert.equal(optimizableUnits(emptyCv()).length, 0, 'a brand new CV has nothing to offer');
});

test('a unit carries the tense and the role its writing belongs to', () => {
  const units = optimizableUnits(sample());
  const current = units.find((u) => u.id === 'experience:x1:bullets')!;
  assert.equal(current.context, 'Analyst, Dialog');
  assert.equal(current.current, true);
  assert.equal(current.shape, 'bullets');
  assert.equal(units.find((u) => u.id === 'summary::text')!.shape, 'prose');
});

test('a section asks only for its own writing', () => {
  assert.deepEqual(unitsIn(sample(), 'experience').map((u) => u.id), ['experience:x1:description', 'experience:x1:bullets']);
  assert.deepEqual(optimizableSections(sample()), ['summary', 'experience', 'education', 'projects', 'awards', 'volunteering', 'custom:c1']);
});

test('bullets come back as bullets, however they were decorated', () => {
  assert.equal(cleanResult('- One\n* Two\n• Three\n1. Four', 'bullets'), 'One\nTwo\nThree\nFour');
  assert.equal(cleanResult('```\nOne\nTwo\n```', 'bullets'), 'One\nTwo', 'a code fence is not content');
  assert.equal(cleanResult('“A summary.”', 'prose'), 'A summary.', 'nor are wrapping quotes');
  assert.equal(cleanResult('One\n\n\n\nTwo', 'prose'), 'One\n\nTwo');
});

test('a rewrite that changed nothing is not a rewrite', () => {
  assert.equal(isChange('Same text', 'Same text'), false);
  assert.equal(isChange('Same text', '  Same text  '), false, 'nor is whitespace');
  assert.equal(isChange('Same text', ''), false, 'an empty answer is never applied');
  assert.equal(isChange('Old', 'New'), true);
});

test('a rewrite lands in its own field and nowhere else', () => {
  const cv = sample();
  const after = applyUnit(cv, 'experience:x1:bullets', 'Rebuilt the pipeline\nAgreed the definitions');
  assert.deepEqual(after.experience[0]!.bullets, ['Rebuilt the pipeline', 'Agreed the definitions']);
  assert.equal(after.experience[0]!.description, 'Did reporting.', 'the intro line is untouched');
  assert.equal(after.experience[1]!.bullets.length, 0, 'and so is the other job');
  assert.equal(after.summary, cv.summary, 'and the summary');
  assert.deepEqual(after.experience[0]!.title, 'Analyst', 'facts are never written');
});

test('each section writes back to the right place', () => {
  const cv = sample();
  assert.equal(applyUnit(cv, 'summary::text', 'A sharper summary.').summary, 'A sharper summary.');
  assert.deepEqual(applyUnit(cv, 'education:ed1:bullets', 'A\nB').education[0]!.bullets, ['A', 'B']);
  assert.equal(applyUnit(cv, 'projects:p1:description', 'Better.').projects[0]!.description, 'Better.');
  assert.equal(applyUnit(cv, 'awards:a1:description', 'Better.').awards[0]!.description, 'Better.');
  assert.equal(applyUnit(cv, 'volunteering:v1:description', 'Better.').volunteering[0]!.description, 'Better.');
  assert.equal(applyUnit(cv, 'custom:c1:ce1', 'Better.').custom[0]!.entries[0]!.description, 'Better.');
});

test('an id that no longer matches anything changes nothing', () => {
  const cv = sample();
  assert.deepEqual(applyUnit(cv, 'experience:gone:bullets', 'Text'), cv, 'the entry was deleted while Claude was thinking');
  assert.deepEqual(applyUnit(cv, 'nonsense', 'Text'), cv);
  assert.deepEqual(applyUnit(cv, 'summary::text', '   '), cv, 'and an empty answer is refused');
});

test('a batch applies as one change', () => {
  const after = applyUnits(sample(), [
    { id: 'summary::text', text: 'Sharper.' },
    { id: 'experience:x1:bullets', text: 'One\nTwo' },
    { id: 'awards:a1:description', text: 'Won for the churn model.' },
  ]);
  assert.equal(after.summary, 'Sharper.');
  assert.deepEqual(after.experience[0]!.bullets, ['One', 'Two']);
  assert.equal(after.awards[0]!.description, 'Won for the churn model.');
  assert.equal(after.education[0]!.bullets[0], 'Dissertation on churn', 'what was not accepted is untouched');
});
