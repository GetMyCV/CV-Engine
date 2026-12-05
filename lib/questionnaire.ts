import type { DesignCategory } from './designs';
import { nowIso, uid } from './utils';

/**
 * The client intake questionnaire.
 *
 * The administrator sends a client one link. The client fills the questionnaire
 * in their own time — every change is kept in their browser, and "Save" pushes
 * the answers to the database so the admin watches them arrive live. The client
 * can come back to the same link, change anything, and press "Send" when done.
 *
 * Everything about the questionnaire — the client form, the admin viewer, the
 * plain-text export and the automatic CV draft — is derived from PARTS below,
 * so the wording lives in exactly one place. The numbers in `q` are the
 * question numbers of the WhatsApp questionnaire clients already know.
 */

export type IntakeFieldKind = 'text' | 'textarea' | 'select' | 'month' | 'email' | 'tel' | 'url' | 'toggle';

export type IntakeField = {
  /** Stable storage key. Never rename: saved answers are keyed by it. */
  id: string;
  /** Question number in the printed questionnaire, when it has one. */
  q?: number;
  label: string;
  hint?: string;
  kind: IntakeFieldKind;
  options?: string[];
  placeholder?: string;
  required?: boolean;
  /** Spans the full width of the two-column grid. */
  wide?: boolean;
};

/** A section the client can add more than one of (jobs, degrees, projects…). */
export type IntakeGroup = {
  id: string;
  title: string;
  /** Used in buttons: "Add another job". */
  singular: string;
  intro?: string;
  fields: IntakeField[];
  max: number;
  /** Label for the entry when it has no title yet. */
  blank: string;
};

export type IntakePart = {
  id: string;
  /** "PART 1" … as the client knows it. */
  number: number;
  icon: string;
  title: string;
  intro?: string;
  fields: IntakeField[];
  groups: IntakeGroup[];
};

const LEVELS = ['', 'Intern', 'Entry level', 'Executive', 'Senior', 'Manager', 'Head of department / Director'];
const EMPLOYMENT = ['', 'Full-time', 'Part-time', 'Internship', 'Industrial training', 'Contract', 'Freelance', 'Volunteer'];

