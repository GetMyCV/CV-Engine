import type { Project } from './types';
import type { Repo } from './store';
import { cloudEnabled } from './store';
import { DESIGN_COUNT, designById } from './designs';
import { PRIMARY_ADMIN } from './admin';
import { newRequest, requestLinkPath, requestLinkUrl, type TemplateRequest } from './requests';
import { INTAKE_STATUS, intakeLinkPath, intakeLinkUrl, newIntake, overallProgress, type Intake } from './questionnaire';
import { saveShortLink, shortUrl } from './short-links';

/**
 * What one client went through for one project.
 *
 * A project is the piece of work; a template request and a questionnaire are
 * the two things the client is asked to do. Both already point at the project
 * they belong to (`projectId`), so that single reference is the only link
 * kept — nothing has to be mirrored back onto the project and kept in step.
 *
 * This module reads that relationship in the other direction, so a project can
 * show its client's progress and send either link without leaving the page.
 */

export type Stage = 'none' | 'waiting' | 'working' | 'done';

export type JourneyStep = {
  stage: Stage;
  /** What has happened, in a few words. */
  label: string;
  /** The short link if there is one, otherwise the full link. */
  url: string;
  /** True when the address above is the short one. */
  short: boolean;
  detail: string;
};

export type ClientJourney = {
  request: TemplateRequest | null;
  intake: Intake | null;
  client: ClientDetails;
  templates: JourneyStep;
  questionnaire: JourneyStep;
  /** 0–100 across both steps, for a progress bar on the project. */
  percent: number;
};

export type ClientDetails = { name: string; email: string; phone: string };

/**
 * The client's details, taking the first answer given anywhere: what they
 * typed on the questionnaire beats what the admin typed when sending it.
 */
export function clientDetails(request: TemplateRequest | null, intake: Intake | null, project?: Project): ClientDetails {
  const answers = intake?.answers.fields ?? {};
  const first = (...values: (string | undefined)[]) => values.map((v) => (v ?? '').trim()).find(Boolean) ?? '';
  return {
    name: first(answers['contact.fullName'], intake?.clientName, request?.selection?.name, request?.clientName, project && clientNameFromProject(project)),
    email: first(answers['contact.email'], intake?.clientEmail, request?.selection?.email, request?.clientEmail),
    phone: first(answers['contact.phone'], answers['contact.whatsapp'], intake?.clientPhone, request?.selection?.phone, request?.clientPhone),
  };
}

/** "CV — Ayesha Fernando (Data Analyst)" → "Ayesha Fernando". */
export function clientNameFromProject(project: Project): string {
  const m = project.name.match(/^\s*CV\s*[—–-]\s*(.+?)\s*(?:\(.*\))?\s*$/i);
  return m ? m[1]!.trim() : '';
}

export function findJourney(project: Project, requests: TemplateRequest[], intakes: Intake[]): ClientJourney {
  const request = requests.find((r) => r.projectId === project.id) ?? null;
  const intake = intakes.find((i) => i.projectId === project.id) ?? (request ? (intakes.find((i) => i.requestId === request.id) ?? null) : null);
  const client = clientDetails(request, intake, project);

  const templates: JourneyStep = request
    ? request.selection
      ? {
          stage: 'done',
          label: 'Template chosen',
          detail: `${designById(request.selection.designId).name} · ${new Date(request.selection.at).toLocaleDateString()}`,
          url: linkFor(request),
          short: Boolean(request.code),
        }
      : {
          stage: 'waiting',
          label: 'Waiting for the client',
          detail: request.designIds.length ? `${request.designIds.length} templates shortlisted` : `all ${DESIGN_COUNT} designs`,
          url: linkFor(request),
          short: Boolean(request.code),
        }
    : { stage: 'none', label: 'Not sent yet', detail: 'Let the client pick the design their CV is built in.', url: '', short: false };

  const progress = intake ? overallProgress(intake.answers) : null;
  const questionnaire: JourneyStep = intake
    ? {
        stage: intake.status === 'submitted' || intake.status === 'used' ? 'done' : intake.status === 'in-progress' ? 'working' : 'waiting',
        label: INTAKE_STATUS[intake.status].label,
        detail: progress && progress.answered > 0 ? `${progress.answered} answered · ${progress.percent}%` : 'Nothing answered yet',
        url: intakeUrl(intake),
        short: Boolean(intake.code),
      }
    : { stage: 'none', label: 'Not sent yet', detail: 'Ask for everything the CV needs in one link.', url: '', short: false };

  const scored = (s: Stage) => (s === 'done' ? 1 : s === 'working' ? 0.5 : s === 'waiting' ? 0.15 : 0);
  return { request, intake, client, templates, questionnaire, percent: Math.round(((scored(templates.stage) + scored(questionnaire.stage)) / 2) * 100) };
}

