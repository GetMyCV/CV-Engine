/**
 * Claude over a whole CV, one piece of writing at a time.
 *
 * The editor already asks Claude to rewrite the summary and one job's bullets.
 * That leaves most of a CV untouched: the degree, the projects, the awards,
 * the volunteering, every custom section. Asking for the whole document back
 * in one answer would be worse, not better — a single long reply is where a
 * model quietly drops a date or merges two jobs, and there is no way to accept
 * half of it.
 *
 * So a CV is broken into **units**: one piece of writing each, with the facts
 * around it for context. Each is rewritten on its own, shown next to what it
 * replaces, and applied only if it is ticked. Nothing here calls the network
 * or touches React, so what gets written back to a CV can be tested exactly.
 */
import type { CvData, SectionKey } from '../types';
import { sectionTitle } from '../cv-model';

/** How a unit's text is laid out, which decides how Claude is asked to return it. */
export type UnitShape = 'bullets' | 'prose';

export type Unit = {
  /** `section:itemId:field` — stable across a re-read of the same CV. */
  id: string;
  section: SectionKey;
  /** What this is, in the review list: "Senior Data Analyst, Dialog Axiata". */
  label: string;
  shape: UnitShape;
  /** The writing as it stands. Bullets are one per line. */
  text: string;
  /** The role or title this writing belongs to, so the rewrite keeps its tense and subject. */
  context?: string;
  /** A current role is written in the present tense, a past one in the past. */
  current?: boolean;
};

const lines = (xs: string[]) => xs.map((b) => b.trim()).filter(Boolean).join('\n');
const has = (s: string | undefined) => Boolean(s && s.trim());

/**
 * Every piece of writing in this CV worth improving, in the order it is read.
 *
 * Only prose: dates, employers, institutions, skill names and contact details
 * are facts, and a model that rewrites a fact has broken the CV rather than
 * improved it.
 */
export function optimizableUnits(cv: CvData): Unit[] {
  const out: Unit[] = [];
  const add = (u: Unit) => {
    if (has(u.text)) out.push(u);
  };

  add({ id: 'summary::text', section: 'summary', label: sectionTitle(cv, 'summary'), shape: 'prose', text: cv.summary });

  for (const x of cv.experience) {
    const where = [x.title, x.employer].filter(Boolean).join(', ') || 'Untitled role';
    add({ id: `experience:${x.id}:description`, section: 'experience', label: `${where} — intro line`, shape: 'prose', text: x.description, context: where, current: x.current });
    add({ id: `experience:${x.id}:bullets`, section: 'experience', label: where, shape: 'bullets', text: lines(x.bullets), context: where, current: x.current });
  }

  for (const x of cv.education) {
    const where = [x.degree, x.institution].filter(Boolean).join(', ') || 'Untitled course';
    add({ id: `education:${x.id}:bullets`, section: 'education', label: where, shape: 'bullets', text: lines(x.bullets), context: where });
  }

  for (const x of cv.projects) {
    const where = [x.name, x.role].filter(Boolean).join(' — ') || 'Untitled project';
    add({ id: `projects:${x.id}:description`, section: 'projects', label: where, shape: 'prose', text: x.description, context: where });
  }

  for (const x of cv.awards) {
    const where = [x.title, x.issuer].filter(Boolean).join(', ') || 'Untitled award';
    add({ id: `awards:${x.id}:description`, section: 'awards', label: where, shape: 'prose', text: x.description, context: where });
  }

  for (const x of cv.volunteering) {
    const where = [x.role, x.organization].filter(Boolean).join(', ') || 'Untitled role';
    add({ id: `volunteering:${x.id}:description`, section: 'volunteering', label: where, shape: 'prose', text: x.description, context: where, current: x.current });
  }

  for (const s of cv.custom) {
    const key = `custom:${s.id}` as SectionKey;
    for (const e of s.entries) {
      const where = [e.title, e.subtitle].filter(Boolean).join(', ') || s.heading || 'Entry';
      add({ id: `custom:${s.id}:${e.id}`, section: key, label: where, shape: 'prose', text: e.description, context: where });
    }
  }

  return out;
}

/** The units belonging to one section, for the button that sits in its header. */
export const unitsIn = (cv: CvData, section: SectionKey) => optimizableUnits(cv).filter((u) => u.section === section);

/** The sections Claude has anything to work on, in CV order. */
export function optimizableSections(cv: CvData): SectionKey[] {
  const seen: SectionKey[] = [];
  for (const u of optimizableUnits(cv)) if (!seen.includes(u.section)) seen.push(u.section);
  return seen;
}

/**
 * Tidies what came back before it is shown.
 *
 * Models like to re-add the bullet characters they were asked to leave off,
 * and to wrap an answer in quotes. Neither is a reason to reject a rewrite,
 * and both look like damage once they are in the CV.
 */
export function cleanResult(text: string, shape: UnitShape): string {
  const stripped = text
    .replace(/^```[a-z]*\n?|```$/g, '')
    .trim()
    .replace(/^["“](.*)["”]$/s, '$1');
  if (shape === 'prose') return stripped.replace(/\s*\n\s*\n\s*/g, '\n\n').trim();
  return stripped
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•▪·–—]|\d+[.)])\s+/, '').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Writes one rewrite back into the CV, leaving everything else untouched.
 *
 * An id that no longer matches anything — the entry was deleted while Claude
 * was thinking — returns the CV unchanged rather than guessing where it went.
 */
export function applyUnit(cv: CvData, id: string, text: string): CvData {
  const [section, itemId, field] = id.split(':');
  const body = text.trim();
  if (!body) return cv;
  const asBullets = () => body.split('\n').map((l) => l.trim()).filter(Boolean);

  switch (section) {
    case 'summary':
      return { ...cv, summary: body };
    case 'experience':
      return {
        ...cv,
        experience: cv.experience.map((x) => (x.id !== itemId ? x : field === 'bullets' ? { ...x, bullets: asBullets() } : { ...x, description: body })),
      };
    case 'education':
      return { ...cv, education: cv.education.map((x) => (x.id !== itemId ? x : { ...x, bullets: asBullets() })) };
    case 'projects':
      return { ...cv, projects: cv.projects.map((x) => (x.id !== itemId ? x : { ...x, description: body })) };
    case 'awards':
      return { ...cv, awards: cv.awards.map((x) => (x.id !== itemId ? x : { ...x, description: body })) };
    case 'volunteering':
      return { ...cv, volunteering: cv.volunteering.map((x) => (x.id !== itemId ? x : { ...x, description: body })) };
    case 'custom':
      return {
        ...cv,
        custom: cv.custom.map((s) => (s.id !== itemId ? s : { ...s, entries: s.entries.map((e) => (e.id !== field ? e : { ...e, description: body })) })),
      };
    default:
      return cv;
  }
}

/** Applies several at once, so one accepted batch is one entry in the history. */
export const applyUnits = (cv: CvData, results: { id: string; text: string }[]) => results.reduce((acc, r) => applyUnit(acc, r.id, r.text), cv);

/** True when a rewrite is worth showing: a model that returns the input has done nothing. */
export const isChange = (before: string, after: string) => before.trim() !== after.trim() && after.trim().length > 0;
