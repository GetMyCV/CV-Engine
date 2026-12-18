import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GROUPS,
  applied,
  applySections,
  bulkTargets,
  changeFor,
  changes,
  suggestedSource,
  versionLabel,
  type Options,
} from '../lib/bulk-sections';
import { emptyCv, normalizeCv } from '../lib/cv-model';
import type { CvData, DocumentRecord } from '../lib/types';

const cv = (over: Partial<CvData> = {}): CvData => normalizeCv({ ...emptyCv(), ...over });

const doc = (data: CvData, id = 'd1', title = 'CV'): DocumentRecord => ({
  id,
  projectId: 'p1',
  ownerId: 'u1',
  kind: 'cv',
  title,
  data,
  createdAt: '',
  updatedAt: '2026-01-01T00:00:00.000Z',
  versions: [],
});

const opts = (over: Partial<Options> = {}): Options => ({ groups: ['strengths'], mode: 'merge', ...over });

const person = (firstName: string, lastName: string) => ({ ...emptyCv().personal, firstName, lastName });

/* ------------------------------------------------------------- merging */

test('a merge adds what is missing and keeps what was tailored in', () => {
  const source = cv({
    certifications: [
      { id: 'a', name: 'PMP', issuer: 'PMI', date: '', expiry: '', credentialId: '', url: '' },
      { id: 'b', name: 'Scrum Master', issuer: 'Scrum.org', date: '', expiry: '', credentialId: '', url: '' },
    ],
  });
  const target = cv({
    certifications: [
      { id: 'x', name: 'PMP', issuer: 'PMI', date: '', expiry: '', credentialId: '', url: '' },
      { id: 'y', name: 'Six Sigma', issuer: 'ASQ', date: '', expiry: '', credentialId: '', url: '' },
    ],
  });

  const c = changeFor(source, doc(target), opts({ groups: ['qualifications'] }));
  assert.ok(changes(c), 'something changes');
  assert.equal(c.added, 1, 'only the one it lacked');
  assert.equal(c.replaced, 0, 'a merge replaces nothing');

  const names = c.next!.certifications.map((x) => x.name);
  assert.deepEqual(names, ['PMP', 'Six Sigma', 'Scrum Master'], 'its own come first, the new one is appended');
});

test('the same entry written differently is still the same entry', () => {
  const source = cv({ languages: [{ ...emptyCv().languages[0], id: 'a', name: 'English' } as never] });
  const target = cv({ languages: [{ ...emptyCv().languages[0], id: 'x', name: '  english  ' } as never] });
  const c = changeFor(source, doc(target), opts());
  assert.equal(c.next, null, 'spacing and capitals do not make a second copy');
});

test('two of the same skill group merge their items', () => {
  const source = cv({
    skills: [{ id: 'a', name: 'Technical', items: [{ name: 'SQL' }, { name: 'Python' }] as never }],
  });
  const target = cv({
    skills: [{ id: 'x', name: 'Technical', items: [{ name: 'SQL' }, { name: 'Excel' }] as never }],
  });

  const c = changeFor(source, doc(target), opts());
  assert.equal(c.added, 1, 'one item, not one whole group');
  assert.equal(c.next!.skills.length, 1, 'the group is not duplicated');
  const items = (c.next!.skills[0].items as { name: string }[]).map((i) => i.name);
  assert.deepEqual(items, ['SQL', 'Excel', 'Python']);
});

test('an id that would collide inside the target is given a new one', () => {
  const source = cv({ courses: [{ id: 'same', name: 'Advanced Excel', provider: 'Coursera', date: '' }] });
  const target = cv({ courses: [{ id: 'same', name: 'Public Speaking', provider: 'Toastmasters', date: '' }] });

  const c = changeFor(source, doc(target), opts({ groups: ['qualifications'] }));
  const ids = c.next!.courses.map((x) => x.id);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1], 'two entries in one document cannot share an id');
  assert.equal(ids[0], 'same', 'the one already there keeps its id');
});

/* ----------------------------------------------------------- replacing */