export const PARTS: IntakePart[] = [
  {
    id: 'target',
    number: 1,
    icon: '🎯',
    title: 'Your target job',
    intro: 'This is the most important part — your whole CV is tuned to the jobs you name here.',
    fields: [
      { id: 'target.titles', q: 1, label: 'Which job title(s) are you applying for?', hint: 'Most important first, e.g. “Software Engineer, Backend Developer”.', kind: 'textarea', required: true, wide: true },
      { id: 'target.level', q: 2, label: 'What level are you aiming for?', kind: 'select', options: LEVELS },
      { id: 'target.industries', q: 3, label: 'Which industries do you prefer?', kind: 'text', placeholder: 'e.g. Fintech, apparel, healthcare' },
      { id: 'target.adverts', q: 4, label: 'The job advert(s) you want to apply for', hint: 'Paste the link or the full advert text. This is what helps your CV pass ATS filters the most — one advert is enough to start.', kind: 'textarea', wide: true },
    ],
    groups: [],
  },
  {
    id: 'contact',
    number: 2,
    icon: '👤',
    title: 'Contact details',
    fields: [
      { id: 'contact.fullName', q: 5, label: 'Full name', hint: 'Exactly as it should appear on your CV.', kind: 'text', required: true },
      { id: 'contact.phone', q: 6, label: 'Mobile number', kind: 'tel', required: true, placeholder: '+94 77 123 4567' },
      { id: 'contact.whatsapp', q: 6, label: 'WhatsApp number', hint: 'Only if it is different from the number above.', kind: 'tel' },
      { id: 'contact.email', q: 7, label: 'Professional email address', hint: 'e.g. firstname.lastname@gmail.com', kind: 'email', required: true },
      { id: 'contact.city', q: 8, label: 'City you live in', kind: 'text', required: true },
      { id: 'contact.district', q: 8, label: 'District', kind: 'text', placeholder: 'e.g. Gampaha' },
      { id: 'contact.mobility', q: 9, label: 'Are you open to relocating, working in Colombo, or working abroad?', kind: 'textarea', wide: true },
      { id: 'contact.linkedin', q: 10, label: 'LinkedIn profile link', kind: 'url', placeholder: 'linkedin.com/in/…' },
      { id: 'contact.portfolio', q: 11, label: 'GitHub / portfolio / website link', hint: 'If you have one.', kind: 'url' },
      { id: 'contact.availability', q: 12, label: 'When can you start, and do you have a notice period?', kind: 'textarea', wide: true },
    ],
    groups: [],
  },
  {
    id: 'experience',
    number: 3,
    icon: '💼',
    title: 'Work experience',
    intro: 'Start with your current or most recent job. Internships and industrial training count — add them too.',
    fields: [
      { id: 'experience.none', label: 'I have no work experience yet (student / fresh graduate)', kind: 'toggle', wide: true },
      { id: 'experience.gaps', q: 20, label: 'Any gaps of 6+ months between jobs or studies?', hint: 'If yes, what were you doing? (studying, caring for family, freelancing, job hunting — all fine.)', kind: 'textarea', wide: true },
    ],
    groups: [
      {
        id: 'experience',
        title: 'Jobs, internships and training',
        singular: 'job',
        blank: 'Job',
        max: 12,
        fields: [
          { id: 'title', q: 13, label: 'Job title', kind: 'text' },
          { id: 'employer', q: 13, label: 'Company name', kind: 'text' },
          { id: 'city', q: 13, label: 'City', kind: 'text' },
          { id: 'type', q: 15, label: 'Type', kind: 'select', options: EMPLOYMENT },
          { id: 'start', q: 14, label: 'Started', kind: 'month' },
          { id: 'end', q: 14, label: 'Ended', kind: 'month' },
          { id: 'current', q: 14, label: 'I still work here', kind: 'toggle' },
          { id: 'responsibilities', q: 16, label: 'Your 4–6 main responsibilities', hint: 'One per line. Short notes are fine — we turn them into proper CV bullets.', kind: 'textarea', wide: true },
          {
            id: 'achievements',
            q: 17,
            label: 'What did you achieve here?',
            hint: 'Numbers make your CV much stronger — estimates like “about 50” are fine. How many customers, users or team members did you handle? How much sales, budget or cost was involved or saved? How much time did you save? How many projects, reports, events or campaigns did you finish? What improved, and by how much?',
            kind: 'textarea',
            wide: true,
          },
          { id: 'tools', q: 18, label: 'Software and tools you used', hint: 'e.g. Excel, SAP, Jira, Power BI, QuickBooks', kind: 'textarea', wide: true },
          { id: 'recognition', q: 19, label: 'Promotions, awards, or anyone you led or trained?', kind: 'textarea', wide: true },
        ],
      },
    ],
  },
  {
    id: 'education',
    number: 4,
    icon: '🎓',
    title: 'Education',
    fields: [
      { id: 'education.school', q: 25, label: 'School, years attended, and A/L stream & results', hint: 'Only if you want them on your CV. Usually worth including for students and fresh graduates.', kind: 'textarea', wide: true },
      { id: 'education.postgrad', q: 26, label: 'Postgraduate study or professional qualification', hint: 'CIMA, CIM, BCS, ACCA, CMA, Masters… completed or in progress. Write “No” if none.', kind: 'textarea', wide: true },
    ],
    groups: [
      {
        id: 'education',
        title: 'Degrees and diplomas',
        singular: 'qualification',
        blank: 'Qualification',
        max: 8,
        fields: [
          { id: 'degree', q: 21, label: 'Degree / diploma name', kind: 'text' },
          { id: 'institution', q: 21, label: 'University or institute', kind: 'text' },
          { id: 'faculty', q: 21, label: 'Faculty / department', kind: 'text' },
          { id: 'city', q: 21, label: 'City', kind: 'text' },
          { id: 'start', q: 22, label: 'Started', kind: 'month' },
          { id: 'end', q: 22, label: 'Finished / expected', kind: 'month' },
          { id: 'current', q: 22, label: 'Still studying', kind: 'toggle' },
          { id: 'grade', q: 23, label: 'GPA or class', kind: 'text', placeholder: 'e.g. 3.42 / Second Upper' },
          { id: 'modules', q: 24, label: 'Most relevant subjects or modules for the jobs you want', kind: 'textarea', wide: true },
        ],
      },
    ],
  },
  {
    id: 'projects',
    number: 5,
    icon: '🛠️',
    title: 'Projects & research',
    intro: 'University, personal or work projects. These matter a lot if you are a student or changing career.',
    fields: [
      { id: 'projects.research', q: 33, label: 'Research or thesis', hint: 'Title, supervisor, current status and the main finding.', kind: 'textarea', wide: true },
    ],
    groups: [
      {
        id: 'projects',
        title: 'Projects',
        singular: 'project',
        blank: 'Project',
        max: 10,
        fields: [
          { id: 'name', q: 27, label: 'Project name', kind: 'text' },
          { id: 'dates', q: 27, label: 'Dates', kind: 'text', placeholder: 'e.g. Jan 2024 – Jun 2024' },
          { id: 'team', q: 28, label: 'Team size', kind: 'text', placeholder: 'e.g. 4 members' },
          { id: 'role', q: 28, label: 'Your role', kind: 'text' },
          { id: 'contribution', q: 29, label: 'What did you personally do or build?', kind: 'textarea', wide: true },
          { id: 'tech', q: 30, label: 'Technologies or tools used', kind: 'textarea', wide: true },
          { id: 'result', q: 31, label: 'The result', hint: 'e.g. accuracy, number of users, time saved, grade, client feedback.', kind: 'textarea', wide: true },
          { id: 'link', q: 32, label: 'GitHub, live demo or video link', kind: 'url', wide: true },
        ],
      },
    ],
  },
  {
    id: 'skills',
    number: 6,
    icon: '⭐',
    title: 'Skills & certificates',
    fields: [
      { id: 'skills.technical', q: 34, label: 'Technical skills, software and tools you can use confidently', hint: 'One per line, or separated by commas.', kind: 'textarea', required: true, wide: true },
      { id: 'skills.soft', q: 35, label: 'Soft skills you can give an example for', hint: 'Leadership, presentations, teamwork, negotiation… we only use the ones you can back up.', kind: 'textarea', wide: true },
      { id: 'skills.remove', q: 36, label: 'Any skill on your LinkedIn or old CV you want removed?', kind: 'text', wide: true },
      { id: 'skills.courses', q: 38, label: 'Short courses or workshops', hint: 'Coursera, Udemy, LinkedIn Learning, NIBM, IJSE… name and year.', kind: 'textarea', wide: true },
      { id: 'skills.languages', q: 39, label: 'Languages and your level in each', hint: 'One per line, e.g. “English — Fluent”, “Sinhala — Native”, “Tamil — Basic”.', kind: 'textarea', wide: true },
      { id: 'skills.englishTest', q: 39, label: 'IELTS or other English test result', kind: 'text', wide: true },
    ],
    groups: [
      {
        id: 'certifications',
        title: 'Certificates',
        singular: 'certificate',
        blank: 'Certificate',
        max: 15,
        fields: [
          { id: 'name', q: 37, label: 'Certificate name', kind: 'text' },
          { id: 'issuer', q: 37, label: 'Issuing organisation', kind: 'text' },
          { id: 'date', q: 37, label: 'Month / year', kind: 'month' },
          { id: 'link', q: 37, label: 'Verification link', kind: 'url', wide: true },
        ],
      },
    ],
  },
  {
    id: 'activities',
    number: 7,
    icon: '🏆',
    title: 'Activities & achievements',
    fields: [
      { id: 'activities.volunteering', q: 40, label: 'Clubs, societies, sports, volunteering or event organising', hint: 'Your role, the organisation and the year — one per line.', kind: 'textarea', wide: true },
      { id: 'activities.awards', q: 41, label: 'Awards, scholarships, competitions or hackathons', hint: 'Name, year and result — one per line.', kind: 'textarea', wide: true },
      { id: 'activities.memberships', q: 42, label: 'Professional memberships', hint: 'CSSL, BCS, IESL, CIM, CA Sri Lanka…', kind: 'textarea', wide: true },
      { id: 'activities.publications', q: 43, label: 'Publications or conference papers', kind: 'textarea', wide: true },
    ],
    groups: [],
  },
  {
    id: 'referees',
    number: 8,
    icon: '📇',
    title: 'Referees',
    intro: 'Two referees who are not related to you — a lecturer, supervisor or manager. Please make sure they have agreed to be contacted.',
    fields: [],
    groups: [
      {
        id: 'referees',
        title: 'Referees',
        singular: 'referee',
        blank: 'Referee',
        max: 4,
        fields: [
          { id: 'name', q: 44, label: 'Name', kind: 'text' },
          { id: 'position', q: 44, label: 'Job title', kind: 'text' },
          { id: 'organization', q: 44, label: 'Organisation', kind: 'text' },
          { id: 'phone', q: 44, label: 'Phone number', kind: 'tel' },
          { id: 'email', q: 44, label: 'Email', kind: 'email' },
          { id: 'relationship', label: 'How do they know you?', kind: 'text', placeholder: 'e.g. Final-year project supervisor' },
        ],
      },
    ],
  },
  {
    id: 'finish',
    number: 9,
    icon: '📄',
    title: 'Your current CV & anything else',
    fields: [
      { id: 'finish.currentCv', label: 'Your current CV', hint: 'Paste a Google Drive / Dropbox link, or write “I will send it on WhatsApp”.', kind: 'textarea', wide: true },
      { id: 'finish.notes', label: 'Anything else we should know?', hint: 'Deadlines, a colour you like, something you would rather leave off the CV…', kind: 'textarea', wide: true },
    ],
    groups: [],
  },
];

