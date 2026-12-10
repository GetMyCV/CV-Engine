import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clientDetails,
  clientNameFromProject,
  findJourney,
  inviteText,
  attachToProject,
  detachFromProject,
  linkIntake,
  projectProblem,
  projectsFor,
  rankProjectsForClient,
  linkRequest,
  rankForProject,
  unlinkIntake,
  unlinkRequest,
  unlinkedIntakes,
  unlinkedRequests,
  pairIntakeWithRequest,
  pairableIntakes,
  pairableRequests,
  pairingProblem,
  rankForClient,
  unpairIntake,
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

/* ---------------------------------------------------------------- pairing */

/**
 * A template link and a questionnaire link sent separately to one client used
 * to stay strangers: intake.requestId is set only when the questionnaire is
 * raised from the request. These cover joining them after the fact.
 */

test('two unattached records can be joined', () => {
  assert.equal(pairingProblem(newIntake({ id: 'i1' }), newRequest({ id: 'r1' })), null);
});

test('what cannot be joined says why', () => {
  const already = newIntake({ id: 'i1', requestId: 'r-other' });
  assert.match(pairingProblem(already, newRequest({ id: 'r1' }))!, /already linked to another/);

  const self = newIntake({ id: 'i1', requestId: 'r1' });
  assert.match(pairingProblem(self, newRequest({ id: 'r1' }))!, /already linked/);

  // One questionnaire per request.
  const taken = newIntake({ id: 'i2', requestId: 'r1', clientName: 'Nimal Perera' });
  assert.match(pairingProblem(newIntake({ id: 'i1' }), newRequest({ id: 'r1' }), [taken])!, /already has a questionnaire \(Nimal Perera\)/);

  // Two different projects would have to lose one.
  const mine = newIntake({ id: 'i1', projectId: 'p1' });
  assert.match(pairingProblem(mine, newRequest({ id: 'r1', projectId: 'p2' }))!, /two different projects/);
  // The same project on both sides is no obstacle.
  assert.equal(pairingProblem(mine, newRequest({ id: 'r1', projectId: 'p1' })), null);
});

test('only joinable records are offered, both ways', () => {
  const intake = newIntake({ id: 'i1' });
  const free = newRequest({ id: 'r1' });
  const taken = newRequest({ id: 'r2' });
  const other = newIntake({ id: 'i2', requestId: 'r2' });
  assert.deepEqual(pairableRequests(intake, [free, taken], [intake, other]).map((r) => r.id), ['r1']);
  assert.deepEqual(pairableIntakes(free, [intake, other]).map((i) => i.id), ['i1']);
});

test('the same email or phone is offered before a name, and a name before the rest', () => {
  const who = { name: 'Ayesha Fernando', email: 'ayesha@example.com', phone: '077 123 4567' };
  const items = [
    newRequest({ id: 'stranger', clientName: 'Someone Else', createdAt: '2026-01-01T00:00:00.000Z' }),
    newRequest({ id: 'byName', clientName: 'Ayesha Fernando', createdAt: '2026-01-01T00:00:00.000Z' }),
    newRequest({ id: 'byPhone', clientName: '', clientPhone: '+94771234567', createdAt: '2026-01-01T00:00:00.000Z' }),
  ];
  // The phone matches even though it is written differently.
  assert.deepEqual(rankForClient(who, items).map((r) => r.id), ['byPhone', 'byName', 'stranger']);
});

test('joining them sets the reference and fills each side blanks', async () => {
  const { repo, saved } = fakeRepo();
  // The questionnaire knows the email; the request knows the phone and project.
  const intake = newIntake({ id: 'i1', clientName: 'Ayesha Fernando', clientEmail: 'ayesha@example.com', clientPhone: '' });
  const request = newRequest({ id: 'r1', clientName: '', clientEmail: '', clientPhone: '0771234567', projectId: 'p1' });

  await pairIntakeWithRequest(repo, intake, request);

  const savedIntake = saved.intakes[0]!;
  const savedRequest = saved.requests[0]!;
  assert.equal(savedIntake.requestId, 'r1');
  assert.equal(savedIntake.projectId, 'p1', 'the project is lent to the side without one');
  assert.equal(savedIntake.clientPhone, '0771234567', 'the blank phone is filled from the request');
  assert.equal(savedRequest.clientEmail, 'ayesha@example.com', 'and the blank email from the questionnaire');
  assert.equal(savedRequest.clientName, 'Ayesha Fernando');
  assert.equal(savedRequest.projectId, 'p1');
});

