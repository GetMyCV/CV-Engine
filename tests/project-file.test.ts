import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_IMPORT_DOCUMENTS, isProjectFile, projectFileName, readProjectFile, toProjectFile } from '../lib/export/project';
import { newDocument, newProject } from '../lib/projects';
import { uniqueProjectName } from '../lib/project-io';
import { emptyCv } from '../lib/cv-model';
import type { DocumentRecord, Project } from '../lib/types';

const sample = () => {
  const project: Project = newProject('owner-1', {
    name: 'Data Analyst · Acme',
    targetRole: 'Data Analyst',
    company: 'Acme (Pvt) Ltd',
    region: 'canada',
    jobDescription: 'We are looking for a data analyst…',
    notes: 'Client prefers a blue CV.',
    status: 'applied',
    color: '#0F766E',
  });
  const cv = emptyCv('canada');
  cv.personal.firstName = 'Ayesha';
  cv.personal.lastName = 'Fernando';
  cv.summary = 'Analyst with four years in retail banking.';
  const docs: DocumentRecord[] = [
    { ...newDocument(project, 'cv', 'CV — Ayesha Fernando', cv), createdAt: '2026-01-01T00:00:00.000Z' },
    { ...newDocument(project, 'cover', 'Cover letter — Acme', { blocks: [{ id: 'b1', heading: '', body: 'Dear hiring manager…' }] }), createdAt: '2026-02-01T00:00:00.000Z' },
  ];
  return { project, docs };
};

test('a project file carries the project and every document, and nothing identifying', () => {
  const { project, docs } = sample();
  const file = toProjectFile(project, docs);

  assert.equal(file.app, 'cv-engine');
  assert.equal(file.format, 'cv-engine-project');
  assert.equal(file.version, 1);
  assert.equal(file.project.name, 'Data Analyst · Acme');
  assert.equal(file.project.region, 'canada');
  assert.equal(file.project.status, 'applied');
  assert.equal(file.documents.length, 2);

  // Ids and owners must not travel: an import always makes a new project.
  const json = JSON.stringify(file);
  assert.ok(!json.includes('owner-1'), 'the owner id is not in the file');
  assert.ok(!json.includes(project.id), 'the project id is not in the file');
  assert.ok(!json.includes(docs[0]!.id), 'document ids are not in the file');
});

test('documents keep a stable order, oldest first', () => {
  const { project, docs } = sample();
  const forwards = toProjectFile(project, docs).documents.map((d) => d.title);
  const backwards = toProjectFile(project, [...docs].reverse()).documents.map((d) => d.title);
  assert.deepEqual(forwards, backwards);
  assert.equal(forwards[0], 'CV — Ayesha Fernando');
});

test('a project survives the whole round trip', () => {
  const { project, docs } = sample();
  const file = JSON.parse(JSON.stringify(toProjectFile(project, docs)));
  const back = readProjectFile(file)!;

  assert.ok(back);
  assert.equal(back.skipped, 0);
  assert.deepEqual(back.project, {
    name: 'Data Analyst · Acme',
    targetRole: 'Data Analyst',
    company: 'Acme (Pvt) Ltd',
    region: 'canada',
    jobDescription: 'We are looking for a data analyst…',
    notes: 'Client prefers a blue CV.',
    status: 'applied',
    color: '#0F766E',
  });
  assert.equal(back.documents.length, 2);
  assert.equal(back.documents[0]!.kind, 'cv');
  const cv = back.documents[0]!.data as ReturnType<typeof emptyCv>;
  assert.equal(cv.personal.firstName, 'Ayesha');
  assert.equal(cv.summary, 'Analyst with four years in retail banking.');
  assert.equal(cv.design.pageSize, 'Letter', 'the Canadian page size survives');
  assert.equal(back.documents[1]!.kind, 'cover');
});