export const ALL_FIELDS: IntakeField[] = PARTS.flatMap((p) => p.fields);
export const ALL_GROUPS: IntakeGroup[] = PARTS.flatMap((p) => p.groups);
export const partById = (id: string) => PARTS.find((p) => p.id === id);
export const groupById = (id: string) => ALL_GROUPS.find((g) => g.id === id);
/** Highest question number shown to clients (44). */
export const QUESTION_COUNT = Math.max(
  ...[...ALL_FIELDS, ...ALL_GROUPS.flatMap((g) => g.fields)].map((f) => f.q ?? 0),
);

/* ------------------------------------------------------------------ model */

export type IntakeEntry = { id: string; values: Record<string, string> };
export type IntakeAnswers = {
  fields: Record<string, string>;
  groups: Record<string, IntakeEntry[]>;
};

export type IntakeStatus = 'sent' | 'in-progress' | 'submitted' | 'used';

export const INTAKE_STATUS: Record<IntakeStatus, { label: string; className: string }> = {
  sent: { label: 'Link sent', className: 'bg-slate-100 text-slate-600' },
  'in-progress': { label: 'Client is filling it', className: 'bg-amber-100 text-amber-800' },
  submitted: { label: 'Answers received', className: 'bg-emerald-100 text-emerald-700' },
  used: { label: 'CV started', className: 'bg-blue-100 text-blue-700' },
};