test('replace makes the list exactly the one the master holds', () => {
  const source = cv({ languages: [{ ...emptyCv().languages[0], id: 'a', name: 'Sinhala' } as never] });
  const target = cv({
    languages: [
      { ...emptyCv().languages[0], id: 'x', name: 'Tamil' } as never,
      { ...emptyCv().languages[0], id: 'y', name: 'English' } as never,
    ],
  });

  const c = changeFor(source, doc(target), opts({ mode: 'replace' }));
  assert.equal(c.added, 0);
  assert.ok(c.replaced > 0);
  assert.deepEqual(c.next!.languages.map((l) => l.name), ['Sinhala'], 'the tailored ones are gone, as asked');
});

test('contact details and the summary are always replaced, merge or not', () => {
  const source = cv({ personal: { ...person('Ayesha', 'Senevirathne'), phone: '0771234567' }, summary: 'New summary.' });
  const target = cv({ personal: { ...person('Ayesha', 'Senevirathne'), phone: '0719999999' }, summary: 'Old summary.' });

  for (const mode of ['merge', 'replace'] as const) {
    const c = changeFor(source, doc(target), opts({ groups: ['contact'], mode }));
    assert.equal(c.next!.personal.phone, '0771234567', `${mode}: the corrected number arrives`);
    assert.equal(c.next!.summary, 'New summary.', `${mode}: so does the summary`);
    assert.equal(c.added, 0, `${mode}: a single value is replaced, never added to`);
  }
});

test('layout carries the order, the renamed headings and the design', () => {
  const source = cv({
    sectionOrder: ['skills', 'experience'] as never,
    sectionTitles: { skills: 'Core Strengths' },
    hiddenSections: ['interests'] as never,
    referencesOnRequest: true,
  });
  source.design = { ...source.design, designId: 'modern-slate', accent: '#0f766e' };
  const target = cv({ sectionOrder: ['experience', 'skills'] as never, referencesOnRequest: false });

  const c = changeFor(source, doc(target), opts({ groups: ['layout'] }));
  // normalizeCv fills a partial order out with every remaining section, so the
  // contract is that the target ends up with the master's order, whatever that
  // came to — not with the two keys this test happened to write.
  assert.deepEqual(c.next!.sectionOrder, source.sectionOrder);
  assert.deepEqual(c.next!.sectionOrder.slice(0, 2), ['skills', 'experience'], 'and the master put skills first');
  assert.notDeepEqual(c.next!.sectionOrder, target.sectionOrder, 'the target really did move');
  assert.equal(c.next!.sectionTitles.skills, 'Core Strengths');
  assert.deepEqual(c.next!.hiddenSections, ['interests']);
  assert.equal(c.next!.referencesOnRequest, true);
  assert.equal(c.next!.design.designId, 'modern-slate');
  assert.equal(c.next!.design.accent, '#0f766e');
});

test('a group that was not ticked is left completely alone', () => {
  const source = cv({ summary: 'Pushed.', languages: [{ ...emptyCv().languages[0], id: 'a', name: 'Sinhala' } as never] });
  const target = cv({ summary: 'Kept.' });

  const c = changeFor(source, doc(target), opts({ groups: ['strengths'] }));
  assert.equal(c.next!.summary, 'Kept.', 'the summary was not in the chosen groups');
  assert.equal(c.next!.languages.length, 1, 'the ticked group did apply');
});

/* -------------------------------------------------------- not writing */

test('a CV that already matches is not written at all', () => {
  const same = cv({ summary: 'Identical.', interests: ['Cricket'] });
  const c = changeFor(same, doc(cv({ summary: 'Identical.', interests: ['Cricket'] })), opts({ groups: ['contact', 'strengths'] }));
  assert.equal(c.next, null);
  assert.equal(changes(c), false);
  assert.deepEqual(c.notes, [], 'and the preview says nothing would happen');
});

test('only the CVs that would change are saved', async () => {
  const source = cv({ interests: ['Cricket', 'Chess'] });
  const stale = doc(cv({ interests: ['Cricket'] }), 'stale');
  const current = doc(cv({ interests: ['Cricket', 'Chess'] }), 'current');

  const saved: DocumentRecord[] = [];
  const repo = { saveDocument: async (d: DocumentRecord) => void saved.push(d) } as never;

  const list = [stale, current].map((d) => changeFor(source, d, opts()));
  const n = await applySections(repo, list, 'Master CV');

  assert.equal(n, 1);
  assert.deepEqual(saved.map((d) => d.id), ['stale'], 'the one already up to date is left untouched');
});