test('files from other apps are turned away, project files from the future are explained', () => {
  assert.equal(readProjectFile({ hello: 'world' }), null);
  assert.equal(readProjectFile(null), null);
  assert.equal(readProjectFile({ app: 'cv-engine', format: 'cv-engine-document', kind: 'cv', data: {} }), null, 'a single document is not a project file');
  assert.ok(!isProjectFile({ app: 'cv-engine', format: 'cv-engine-project' }), 'documents must be an array');

  assert.throws(
    () => readProjectFile({ app: 'cv-engine', format: 'cv-engine-project', version: 2, project: {}, documents: [] }),
    /newer version/,
  );
});

test('a damaged file is cleaned rather than trusted', () => {
  const parsed = readProjectFile({
    app: 'cv-engine',
    format: 'cv-engine-project',
    version: 1,
    project: { name: 42, region: 'atlantis', status: 'exploded', color: 'red; drop table', jobDescription: 'x'.repeat(50_000) },
    documents: [
      { kind: 'cv', title: 'Good one', data: { personal: { firstName: 'Nimal' } } },
      { kind: 'spreadsheet', title: 'Unknown kind', data: {} },
      { kind: 'cover', title: 'No data at all' },
      'not even an object',
    ],
  })!;

  assert.equal(parsed.project.name, 'Imported project', 'a non-string name falls back');
  assert.equal(parsed.project.region, 'international', 'an unknown region falls back');
  assert.equal(parsed.project.status, 'draft', 'an unknown status falls back');
  assert.equal(parsed.project.color, '', 'a colour that is not a hex code is dropped');
  assert.equal(parsed.project.jobDescription.length, 20_000, 'very long text is capped');
  assert.equal(parsed.documents.length, 1);
  assert.equal(parsed.skipped, 3);
  // An older CV is filled out from the current model, so the editor never sees undefined.
  const cv = parsed.documents[0]!.data as ReturnType<typeof emptyCv>;
  assert.equal(cv.personal.firstName, 'Nimal');
  assert.ok(Array.isArray(cv.experience), 'missing sections are restored');
  assert.ok(cv.design.designId, 'a design is chosen');
});

test('a file cannot flood the workspace with documents', () => {
  const many = Array.from({ length: MAX_IMPORT_DOCUMENTS + 25 }, (_, i) => ({ kind: 'cover', title: `Letter ${i}`, data: { blocks: [] } }));
  const parsed = readProjectFile({ app: 'cv-engine', format: 'cv-engine-project', version: 1, project: { name: 'Big' }, documents: many })!;
  assert.equal(parsed.documents.length, MAX_IMPORT_DOCUMENTS);
  assert.equal(parsed.skipped, 25);
});

test('a file whose documents are all unreadable says so', () => {
  assert.throws(
    () => readProjectFile({ app: 'cv-engine', format: 'cv-engine-project', version: 1, project: { name: 'x' }, documents: [{ kind: 'nope', data: {} }] }),
    /None of the documents/,
  );
});

test('the download gets a tidy filename', () => {
  assert.equal(projectFileName('Data Analyst · Acme (Pvt) Ltd'), 'data-analyst-acme-pvt-ltd.cv-engine-project.json');
  assert.equal(projectFileName('   '), 'project.cv-engine-project.json');
});

test('an imported project is told apart from one of the same name', () => {
  assert.equal(uniqueProjectName('Data Analyst · Acme', []), 'Data Analyst · Acme', 'a free name is left alone');
  assert.equal(uniqueProjectName('Data Analyst · Acme', ['Something else']), 'Data Analyst · Acme');
  assert.equal(uniqueProjectName('Data Analyst · Acme', ['Data Analyst · Acme']), 'Data Analyst · Acme (imported)');
  assert.equal(
    uniqueProjectName('Data Analyst · Acme', ['Data Analyst · Acme', 'Data Analyst · Acme (imported)']),
    'Data Analyst · Acme (imported 2)',
  );
  // Case and stray spaces should not let a duplicate through.
  assert.equal(uniqueProjectName('My Project', ['  my project  ']), 'My Project (imported)');
});