export type Intake = {
  id: string;
  /** Secret in the client link. Proves the client may read and write this row. */
  secret: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  /** Greeting shown at the top of the client's questionnaire. */
  message: string;
  /** Template request this questionnaire belongs to, if any. */
  requestId: string | null;
  /** Short-link code, so the client gets /CV-Engine/<code> instead of the long URL. */
  code: string | null;
  status: IntakeStatus;
  answers: IntakeAnswers;
  createdAt: string;
  updatedAt: string;
  /** When the client last saved (cloud or local). */
  savedAt: string | null;
  submittedAt: string | null;
  /** CV project generated from these answers. */
  projectId: string | null;
};

export const emptyAnswers = (): IntakeAnswers => ({ fields: {}, groups: {} });

export const newEntry = (): IntakeEntry => ({ id: uid('e_'), values: {} });

export function newIntake(init: Partial<Intake> = {}): Intake {
  const now = nowIso();
  return {
    id: uid(),
    secret: makeSecret(),
    clientName: '',
    clientEmail: '',
    clientPhone: '',
    message: DEFAULT_INTAKE_MESSAGE,
    requestId: null,
    code: null,
    status: 'sent',
    answers: emptyAnswers(),
    createdAt: now,
    updatedAt: now,
    savedAt: null,
    submittedAt: null,
    projectId: null,
    ...init,
  };
}

export const DEFAULT_INTAKE_MESSAGE =
  'Thank you for choosing us for your CV. To write a professional, ATS-friendly CV and cover letter for you, please answer the questions below.\n\nShort answers are perfectly fine. If something does not apply to you, just write “No”. Please add numbers wherever you can — even estimates like “about 50” or “20+” make your CV much stronger. You can fill this in parts: press Save and come back to the same link any time.';

/** 32 hex characters from the platform CSPRNG. */
export function makeSecret(): string {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.padEnd(32, '0').slice(0, 32);
}

