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

/** Attaches a questionnaire to a project on its own. */
export async function linkIntake(repo: Repo, intake: Intake, project: Project): Promise<void> {
  await repo.saveIntake({ ...intake, projectId: project.id });
}

/** Detaches a questionnaire, leaving its request where it is. */
export async function unlinkIntake(repo: Repo, intake: Intake): Promise<void> {
  await repo.saveIntake({ ...intake, projectId: null });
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