const linkFor = (r: TemplateRequest) => (r.code ? shortUrl(r.code) : requestLinkUrl(r, PRIMARY_ADMIN));
const intakeUrl = (i: Intake) => (i.code ? shortUrl(i.code) : intakeLinkUrl(i, PRIMARY_ADMIN, i.clientPhone));

/* --------------------------------------------------------------- linking */

/**
 * Attaching work that already exists.
 *
 * A request or a questionnaire only reaches a project when the project
 * created it, or when a CV is started from a chosen template. Anything that
 * arrived on its own — a request the admin raised from the inbox, a
 * questionnaire sent before the project existed — had no way back to the
 * project it belongs to. These attach one to the other, and detach it again
 * when the wrong one is picked.
 *
 * Only `projectId` moves. Nothing is copied onto the project, so linking is
 * reversible and cannot leave two records disagreeing.
 */

/** Requests not yet attached to any project. */
export const unlinkedRequests = (requests: TemplateRequest[]) => requests.filter((r) => !r.projectId);

/** Questionnaires not yet attached to any project. */
export const unlinkedIntakes = (intakes: Intake[]) => intakes.filter((i) => !i.projectId);

/**
 * Candidates with the likeliest first.
 *
 * The admin usually links the client they are already looking at, so anything
 * naming that client is offered before the rest; within each group the newest
 * comes first, because a request made minutes ago is the one being linked.
 */
export function rankForProject<T extends { clientName: string; clientEmail: string; createdAt: string }>(
  project: Project,
  items: T[],
): T[] {
  const target = clientNameFromProject(project).toLowerCase().trim();
  const score = (item: T) => {
    const name = item.clientName.toLowerCase().trim();
    if (!target || !name) return 0;
    if (name === target) return 2;
    return name.includes(target) || target.includes(name) ? 1 : 0;
  };
  return [...items].sort((a, b) => score(b) - score(a) || b.createdAt.localeCompare(a.createdAt));
}

/**
 * Attaches a request to a project. A questionnaire raised from that same
 * request and still unattached comes with it, the way it does when a CV is
 * started from a chosen template: the two were always one client's work.
 */
export async function linkRequest(repo: Repo, request: TemplateRequest, project: Project, intakes: Intake[] = []): Promise<void> {
  await repo.saveRequest({ ...request, projectId: project.id });
  const intake = intakes.find((i) => i.requestId === request.id && !i.projectId);
  if (intake) await repo.saveIntake({ ...intake, projectId: project.id });
}

/**
 * Detaches a request. A questionnaire that was attached along with it is
 * detached too; one linked on its own is left where it is, because the admin
 * put it there deliberately.
 */
export async function unlinkRequest(repo: Repo, request: TemplateRequest, intakes: Intake[] = []): Promise<void> {
  const projectId = request.projectId;
  await repo.saveRequest({ ...request, projectId: null });
  const intake = intakes.find((i) => i.requestId === request.id && i.projectId === projectId);
  if (intake) await repo.saveIntake({ ...intake, projectId: null });
}