/** Repairs answers loaded from storage so the form never sees undefined. */
export function normalizeAnswers(raw: unknown): IntakeAnswers {
  const a = (raw ?? {}) as Partial<IntakeAnswers>;
  const fields: Record<string, string> = {};
  const known = new Set(ALL_FIELDS.map((f) => f.id));
  for (const [k, v] of Object.entries(a.fields ?? {})) if (known.has(k) && typeof v === 'string') fields[k] = v.slice(0, 20_000);
  const groups: Record<string, IntakeEntry[]> = {};
  for (const g of ALL_GROUPS) {
    const rows = Array.isArray(a.groups?.[g.id]) ? a.groups![g.id]! : [];
    const keys = new Set(g.fields.map((f) => f.id));
    groups[g.id] = rows.slice(0, g.max).map((row) => {
      const values: Record<string, string> = {};
      for (const [k, v] of Object.entries((row as IntakeEntry)?.values ?? {})) if (keys.has(k) && typeof v === 'string') values[k] = v.slice(0, 20_000);
      return { id: typeof (row as IntakeEntry)?.id === 'string' ? (row as IntakeEntry).id : uid('e_'), values };
    });
  }
  return { fields, groups };
}

/**
 * The name to greet someone by. Sri Lankan clients often give a title, and
 * "Hi Miss" or "Hi Mr" reads worse than no greeting at all — so titles and
 * initials are stepped over to reach the actual given name.
 */
const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'prof', 'rev', 'eng', 'er', 'hon', 'sir', 'madam', 'master']);

export function firstName(full: string): string {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  for (const part of parts) {
    const bare = part.replace(/[.,]/g, '').toLowerCase();
    if (!bare || TITLES.has(bare)) continue;
    // Skip initials such as "W." or "A.A." and reach the spelled-out name.
    if (bare.length < 2) continue;
    return part.replace(/[.,]$/, '');
  }
  return parts[0]?.replace(/[.,]$/, '') ?? '';
}

/* --------------------------------------------------------------- progress */

const hasValue = (v?: string) => Boolean(v && v.trim() && v.trim().toLowerCase() !== 'n/a');
export const entryIsEmpty = (e: IntakeEntry, g: IntakeGroup) => !g.fields.some((f) => f.kind !== 'toggle' && hasValue(e.values[f.id]));

/** A label for one entry of a repeatable group, e.g. "Intern — Acme (Pvt) Ltd". */
export function entryTitle(e: IntakeEntry, g: IntakeGroup, index: number): string {
  const pick = (...ids: string[]) => ids.map((i) => e.values[i]?.trim()).filter(Boolean);
  const parts =
    g.id === 'experience' ? pick('title', 'employer') : g.id === 'education' ? pick('degree', 'institution') : g.id === 'referees' ? pick('name', 'organization') : pick('name', 'issuer');
  return parts.join(' — ') || `${g.blank} ${index + 1}`;
}

export type PartProgress = { answered: number; total: number; required: number; requiredDone: number; done: boolean };

export function partProgress(part: IntakePart, a: IntakeAnswers): PartProgress {
  let answered = 0;
  let total = 0;
  let required = 0;
  let requiredDone = 0;
  for (const f of part.fields) {
    if (f.kind === 'toggle') continue;
    total++;
    const ok = hasValue(a.fields[f.id]);
    if (ok) answered++;
    if (f.required) {
      required++;
      if (ok) requiredDone++;
    }
  }
  for (const g of part.groups) {
    const rows = (a.groups[g.id] ?? []).filter((e) => !entryIsEmpty(e, g));
    total++;
    if (rows.length) answered++;
  }
  return { answered, total, required, requiredDone, done: total > 0 && answered === total };
}

export function overallProgress(a: IntakeAnswers) {
  const each = PARTS.map((p) => partProgress(p, a));
  const answered = each.reduce((n, p) => n + p.answered, 0);
  const total = each.reduce((n, p) => n + p.total, 0);
  const required = each.reduce((n, p) => n + p.required, 0);
  const requiredDone = each.reduce((n, p) => n + p.requiredDone, 0);
  return { answered, total, required, requiredDone, percent: total ? Math.round((answered / total) * 100) : 0, ready: required === requiredDone };
}

/** The required questions that are still blank, as "Part 2 · Full name". */
export function missingRequired(a: IntakeAnswers): { part: IntakePart; field: IntakeField }[] {
  const out: { part: IntakePart; field: IntakeField }[] = [];
  for (const part of PARTS) for (const f of part.fields) if (f.required && !hasValue(a.fields[f.id])) out.push({ part, field: f });
  return out;
}

/* ------------------------------------------------------------ text export */

const isOn = (v?: string) => /^(1|true|yes|on)$/i.test((v ?? '').trim());

