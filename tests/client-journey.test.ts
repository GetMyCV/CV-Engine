import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clientDetails,
  clientNameFromProject,
  findJourney,
  inviteText,
  linkIntake,
  linkRequest,
  rankForProject,
  unlinkIntake,
  unlinkRequest,
  unlinkedIntakes,
  unlinkedRequests,
} from '../lib/client-journey';
import type { Repo } from '../lib/store';
import type { Intake } from '../lib/questionnaire';
import type { TemplateRequest } from '../lib/requests';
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

/* ---------------------------------------------------------------- linking */

/**
 * A request or questionnaire raised outside a project — from the inbox, or
 * before the project existed — used to have no way back to it. These cover
 * attaching one, and undoing it.
 */

/** Records what was saved, which is all these functions are supposed to do. */
function fakeRepo() {
  const saved: { requests: TemplateRequest[]; intakes: Intake[] } = { requests: [], intakes: [] };
  const repo = {
    saveRequest: async (r: TemplateRequest) => {
      saved.requests.push(r);
      return r;
    },
    saveIntake: async (i: Intake) => {
      saved.intakes.push(i);
      return i;
    },
  } as unknown as Repo;
  return { repo, saved };
}

test('only what is attached to nothing is offered', () => {
  const free = newRequest({ id: 'r1' });
  const taken = newRequest({ id: 'r2', projectId: 'p9' });
  assert.deepEqual(unlinkedRequests([free, taken]).map((r) => r.id), ['r1']);

  const freeIntake = newIntake({ id: 'i1' });
  const takenIntake = newIntake({ id: 'i2', projectId: 'p9' });
  assert.deepEqual(unlinkedIntakes([freeIntake, takenIntake]).map((i) => i.id), ['i1']);
});

test('the client this project is named after is offered first', () => {
  const older = nowIso();
  const items = [
    newRequest({ id: 'other', clientName: 'Nimal Perera', createdAt: older }),
    newRequest({ id: 'match', clientName: 'Ayesha Fernando', createdAt: older }),
    newRequest({ id: 'partial', clientName: 'Ayesha', createdAt: older }),
  ];
  assert.deepEqual(rankForProject(project(), items).map((r) => r.id), ['match', 'partial', 'other']);
});

test('with no name to go on, the newest comes first', () => {
  const items = [
    newRequest({ id: 'old', clientName: '', createdAt: '2026-01-01T00:00:00.000Z' }),
    newRequest({ id: 'new', clientName: '', createdAt: '2026-06-01T00:00:00.000Z' }),
  ];
  assert.deepEqual(rankForProject(newProject('o', { name: 'Untitled' }), items).map((r) => r.id), ['new', 'old']);
});

test('linking a request points it at the project and brings its questionnaire', async () => {
  const { repo, saved } = fakeRepo();
  const request = newRequest({ id: 'r1', clientName: 'Ayesha Fernando' });
  // Sent from that request before any project existed.
  const intake = newIntake({ id: 'i1', requestId: 'r1' });
  const stranger = newIntake({ id: 'i2', requestId: 'r-other' });

  await linkRequest(repo, request, project(), [intake, stranger]);

  assert.deepEqual(saved.requests.map((r) => [r.id, r.projectId]), [['r1', 'p1']]);
  assert.deepEqual(saved.intakes.map((i) => [i.id, i.projectId]), [['i1', 'p1']], 'only its own questionnaire comes along');
  // The project can now find both.
  const j = findJourney(project(), [{ ...request, projectId: 'p1' }], [{ ...intake, projectId: 'p1' }]);
  assert.equal(j.request?.id, 'r1');
  assert.equal(j.intake?.id, 'i1');
});

test('a questionnaire already attached elsewhere is left alone', async () => {
  const { repo, saved } = fakeRepo();
  const request = newRequest({ id: 'r1' });
  const intake = newIntake({ id: 'i1', requestId: 'r1', projectId: 'p-other' });

  await linkRequest(repo, request, project(), [intake]);

  assert.equal(saved.intakes.length, 0, 'it belongs to another project and is not moved');
});

test('unlinking a request releases the questionnaire that came with it', async () => {
  const { repo, saved } = fakeRepo();
  const request = newRequest({ id: 'r1', projectId: 'p1' });
  const together = newIntake({ id: 'i1', requestId: 'r1', projectId: 'p1' });
  const separate = newIntake({ id: 'i2', requestId: 'r1', projectId: 'p2' });

  await unlinkRequest(repo, request, [together, separate]);

  assert.deepEqual(saved.requests.map((r) => [r.id, r.projectId]), [['r1', null]]);
  assert.deepEqual(saved.intakes.map((i) => [i.id, i.projectId]), [['i1', null]], 'the one on another project stays there');
});

test('a questionnaire links and unlinks on its own, leaving its request alone', async () => {
  const { repo, saved } = fakeRepo();
  const intake = newIntake({ id: 'i1', requestId: 'r1' });

  await linkIntake(repo, intake, project());
  assert.deepEqual(saved.intakes.map((i) => [i.id, i.projectId]), [['i1', 'p1']]);
  assert.equal(saved.requests.length, 0, 'the request is untouched');

  await unlinkIntake(repo, { ...intake, projectId: 'p1' });
  assert.equal(saved.intakes[1]!.projectId, null);
  assert.equal(saved.intakes[1]!.requestId, 'r1', 'it still knows which request it came from');
});

test('linking changes nothing but the one reference', async () => {
  const { repo, saved } = fakeRepo();
  const request = newRequest({ id: 'r1', clientName: 'Ayesha Fernando', status: 'selected', message: 'Pick one' });

  await linkRequest(repo, request, project(), []);

  const after = saved.requests[0]!;
  assert.deepEqual({ ...after, projectId: null }, request, 'status, message and the rest are untouched');
});
