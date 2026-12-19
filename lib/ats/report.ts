/**
 * ATS score reports: the analysis turned into something you can hand over.
 *
 * `analyzeCv` already says everything about one CV, and the editor's panel
 * shows it live while you work. What it does not do is produce a document —
 * the thing attached to an email, printed for a client, or put beside the CVs
 * in a project's ZIP, with a date on it and a record of where the score
 * started.
 *
 * A report covers one CV or several from the same project, and comes in two
 * readings of the same analysis:
 *
 *  - client   — the score, what it means, and the fixes in plain words, with
 *               nothing a client should not be reading.
 *  - internal — every check including the ones that passed, the weights, and
 *               the full keyword table: what you work from before a redraft.
 *
 * Nothing here renders anything. It works out what a report says; the sheet
 * component draws it and the print window turns it into a PDF.
 */
import { analyzeCv, type AtsCheck, type AtsReport, type CheckCategory, type CheckStatus } from './index';
import { extractKeywords } from './keywords';
import { fullName, normalizeCv } from '../cv-model';
import type { AtsScoreEntry, CvData, DocumentRecord, Project, Region } from '../types';
import { nowIso } from '../utils';

export type Audience = 'client' | 'internal';

/**
 * The paper a report is made for.
 *
 * A4 is the full report. A5 is half the sheet, and the point of it is that one
 * CV lands on one page — so it is not the A4 page shrunk (that puts the body
 * text near 7pt) but a shorter report: the score, where it comes from, the
 * keywords and what to fix. The bands that explain and reassure are A4's.
 */
export type Paper = 'A4' | 'A5';

export const PAPERS: { id: Paper; label: string; hint: string; width: number; height: number }[] = [
  { id: 'A4', label: 'A4', hint: 'The full report: everything, including what each category means.', width: 794, height: 1123 },
  { id: 'A5', label: 'A5', hint: 'A short summary per CV: score, categories, keywords and what to fix. One sheet unless there is a lot to fix.', width: 559, height: 794 },
];

export const paperById = (id: Paper) => PAPERS.find((p) => p.id === id)!;

/**
 * Nothing is cut to make A5 fit.
 *
 * A typical CV lands on one sheet because A5 leaves out the bands that explain
 * and reassure rather than because the findings are trimmed. A CV with a dozen
 * things wrong runs onto a second sheet, which is the honest outcome — the
 * alternative is a report that looks clean by hiding what it found. Every band
 * and every item refuses to split, so a second sheet starts between two
 * findings and never through the middle of one.
 */

export const AUDIENCES: { id: Audience; label: string; hint: string }[] = [
  { id: 'client', label: 'For the client', hint: 'Score, what it means and the fixes in plain words. No weights, no internal notes.' },
  { id: 'internal', label: 'For us', hint: 'Every check including the passes, the weights behind the score, and the full keyword table.' },
];

/* ------------------------------------------------------------ scoring */

/** How one category of checks did, so the report can show where a CV is weak. */
export type CategoryScore = {
  category: CheckCategory;
  /** Weight earned and weight available; `percent` is the two divided. */
  earned: number;
  possible: number;
  percent: number;
  failed: number;
  warned: number;
};

/** A warn is half credit, which is how the overall score already treats it. */
const credit = (status: CheckStatus) => (status === 'pass' ? 1 : status === 'warn' ? 0.5 : 0);

/**
 * Per-category scores, in the order the checks themselves came in so the
 * report reads in the same order as the editor's panel.
 *
 * Info checks carry no weight and are left out: a category made only of them
 * would otherwise show as 0% and read as a failure.
 */
export function categoryScores(checks: AtsCheck[]): CategoryScore[] {
  const order: CheckCategory[] = [];
  const by = new Map<CheckCategory, AtsCheck[]>();
  for (const c of checks) {
    if (!by.has(c.category)) {
      by.set(c.category, []);
      order.push(c.category);
    }
    by.get(c.category)!.push(c);
  }
  return order
    .map((category) => {
      const all = by.get(category)!.filter((c) => c.weight > 0);
      const possible = all.reduce((n, c) => n + c.weight, 0);
      const earned = all.reduce((n, c) => n + c.weight * credit(c.status), 0);
      return {
        category,
        earned: Math.round(earned * 10) / 10,
        possible,
        percent: possible ? Math.round((earned / possible) * 100) : 100,
        failed: all.filter((c) => c.status === 'fail').length,
        warned: all.filter((c) => c.status === 'warn').length,
      };
    })
    .filter((c) => c.possible > 0);
}

/**
 * What to fix, worst first: fails before warnings, and within each the check
 * that costs the most score. This is the part a client reads.
 */
export const priorityChecks = (checks: AtsCheck[]) =>
  checks
    .filter((c) => c.status === 'fail' || c.status === 'warn')
    .sort((a, b) => (a.status === b.status ? b.weight - a.weight : a.status === 'fail' ? -1 : 1));

/** The heaviest checks that passed — worth saying out loud in a client report. */
export const strengths = (checks: AtsCheck[]) =>
  checks
    .filter((c) => c.status === 'pass' && c.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 6);