/* ------------------------------------------------------------ safety */

test('every push keeps a version, named after where it came from', () => {
  const before = cv({ summary: 'The original.' });
  const target = doc(before, 'd9');
  const next = cv({ summary: 'The push.' });

  const out = applied(target, next, versionLabel('Master CV'));
  assert.equal(out.versions.length, 1, 'one Restore away');
  assert.equal(out.versions[0].label, 'Before update from “Master CV”');
  assert.equal((out.versions[0].data as CvData).summary, 'The original.', 'the version holds what was there before');
  assert.equal((out.data as CvData).summary, 'The push.');
  assert.notEqual(out.updatedAt, target.updatedAt);
});

test('a CV in a different name is flagged, but only when contact details are being pushed', () => {
  const source = cv({ personal: person('Ayesha', 'Senevirathne') });
  const other = doc(cv({ personal: person('Nimal', 'Perera'), summary: 'x' }));

  const withContact = changeFor(source, other, opts({ groups: ['contact'] }));
  assert.match(withContact.warning!, /Nimal Perera's name, not Ayesha Senevirathne's/);

  const withoutContact = changeFor(source, other, opts({ groups: ['strengths'] }));
  assert.equal(withoutContact.warning, null, 'skills are not personal, so there is nothing to warn about');

  const sameName = changeFor(source, doc(cv({ personal: person('ayesha', 'SENEVIRATHNE') })), opts({ groups: ['contact'] }));
  assert.equal(sameName.warning, null, 'the same name typed differently is not a different person');
});

/* ------------------------------------------------------------ picking */

test('the master is never also a target, and letters never are', () => {
  const docs: DocumentRecord[] = [
    doc(cv(), 'master'),
    doc(cv(), 'other'),
    { ...doc(cv(), 'letter'), kind: 'cover' },
  ];
  assert.deepEqual(bulkTargets(docs, 'master').map((d) => d.id), ['other']);
});

test('the CV edited most recently is offered as the master', () => {
  const older = { ...doc(cv(), 'older'), updatedAt: '2026-01-01T00:00:00.000Z' };
  const newer = { ...doc(cv(), 'newer'), updatedAt: '2026-06-01T00:00:00.000Z' };
  assert.equal(suggestedSource([older, newer])?.id, 'newer');
  assert.equal(suggestedSource([{ ...doc(cv(), 'l'), kind: 'cover' }]), null, 'a project with no CV has no master');
});

test('every group is offered with a label and a hint, and the list groups are marked', () => {
  assert.deepEqual(GROUPS.map((g) => g.id), ['contact', 'experience', 'strengths', 'qualifications', 'layout']);
  for (const g of GROUPS) {
    assert.ok(g.label.length > 3, `${g.id} has a label`);
    assert.ok(g.hint.length > 10, `${g.id} explains itself`);
  }
  assert.deepEqual(GROUPS.filter((g) => g.lists).map((g) => g.id), ['strengths', 'qualifications']);
});

/* --------------------------------------------------- work experience */

type Role = import('../lib/types').CvExperience;

const role = (over: Partial<Role> = {}): Role => ({
  id: 'r1',
  title: 'Data Analyst',
  employer: 'Dialog Axiata',
  employmentType: '',
  city: '',
  country: '',
  startDate: '2022-01',
  endDate: '',
  current: true,
  description: '',
  bullets: [],
  ...over,
});

test('work experience comes out identical, whichever merge rule is chosen', () => {
  const source = cv({ experience: [role({ bullets: ['Built the reporting pipeline', 'Cut month-end close by four days'] })] });
  // The same role trimmed and reworded for one advert, plus a role of its own.
  const target = cv({
    experience: [
      role({ id: 'x', description: 'Tailored for the fintech advert', bullets: ['Built the reporting pipeline'] }),
      role({ id: 'y', title: 'Intern', employer: 'Brandix' }),
    ],
  });

  for (const mode of ['merge', 'replace'] as const) {
    const c = changeFor(source, doc(target), opts({ groups: ['experience'], mode }));
    assert.deepEqual(c.next!.experience, source.experience, `${mode}: the whole section matches the master`);
  }
});