test('a value already there is never overwritten', async () => {
  const { repo, saved } = fakeRepo();
  // The client typed their own address on the questionnaire; the admin typed a
  // different one when sending the template link. The client's wins.
  const intake = newIntake({ id: 'i1', clientEmail: 'real@example.com' });
  const request = newRequest({ id: 'r1', clientEmail: 'typo@example.com' });

  await pairIntakeWithRequest(repo, intake, request);

  assert.equal(saved.intakes[0]!.clientEmail, 'real@example.com');
  assert.equal(saved.requests[0]!.clientEmail, 'typo@example.com', 'each side keeps what it had');
});

test('joining refuses rather than making a mess', async () => {
  const { repo, saved } = fakeRepo();
  const intake = newIntake({ id: 'i1', projectId: 'p1' });
  const request = newRequest({ id: 'r1', projectId: 'p2' });
  await assert.rejects(() => pairIntakeWithRequest(repo, intake, request), /two different projects/);
  assert.equal(saved.intakes.length + saved.requests.length, 0, 'nothing was written');
});

test('the project sees both once they are joined', () => {
  const p = project();
  // The request reached the project; the questionnaire only knows the request.
  const request = newRequest({ id: 'r1', projectId: 'p1' });
  const intake = newIntake({ id: 'i1', requestId: 'r1', projectId: null });
  const j = findJourney(p, [request], [intake]);
  assert.equal(j.request?.id, 'r1');
  assert.equal(j.intake?.id, 'i1');
});

test('separating them keeps what each side learned', async () => {
  const { repo, saved } = fakeRepo();
  const intake = newIntake({ id: 'i1', requestId: 'r1', projectId: 'p1', clientPhone: '0771234567' });

  await unpairIntake(repo, intake);

  const after = saved.intakes[0]!;
  assert.equal(after.requestId, null);
  assert.equal(after.projectId, 'p1', 'the project link is its own thing');
  assert.equal(after.clientPhone, '0771234567', 'and the details stay');
  assert.equal(saved.requests.length, 0, 'the request is untouched');
});

test('once joined, the request follows its questionnaire onto the project', async () => {
  const { repo, saved } = fakeRepo();
  const intake = newIntake({ id: 'i1', requestId: 'r1' });
  const joined = newRequest({ id: 'r1' });
  const stranger = newRequest({ id: 'r2' });

  await linkIntake(repo, intake, project(), [joined, stranger]);
  assert.deepEqual(saved.intakes.map((i) => [i.id, i.projectId]), [['i1', 'p1']]);
  assert.deepEqual(saved.requests.map((r) => [r.id, r.projectId]), [['r1', 'p1']], 'only the one it is joined to');

  await unlinkIntake(repo, { ...intake, projectId: 'p1' }, [{ ...joined, projectId: 'p1' }]);
  assert.equal(saved.intakes[1]!.projectId, null);
  assert.equal(saved.requests[1]!.projectId, null, 'and it comes back off together');
});

test('a request already on another project is left where it is', async () => {
  const { repo, saved } = fakeRepo();
  const intake = newIntake({ id: 'i1', requestId: 'r1', projectId: 'p1' });
  const elsewhere = newRequest({ id: 'r1', projectId: 'p9' });

  await linkIntake(repo, newIntake({ id: 'i1', requestId: 'r1' }), project(), [elsewhere]);
  assert.equal(saved.requests.length, 0, 'linking never moves it');

  await unlinkIntake(repo, intake, [elsewhere]);
  assert.equal(saved.requests.length, 0, 'and unlinking never moves it');
});

/* ----------------------------------------------- attaching from an inbox */

const other = (init: Parameters<typeof newProject>[1] = {}) => newProject('owner-1', { id: 'p2', name: 'CV — Nimal Perera', ...init });