/** Which checks appear at all. A client has no use for an info note about weights. */
export const visibleChecks = (checks: AtsCheck[], audience: Audience) =>
  audience === 'internal' ? checks : checks.filter((c) => c.status !== 'info');

/* ------------------------------------------------------------ history */

const MAX_HISTORY = 24;

export const historyOf = (cv: CvData): AtsScoreEntry[] => (Array.isArray(cv.atsHistory) ? cv.atsHistory : []);

export type Trend = {
  first: AtsScoreEntry | null;
  previous: AtsScoreEntry | null;
  /** Points gained since the first recorded run, or null when this is the first. */
  delta: number | null;
};

/**
 * Where the score came from.
 *
 * `delta` compares against the first run rather than the previous one: the
 * number worth showing a client is what the CV gained overall, not what moved
 * since the last save.
 */
export function trendOf(history: AtsScoreEntry[], current: number): Trend {
  if (!history.length) return { first: null, previous: null, delta: null };
  const first = history[0];
  const previous = history[history.length - 1];
  return { first, previous, delta: current - first.score };
}

/**
 * The CV with this run recorded against it.
 *
 * A run that would repeat the score already stored for today is dropped — a
 * report generated three times in an afternoon is one data point, not three,
 * and a history full of identical rows hides the shape of the real change.
 */
export function recordScore(cv: CvData, score: number, grade: AtsReport['grade'], at: string = nowIso()): CvData {
  const history = historyOf(cv);
  const last = history[history.length - 1];
  const sameDay = last && last.at.slice(0, 10) === at.slice(0, 10);
  if (last && last.score === score && sameDay) return cv;
  const next = sameDay && last.score !== score ? [...history.slice(0, -1), { at, score, grade }] : [...history, { at, score, grade }];
  return { ...cv, atsHistory: next.slice(-MAX_HISTORY) };
}

/* ------------------------------------------------------------ building */

/** One CV's section of a report. */
/** How many checks landed in each state, for the tiles at the top of a report. */
export type Counts = { passed: number; warned: number; failed: number };

export type CvReport = {
  docId: string;
  title: string;
  person: string;
  /** The job this CV is aimed at: its own headline, else the project's target. */
  role: string;
  report: AtsReport;
  categories: CategoryScore[];
  priorities: AtsCheck[];
  strengths: AtsCheck[];
  checks: AtsCheck[];
  counts: Counts;
  history: AtsScoreEntry[];
  trend: Trend;
};

/** Counted over the weighted checks: an info note is not a pass. */
export const countsOf = (checks: AtsCheck[]): Counts => {
  const real = checks.filter((c) => c.weight > 0);
  return {
    passed: real.filter((c) => c.status === 'pass').length,
    warned: real.filter((c) => c.status === 'warn').length,
    failed: real.filter((c) => c.status === 'fail').length,
  };
};

export type ReportBundle = {
  /** When the report was generated, which is printed on it. */
  at: string;
  audience: Audience;
  project: { name: string; targetRole: string; company: string; region: Region };
  cvs: CvReport[];
  /** Across the CVs in this report; equal to the single score when there is one. */
  average: number;
  best: CvReport | null;
  worst: CvReport | null;
  /** The keywords the job description asks for, when there is one to read. */
  keywords: string[];
};

export const isCv = (doc: DocumentRecord) => doc.kind === 'cv';

/** Only CVs can be scored; a letter has no sections to check. */
export const reportable = (docs: DocumentRecord[]) => docs.filter(isCv);

export function buildCvReport(doc: DocumentRecord, project: Project | null, audience: Audience): CvReport {
  const cv = normalizeCv(doc.data as Partial<CvData>);
  const report = analyzeCv(cv, {
    region: project?.region,
    jobDescription: project?.jobDescription,
    targetRole: project?.targetRole,
  });
  const checks = visibleChecks(report.checks, audience);
  const history = historyOf(cv);
  return {
    docId: doc.id,
    title: doc.title,
    person: fullName(cv.personal),
    role: cv.personal.headline?.trim() || project?.targetRole?.trim() || '',
    report,
    categories: categoryScores(report.checks),
    priorities: priorityChecks(checks),
    strengths: strengths(report.checks),
    checks,
    counts: countsOf(report.checks),
    history,
    trend: trendOf(history, report.score),
  };
}

/** A report over one CV or several, all from the same project. */
export function buildReport(docs: DocumentRecord[], project: Project | null, audience: Audience, at: string = nowIso()): ReportBundle {
  const cvs = reportable(docs).map((d) => buildCvReport(d, project, audience));
  const scores = cvs.map((c) => c.report.score);
  const sorted = [...cvs].sort((a, b) => b.report.score - a.report.score);
  return {
    at,
    audience,
    project: {
      name: project?.name ?? '',
      targetRole: project?.targetRole ?? '',
      company: project?.company ?? '',
      region: project?.region ?? 'international',
    },
    cvs,
    average: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0,
    best: sorted[0] ?? null,
    worst: sorted.length > 1 ? sorted[sorted.length - 1] : null,
    keywords: project?.jobDescription ? extractKeywords(project.jobDescription, 20) : [],
  };
}

