import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientDetails, clientNameFromProject, findJourney, inviteText } from '../lib/client-journey';
import { newProject } from '../lib/projects';
import { newRequest } from '../lib/requests';
import { newIntake } from '../lib/questionnaire';
import { nowIso } from '../lib/utils';

const project = () => newProject('owner-1', { id: 'p1', name: 'CV — Ayesha Fernando (Data Analyst)' });

test('a project with nothing sent yet says so, and offers both steps', () => {
  const j = findJourney(project(), [], []);
  assert.equal(j.request, null);
  assert.equal(j.intake, null);
  assert.equal(j.templates.stage, 'none');
  assert.equal(j.questionnaire.stage, 'none');
  assert.equal(j.templates.url, '', 'nothing to copy before anything is sent');
  assert.equal(j.percent, 0);
  // The client name is still guessed from the project, so the dialog is prefilled.
  assert.equal(j.client.name, 'Ayesha Fernando');
});

test('the client name is read out of the usual project names', () => {
  assert.equal(clientNameFromProject(newProject('o', { name: 'CV — Ayesha Fernando (Data Analyst)' })), 'Ayesha Fernando');
  assert.equal(clientNameFromProject(newProject('o', { name: 'CV — Nimal Perera' })), 'Nimal Perera');
  assert.equal(clientNameFromProject(newProject('o', { name: 'CV - Saman Silva' })), 'Saman Silva');
  assert.equal(clientNameFromProject(newProject('o', { name: 'Data Analyst · Acme' })), '', 'a project not named after a client gives nothing');
});

test('a project finds the request and questionnaire that point at it', () => {
  const p = project();
  const mine = newRequest({ id: 'r1', clientName: 'Ayesha Fernando', projectId: 'p1' });
  const someoneElse = newRequest({ id: 'r2', clientName: 'Other Person', projectId: 'p2' });
  const myIntake = newIntake({ id: 'i1', clientName: 'Ayesha Fernando', projectId: 'p1' });

  const j = findJourney(p, [someoneElse, mine], [myIntake]);
  assert.equal(j.request?.id, 'r1');
  assert.equal(j.intake?.id, 'i1');
});

test('a questionnaire reaches the project through its request, before it is linked directly', () => {
  const p = project();
  const request = newRequest({ id: 'r1', projectId: 'p1' });
  // Sent from the request, so it knows the request but not yet the project.
  const intake = newIntake({ id: 'i1', requestId: 'r1', projectId: null });
  const j = findJourney(p, [request], [intake]);
  assert.equal(j.intake?.id, 'i1', 'followed through the request');
});

test('each step reports where the client has got to', () => {
  const p = project();
  const waiting = newRequest({ id: 'r1', projectId: 'p1', designIds: ['aurora-ocean', 'meridian-navy'] });
  let j = findJourney(p, [waiting], []);
  assert.equal(j.templates.stage, 'waiting');
  assert.match(j.templates.detail, /2 templates shortlisted/);

  const chosen = {
    ...waiting,
    selection: { requestId: 'r1', designId: 'aurora-ocean', name: 'Ayesha', email: '', phone: '', notes: '', at: nowIso() },
  };
  j = findJourney(p, [chosen], []);
  assert.equal(j.templates.stage, 'done');
  assert.match(j.templates.detail, /Aurora/i);

  const started = newIntake({ id: 'i1', projectId: 'p1', status: 'in-progress', answers: { fields: { 'contact.fullName': 'Ayesha Fernando', 'target.titles': 'Data Analyst' }, groups: {} } });
  j = findJourney(p, [chosen], [started]);
  assert.equal(j.questionnaire.stage, 'working');
  assert.match(j.questionnaire.detail, /2 answered/);

  const submitted = { ...started, status: 'submitted' as const };
  j = findJourney(p, [chosen], [submitted]);
  assert.equal(j.questionnaire.stage, 'done');
  assert.equal(j.percent, 100, 'both steps finished');
});

test('whatever the client typed themselves wins over what the admin typed', () => {
  const request = newRequest({ clientName: 'A. Fernando', clientEmail: 'guess@example.com', clientPhone: '+94 11 000 0000' });
  const intake = newIntake({
    clientName: 'Ayesha F',
    answers: { fields: { 'contact.fullName': 'Ayesha Fernando', 'contact.email': 'ayesha@example.com', 'contact.phone': '+94 77 123 4567' }, groups: {} },
  });
  const d = clientDetails(request, intake);
  assert.equal(d.name, 'Ayesha Fernando');
  assert.equal(d.email, 'ayesha@example.com');
  assert.equal(d.phone, '+94 77 123 4567');

  // With nothing answered, the admin's details are used.
  const fallback = clientDetails(request, newIntake({ clientName: '', clientEmail: '', clientPhone: '' }));
  assert.equal(fallback.name, 'A. Fernando');
  assert.equal(fallback.email, 'guess@example.com');
});

test('the invitation names the client and carries the link', () => {
  assert.equal(inviteText('templates', 'Ayesha', 'https://x/abc'), 'Hi Ayesha, please choose your CV template here: https://x/abc');
  assert.match(inviteText('questionnaire', 'Ayesha', 'https://x/abc'), /save it and come back any time: https:\/\/x\/abc$/);
  assert.match(inviteText('templates', '', 'https://x/abc'), /^Hi there,/, 'an unknown name still reads properly');
});