/**
 * Every answered question as plain text. Used for the admin's email copy, for
 * WhatsApp, and as the body of the notes on the generated CV project.
 */
export function answersToText(a: IntakeAnswers, header: string[] = []): string {
  const out: string[] = [...header];
  if (out.length) out.push('');
  const indent = (v: string, pad: string) => (v.includes('\n') ? `\n${pad}${v.split('\n').join(`\n${pad}`)}` : v);
  for (const part of PARTS) {
    const block: string[] = [];
    for (const field of part.fields) {
      const v = (a.fields[field.id] ?? '').trim();
      if (!v) continue;
      if (field.kind === 'toggle') {
        if (isOn(v)) block.push(`- ${field.label}: yes`);
        continue;
      }
      block.push(`- ${field.q ? `${field.q}. ` : ''}${field.label}: ${indent(v, '    ')}`);
    }
    for (const g of part.groups) {
      (a.groups[g.id] ?? []).filter((e) => !entryIsEmpty(e, g)).forEach((e, i) => {
        block.push(`- ${g.blank} ${i + 1}: ${entryTitle(e, g, i)}`);
        for (const field of g.fields) {
          const v = (e.values[field.id] ?? '').trim();
          if (!v || (field.kind === 'toggle' && !isOn(v))) continue;
          block.push(`    ${field.label}: ${field.kind === 'toggle' ? 'yes' : indent(v, '      ')}`);
        }
      });
    }
    if (block.length) out.push(`PART ${part.number}: ${part.title.toUpperCase()}`, ...block, '');
  }
  return out.join('\n').trim();
}

/* --------------------------------------------------------------- encoding */

const b64urlEncode = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64urlDecode = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/** What the questionnaire link carries. The secret lets the client save online. */
export type IntakeLink = { id: string; secret: string; name: string; message: string; admin: string; whatsapp: string };

export function encodeIntakeLink(i: Intake, adminEmail: string, adminWhatsapp = ''): string {
  return b64urlEncode(JSON.stringify({ v: 1, i: i.id, s: i.secret, n: i.clientName, m: i.message, a: adminEmail, w: adminWhatsapp }));
}

export function decodeIntakeLink(token: string): IntakeLink | null {
  try {
    const j = JSON.parse(b64urlDecode(token));
    if (j?.v !== 1 || typeof j.i !== 'string' || typeof j.s !== 'string') return null;
    return { id: str(j.i, 64), secret: str(j.s, 64), name: str(j.n, 120), message: str(j.m, 2000), admin: str(j.a, 200), whatsapp: str(j.w, 40) };
  } catch {
    return null;
  }
}

export const ANSWERS_PREFIX = 'CVQ1.';

/** A paste-able code carrying every answer, for when the database is unreachable. */
export function encodeAnswers(id: string, name: string, a: IntakeAnswers): string {
  return ANSWERS_PREFIX + b64urlEncode(JSON.stringify({ v: 1, i: id, n: name, a, at: nowIso() }));
}

export function decodeAnswers(code: string): { id: string; name: string; answers: IntakeAnswers; at: string } | null {
  try {
    const raw = code.trim();
    const token = raw.includes(ANSWERS_PREFIX) ? raw.slice(raw.indexOf(ANSWERS_PREFIX) + ANSWERS_PREFIX.length).split(/[\s&#"']/)[0]! : raw;
    const j = JSON.parse(b64urlDecode(token));
    if (j?.v !== 1 || typeof j.i !== 'string') return null;
    return { id: str(j.i, 64), name: str(j.n, 120), answers: normalizeAnswers(j.a), at: str(j.at, 40) || nowIso() };
  } catch {
    return null;
  }
}

/** Absolute URL of a page in this app, including the deployment's base path. */
export function appUrl(path: string) {
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
  return `${typeof window !== 'undefined' ? window.location.origin : ''}${base}${path}`;
}

/** The questionnaire path on its own, which is what a short link points at. */
export const intakeLinkPath = (i: Intake, adminEmail: string, adminWhatsapp = '') => `/questionnaire/?q=${encodeIntakeLink(i, adminEmail, adminWhatsapp)}`;

export const intakeLinkUrl = (i: Intake, adminEmail: string, adminWhatsapp = '') => appUrl(intakeLinkPath(i, adminEmail, adminWhatsapp));

/** Where the client's answers live in their own browser, so nothing is lost. */
export const draftKey = (id: string) => `cv-engine/intake/${id}`;

export type IntakeCategoryHint = DesignCategory | 'all';