/* ------------------------------------------------------------- output */

const GRADE_NOTE: Record<AtsReport['grade'], string> = {
  Excellent: 'This CV parses cleanly and reads well. Nothing here is holding it back.',
  Good: 'This CV will get through screening. The points below would make it stronger.',
  'Needs work': 'Parts of this CV will be read wrongly or missed. The points below matter.',
  Poor: 'This CV is likely to be rejected before a person sees it. Start with the points below.',
};

export const gradeNote = (grade: AtsReport['grade']) => GRADE_NOTE[grade];

/**
 * What each category is actually looking at.
 *
 * A client handed a number asks what was measured, and "Structure & sections
 * 100%" does not answer it. One line each, in the words a person would use
 * rather than the checklist's.
 */
export const CATEGORY_NOTES: Record<CheckCategory, string> = {
  'Contact & header': 'Whether a machine can find the name, email, phone and links, and whether the address suits the country applied to.',
  'Structure & sections': 'Whether the sections are the ones screening software expects, headed the way it expects to find them.',
  'Content quality': 'Whether the bullets say what was achieved, open on a verb, and carry figures rather than duties.',
  'Length & format': 'Whether the page count, dates and layout survive being read by software rather than a person.',
  'Keywords & targeting': 'How much of the advert’s own language the CV already uses, and whether the headline matches the job title.',
  'Region rules': 'Rules that change by country — a photo and date of birth are expected in some places and a reason to reject in others.',
};

const date = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** The same report as plain text, which is what goes in the project's ZIP. */
export function reportText(bundle: ReportBundle): string {
  const out: string[] = [];
  const rule = (ch = '=') => ch.repeat(64);

  out.push('ATS SCORE REPORT', rule());
  if (bundle.project.name) out.push(`Project:   ${bundle.project.name}`);
  if (bundle.project.targetRole) out.push(`Target:    ${bundle.project.targetRole}`);
  if (bundle.project.company) out.push(`Employer:  ${bundle.project.company}`);
  out.push(`Generated: ${date(bundle.at)}`);
  out.push(`Audience:  ${bundle.audience === 'client' ? 'client copy' : 'internal copy'}`);
  out.push('');

  if (bundle.cvs.length > 1) {
    out.push('SUMMARY', rule('-'));
    for (const cv of bundle.cvs) out.push(`${String(cv.report.score).padStart(3)}  ${cv.report.grade.padEnd(11)}  ${cv.title}`);
    out.push(`${String(bundle.average).padStart(3)}  average across ${bundle.cvs.length} CVs`);
    out.push('');
  }

  for (const cv of bundle.cvs) {
    out.push(cv.title.toUpperCase(), rule('-'));
    if (cv.person) out.push(`${cv.person}${cv.role ? ` — ${cv.role}` : ''}`);
    out.push(`Score: ${cv.report.score}/100 (${cv.report.grade})`);
    if (cv.trend.delta !== null && cv.trend.first) {
      const sign = cv.trend.delta >= 0 ? '+' : '';
      out.push(`Since ${date(cv.trend.first.at)}: ${sign}${cv.trend.delta} (was ${cv.trend.first.score})`);
    }
    out.push(gradeNote(cv.report.grade));
    out.push('');

    out.push('By category');
    for (const c of cv.categories) out.push(`  ${String(c.percent).padStart(3)}%  ${c.category}`);
    out.push('');

    if (cv.priorities.length) {
      out.push('What to fix, most important first');
      for (const c of cv.priorities) {
        out.push(`  [${c.status === 'fail' ? 'FIX' : 'IMPROVE'}] ${c.label}`);
        out.push(`         ${c.detail}`);
      }
      out.push('');
    } else {
      out.push('Nothing is holding this CV back.', '');
    }

    if (bundle.audience === 'client' && cv.strengths.length) {
      out.push('Already working');
      for (const c of cv.strengths) out.push(`  - ${c.label}`);
      out.push('');
    }

    if (bundle.keywords.length) {
      out.push(`Keywords from the job description (${cv.report.keywords.percent}% matched)`);
      out.push(`  Found:   ${cv.report.keywords.matched.join(', ') || '—'}`);
      out.push(`  Missing: ${cv.report.keywords.missing.join(', ') || '—'}`);
      out.push('');
    }

    if (bundle.audience === 'internal') {
      out.push('Every check');
      for (const c of cv.checks) {
        out.push(`  ${c.status.toUpperCase().padEnd(5)} w${c.weight}  ${c.label}`);
      }
      out.push('');
      out.push(
        `Stats: ${cv.report.stats.words} words, ${cv.report.stats.bullets} bullets, ` +
          `${cv.report.stats.quantified} quantified, ${cv.report.stats.actionVerbs} action verbs, ` +
          `${cv.report.stats.estimatedPages} page(s)`,
      );
      out.push('');
      if (cv.history.length > 1) {
        out.push('Score history');
        for (const h of cv.history) out.push(`  ${date(h.at)}  ${String(h.score).padStart(3)}  ${h.grade}`);
        out.push('');
      }
    }
  }

  return out.join('\n');
}