/**
 * Attaches a questionnaire to a project. A template request joined to it and
 * still unattached comes with it, the mirror of `linkRequest`: once the two
 * are paired they are one client's work whichever end the admin links.
 */
export async function linkIntake(repo: Repo, intake: Intake, project: Project, requests: TemplateRequest[] = []): Promise<void> {
  await repo.saveIntake({ ...intake, projectId: project.id });
  const request = requests.find((r) => r.id === intake.requestId && !r.projectId);
  if (request) await repo.saveRequest({ ...request, projectId: project.id });
}

/**
 * Detaches a questionnaire. A request that was attached along with it is
 * detached too; one linked on its own is left where it is, because the admin
 * put it there deliberately.
 */
export async function unlinkIntake(repo: Repo, intake: Intake, requests: TemplateRequest[] = []): Promise<void> {
  const projectId = intake.projectId;
  await repo.saveIntake({ ...intake, projectId: null });
  const request = requests.find((r) => r.id === intake.requestId && r.projectId === projectId);
  if (request) await repo.saveRequest({ ...request, projectId: null });
}

/* ----------------------------------------------- attaching from an inbox */

/**
 * Putting a request or a questionnaire that arrived on its own into a CV
 * project that already exists.
 *
 * The project page can already reach out and adopt one. This is the same move
 * from the other end, where the admin actually notices it: a row sitting in an
 * inbox with no project, next to the project it obviously belongs to.
 *
 * A project holds at most one of each, so the candidates are the projects not
 * already holding one of that kind. The others are still listed, with the
 * reason, because "it is already taken" is the answer the admin is looking
 * for as often as not.
 */

/** Either half of a client journey, so one picker serves both inboxes. */
export type Attachable = { kind: 'request'; value: TemplateRequest } | { kind: 'intake'; value: Intake };

export const attachableId = (what: Attachable) => what.value.id;
export const attachableProjectId = (what: Attachable) => what.value.projectId;

/** Why this project cannot take it, or null when it can. */
export function projectProblem(what: Attachable, project: Project, requests: TemplateRequest[] = [], intakes: Intake[] = []): string | null {
  if (what.value.projectId === project.id) return 'It is already in this project.';

  if (what.kind === 'request') {
    const taken = requests.find((r) => r.id !== what.value.id && r.projectId === project.id);
    if (taken) return `This project already has a template request${taken.clientName ? ` (${taken.clientName})` : ''}.`;
    // A questionnaire joined to this request would be dragged along, so it
    // must not collide either.
    const mine = intakes.find((i) => i.requestId === what.value.id && !i.projectId);
    const other = intakes.find((i) => i.id !== mine?.id && i.projectId === project.id);
    if (mine && other) return `This project already has a questionnaire${other.clientName ? ` (${other.clientName})` : ''}, and this request brings its own.`;
    return null;
  }

  const taken = intakes.find((i) => i.id !== what.value.id && i.projectId === project.id);
  if (taken) return `This project already has a questionnaire${taken.clientName ? ` (${taken.clientName})` : ''}.`;
  const mine = requests.find((r) => r.id === what.value.requestId && !r.projectId);
  const other = requests.find((r) => r.id !== mine?.id && r.projectId === project.id);
  if (mine && other) return `This project already has a template request${other.clientName ? ` (${other.clientName})` : ''}, and this questionnaire brings its own.`;
  return null;
}

/** The projects it could join. */
export const projectsFor = (what: Attachable, projects: Project[], requests: TemplateRequest[] = [], intakes: Intake[] = []) =>
  projects.filter((p) => !projectProblem(what, p, requests, intakes));

/**
 * Projects with the likeliest first: the one named after this client wins,
 * then a partial name match, then whatever was worked on most recently.
 * Archived projects always sink, because a finished job is rarely the answer.
 */