test('a project that already has one of a kind cannot take another', () => {
  const p = project();
  const mine = newRequest({ id: 'r1' });
  const sitting = newRequest({ id: 'r2', projectId: 'p1', clientName: 'Someone Else' });

  assert.equal(projectProblem({ kind: 'request', value: mine }, p, [mine, sitting], []), 'This project already has a template request (Someone Else).');
  assert.equal(projectProblem({ kind: 'request', value: mine }, p, [mine], []), null, 'and it is free when nothing sits there');

  const intake = newIntake({ id: 'i1' });
  const sittingIntake = newIntake({ id: 'i2', projectId: 'p1' });
  assert.match(String(projectProblem({ kind: 'intake', value: intake }, p, [], [intake, sittingIntake])), /already has a questionnaire/);
});

test('where it already is says so rather than offering a pointless move', () => {
  const p = project();
  const mine = newRequest({ id: 'r1', projectId: 'p1' });
  assert.equal(projectProblem({ kind: 'request', value: mine }, p, [mine], []), 'It is already in this project.');
});

test('what it would drag in has to fit too', () => {
  const p = project();
  const request = newRequest({ id: 'r1' });
  // Joined to the request, and so moving with it.
  const joined = newIntake({ id: 'i1', requestId: 'r1' });
  const sitting = newIntake({ id: 'i2', projectId: 'p1', clientName: 'Someone Else' });

  assert.match(
    String(projectProblem({ kind: 'request', value: request }, p, [request], [joined, sitting])),
    /already has a questionnaire \(Someone Else\), and this request brings its own/,
  );
  assert.equal(projectProblem({ kind: 'request', value: request }, p, [request], [joined]), null, 'but it fits when the project is empty');
});

test('only the projects that can take it are offered', () => {
  const free = project();
  const full = other();
  const request = newRequest({ id: 'r1' });
  const sitting = newRequest({ id: 'r2', projectId: 'p2' });
  assert.deepEqual(projectsFor({ kind: 'request', value: request }, [free, full], [request, sitting], []).map((p) => p.id), ['p1']);
});

test('the project named after the client comes first, and archived ones last', () => {
  const named = project(); // "CV — Ayesha Fernando (Data Analyst)"
  const mentions = other({ id: 'p3', name: 'Untitled project', notes: 'Ayesha asked for a second version' });
  const stale = other({ id: 'p4', name: 'CV — Someone Else', updatedAt: '2030-01-01T00:00:00.000Z' });
  const archived = other({ id: 'p5', name: 'CV — Ayesha Fernando', status: 'archived' });

  const order = rankProjectsForClient({ name: 'Ayesha Fernando', email: '', phone: '' }, [stale, archived, mentions, named]).map((p) => p.id);
  assert.deepEqual(order, ['p1', 'p3', 'p4', 'p5']);
});

test('attaching from an inbox brings the joined half along', async () => {
  const { repo, saved } = fakeRepo();
  const request = newRequest({ id: 'r1' });
  const joined = newIntake({ id: 'i1', requestId: 'r1' });

  await attachToProject(repo, { kind: 'request', value: request }, project(), [request], [joined]);
  assert.deepEqual(saved.requests.map((r) => [r.id, r.projectId]), [['r1', 'p1']]);
  assert.deepEqual(saved.intakes.map((i) => [i.id, i.projectId]), [['i1', 'p1']]);

  await detachFromProject(repo, { kind: 'request', value: { ...request, projectId: 'p1' } }, [], [{ ...joined, projectId: 'p1' }]);
  assert.equal(saved.requests[1]!.projectId, null);
  assert.equal(saved.intakes[1]!.projectId, null);
});

test('attaching refuses a project that filled up while the inbox sat open', async () => {
  const { repo, saved } = fakeRepo();
  const request = newRequest({ id: 'r1' });
  const sitting = newRequest({ id: 'r2', projectId: 'p1' });
  await assert.rejects(
    () => attachToProject(repo, { kind: 'request', value: request }, project(), [request, sitting], []),
    /already has a template request/,
  );
  assert.equal(saved.requests.length + saved.intakes.length, 0, 'nothing was written');
});