test('"the same content" means the tailored wording goes too', () => {
  const source = cv({ experience: [role({ description: 'Master wording', bullets: ['One', 'Two'] })] });
  const target = cv({ experience: [role({ id: 'x', description: 'Tailored wording', bullets: ['Tailored'] })] });

  const c = changeFor(source, doc(target), opts({ groups: ['experience'] }));
  const got = c.next!.experience[0];
  assert.equal(got.description, 'Master wording');
  assert.deepEqual(got.bullets, ['One', 'Two']);
  assert.deepEqual(c.notes, ['Work experience replaced']);
});

test('a CV whose work history already matches is not written', () => {
  const same = [role({ bullets: ['One'] })];
  const c = changeFor(cv({ experience: same }), doc(cv({ experience: same })), opts({ groups: ['experience'] }));
  assert.equal(c.next, null);
});

test('work experience is its own group, and travels only when ticked', () => {
  assert.deepEqual(GROUPS.map((g) => g.id), ['contact', 'experience', 'strengths', 'qualifications', 'layout']);
  // Not a merge-or-replace group: it is always copied whole, so offering the
  // choice for it would be a promise the section does not keep.
  assert.equal(GROUPS.find((g) => g.id === 'experience')!.lists, false);

  // emptyCv seeds one blank starter role, so "untouched" means the target's
  // own experience, not an empty list.
  const target = cv({ summary: 'Kept.' });
  const source = cv({ experience: [role()], summary: 'Pushed.' });
  const c = changeFor(source, doc(target), opts({ groups: ['contact'] }));
  assert.deepEqual(c.next!.experience, target.experience, 'experience was not ticked, so no role arrived');
  assert.equal(c.next!.summary, 'Pushed.');
});

test('the preview names things the way the admin reads them', () => {
  const source = cv({
    certifications: [{ id: 'a', name: 'PMP', issuer: 'PMI', date: '', expiry: '', credentialId: '', url: '' }],
    skills: [{ id: 'a', name: 'Technical', items: [{ name: 'SQL' }] as never }],
  });
  const target = cv({ skills: [{ id: 'x', name: 'Technical', items: [] as never }] });

  const c = changeFor(source, doc(target), opts({ groups: ['qualifications', 'strengths'] }));
  assert.deepEqual([...c.notes].sort(), ['1 certification added', '1 skill added to ones already there'].sort());
  for (const note of c.notes) {
    assert.doesNotMatch(note, /\b(skills|certifications|personal|sectionOrder)\b/, `"${note}" leaks a field name`);
  }
});

test('two CVs holding the same work history are not rewritten over their ids', () => {
  // The same role typed into two CVs carries a different id in each. Comparing
  // raw would report a change, write a history version, and do it again on
  // every push.
  const bullets = ['Built the reporting pipeline', 'Cut month-end close by four days'];
  const source = cv({ experience: [role({ id: 'from-the-master', bullets })] });
  const target = cv({ experience: [role({ id: 'minted-in-this-document', bullets })] });

  const c = changeFor(source, doc(target), opts({ groups: ['experience'] }));
  assert.equal(c.next, null, 'same content, different ids: nothing to do');
  assert.deepEqual(c.notes, []);
});

test('ids are ignored for the comparison, not for the content that gets written', () => {
  const source = cv({ experience: [role({ id: 'a', bullets: ['One', 'Two'] })] });
  const target = cv({ experience: [role({ id: 'b', bullets: ['One'] })] });

  const c = changeFor(source, doc(target), opts({ groups: ['experience'] }));
  assert.ok(changes(c), 'the bullets really do differ');
  assert.deepEqual(c.next!.experience[0].bullets, ['One', 'Two']);
  assert.ok(c.next!.experience[0].id, 'and the written role still has an id');
});
