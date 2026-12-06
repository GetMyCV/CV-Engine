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