export function rankProjectsForClient(who: ClientDetails, projects: Project[]): Project[] {
  const name = who.name.trim().toLowerCase();
  const score = (p: Project) => {
    if (p.status === 'archived') return -1;
    if (!name) return 0;
    const from = clientNameFromProject(p).toLowerCase();
    if (from && from === name) return 3;
    const haystack = `${p.name} ${p.notes}`.toLowerCase();
    if (haystack.includes(name)) return 2;
    const first = name.split(' ')[0]!;
    return first.length > 2 && haystack.includes(first) ? 1 : 0;
  };
  return [...projects].sort((a, b) => score(b) - score(a) || b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Attaches it to the project, whichever half it is. Throws rather than make a
 * mess of a project that was filled while the inbox sat open.
 */
export async function attachToProject(repo: Repo, what: Attachable, project: Project, requests: TemplateRequest[] = [], intakes: Intake[] = []): Promise<void> {
  const problem = projectProblem(what, project, requests, intakes);
  if (problem) throw new Error(problem);
  if (what.kind === 'request') await linkRequest(repo, what.value, project, intakes);
  else await linkIntake(repo, what.value, project, requests);
}

/** Takes it back out, along with whatever it brought in. */
export async function detachFromProject(repo: Repo, what: Attachable, requests: TemplateRequest[] = [], intakes: Intake[] = []): Promise<void> {
  if (what.kind === 'request') await unlinkRequest(repo, what.value, intakes);
  else await unlinkIntake(repo, what.value, requests);
}

/* --------------------------------------------------------------- pairing */

/**
 * Joining a questionnaire and a template request that were sent separately.
 *
 * `intake.requestId` is the only thing that ties the two together, and it is
 * set only when the questionnaire is raised from the request. Send the two
 * links independently — the template from the requests inbox, the
 * questionnaire from its own — and they stay strangers for the whole job, even
 * though one client is answering both.
 *
 * Pairing sets that one reference, then fills in what each side is missing:
 * the project, if only one of them has one, and any contact detail the other
 * already knows. Nothing is overwritten, so pairing can never lose an answer
 * the client gave.
 */

/** Digits only, so 077 123 4567 and +94771234567 count as the same number. */
const digits = (phone: string) => phone.replace(/\D/g, '').replace(/^0+/, '').slice(-9);

/** Why these two cannot be joined, or null when they can. */
export function pairingProblem(intake: Intake, request: TemplateRequest, intakes: Intake[] = []): string | null {
  if (intake.requestId === request.id) return 'These are already linked.';
  if (intake.requestId) return 'This questionnaire is already linked to another template request.';
  const taken = intakes.find((i) => i.id !== intake.id && i.requestId === request.id);
  if (taken) return `That request already has a questionnaire${taken.clientName ? ` (${taken.clientName})` : ''}.`;
  if (intake.projectId && request.projectId && intake.projectId !== request.projectId) {
    return 'They belong to two different projects. Unlink one from its project first.';
  }
  return null;
}

/** Template requests this questionnaire could be joined to. */
export const pairableRequests = (intake: Intake, requests: TemplateRequest[], intakes: Intake[] = []) =>
  requests.filter((r) => !pairingProblem(intake, r, intakes));

/** Questionnaires this template request could be joined to. */
export const pairableIntakes = (request: TemplateRequest, intakes: Intake[] = []) =>
  intakes.filter((i) => !pairingProblem(i, request, intakes));

/**
 * Candidates with the likeliest first: the same email or phone number is near
 * proof, the same name is a good guess, and otherwise the newest comes first.
 */
export function rankForClient<T extends { clientName: string; clientEmail: string; clientPhone: string; createdAt: string }>(
  who: ClientDetails,
  items: T[],
): T[] {
  const email = who.email.trim().toLowerCase();
  const phone = digits(who.phone);
  const name = who.name.trim().toLowerCase();
  const score = (item: T) => {
    if (email && item.clientEmail.trim().toLowerCase() === email) return 3;
    if (phone && digits(item.clientPhone) === phone) return 3;
    const other = item.clientName.trim().toLowerCase();
    if (!name || !other) return 0;
    if (other === name) return 2;
    return other.includes(name) || name.includes(other) ? 1 : 0;
  };
  return [...items].sort((a, b) => score(b) - score(a) || b.createdAt.localeCompare(a.createdAt));
}

/** Fills a blank from the other side; a value already there always wins. */
const fill = (mine: string, theirs: string) => (mine.trim() ? mine : theirs);

/**
 * Joins the two. The questionnaire gains the reference; whichever side has a
 * project lends it to the other, and each fills the contact details the other
 * is missing. Throws when they cannot be joined, so a stale list cannot make
 * a silent mess.
 */
export async function pairIntakeWithRequest(repo: Repo, intake: Intake, request: TemplateRequest, intakes: Intake[] = []): Promise<void> {
  const problem = pairingProblem(intake, request, intakes);
  if (problem) throw new Error(problem);

  const projectId = intake.projectId ?? request.projectId ?? null;
  await repo.saveIntake({
    ...intake,
    requestId: request.id,
    projectId,
    clientName: fill(intake.clientName, request.clientName || request.selection?.name || ''),
    clientEmail: fill(intake.clientEmail, request.clientEmail || request.selection?.email || ''),
    clientPhone: fill(intake.clientPhone, request.clientPhone || request.selection?.phone || ''),
  });
  await repo.saveRequest({
    ...request,
    projectId,
    clientName: fill(request.clientName, intake.clientName),
    clientEmail: fill(request.clientEmail, intake.clientEmail),
    clientPhone: fill(request.clientPhone, intake.clientPhone),
  });
}

/**
 * Separates them again. Only the reference is dropped: the project and the
 * contact details each side now holds are real, and keeping them costs
 * nothing, while clearing them would throw away what the client told us.
 */
export async function unpairIntake(repo: Repo, intake: Intake): Promise<void> {
  await repo.saveIntake({ ...intake, requestId: null });
}

/* -------------------------------------------------------------- creating */

/**
 * Starts the template selection for this project and returns the saved
 * request. The short link is made in the same step, so what the admin copies
 * is always the short address.
 */
export async function startTemplateSelection(repo: Repo, project: Project, client: ClientDetails, message: string): Promise<TemplateRequest> {
  let request = newRequest({
    clientName: client.name,
    clientEmail: client.email,
    clientPhone: client.phone,
    message,
    projectId: project.id,
  });
  request = { ...request, code: await shortenQuietly(requestLinkPath(request, PRIMARY_ADMIN), 'templates', client.name) };
  return repo.saveRequest(request);
}

/** The same for the questionnaire, linked to this project (and its request). */
export async function startQuestionnaire(repo: Repo, project: Project, client: ClientDetails, message: string, requestId: string | null = null): Promise<Intake> {
  let intake = newIntake({
    clientName: client.name,
    clientEmail: client.email,
    clientPhone: client.phone,
    message,
    projectId: project.id,
    requestId,
  });
  intake = { ...intake, code: await shortenQuietly(intakeLinkPath(intake, PRIMARY_ADMIN, client.phone), 'questionnaire', client.name) };
  return repo.saveIntake(intake);
}

/**
 * A short link is a convenience, never a reason to fail: without the database
 * the full link still works, so a failure here just means no code.
 */
async function shortenQuietly(path: string, kind: 'questionnaire' | 'templates', label: string): Promise<string | null> {
  if (!cloudEnabled) return null;
  try {
    return await saveShortLink(path, { kind, label });
  } catch {
    return null;
  }
}

/** The WhatsApp message that goes with each link. */
export function inviteText(step: 'templates' | 'questionnaire', firstName: string, url: string) {
  const hi = `Hi ${firstName || 'there'}`;
  return step === 'templates'
    ? `${hi}, please choose your CV template here: ${url}`
    : `${hi}, please fill in your CV questionnaire here — you can save it and come back any time: ${url}`;
}
