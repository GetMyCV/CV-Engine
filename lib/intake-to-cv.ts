import type { CvData, CvLanguage, Region, SkillItem, YearMonth } from './types';
import {
  emptyCv,
  newAward,
  newCertification,
  newCourse,
  newEducation,
  newExperience,
  newLanguage,
  newMembership,
  newProject as newCvProject,
  newPublication,
  newReference,
  newSkillGroup,
  newVolunteering,
} from './cv-model';
import { ALL_GROUPS, INTAKE_STATUS, answersToText, entryIsEmpty, type Intake, type IntakeAnswers, type IntakeEntry, type IntakeGroup } from './questionnaire';

/**
 * Turns questionnaire answers into a first CV draft and into plain text.
 *
 * The draft is a starting point, not the finished CV: every field the client
 * answered lands in the right CV section with dates parsed and bullets split,
 * so the administrator edits and tightens the wording instead of typing it in.
 */

/* ------------------------------------------------------------- small tools */

const clean = (v?: string) => (v ?? '').trim();
const isNo = (v?: string) => /^(no|none|n\/a|na|nil|-)\.?$/i.test(clean(v));
const has = (v?: string) => Boolean(clean(v)) && !isNo(v);

/** Splits a free-text answer into lines, dropping bullet characters. */
export function lines(v?: string): string[] {
  return clean(v)
    .split(/\r?\n|(?:^|\s)[•·‣▪]\s*/g)
    .map((l) => l.replace(/^\s*(?:[-*•·‣▪]|\d+[.)])\s*/, '').trim())
    .filter((l) => l.length > 0 && !isNo(l));
}

/** Splits a list that may use commas as well as new lines (skills, tools). */
export function items(v?: string): string[] {
  const out = lines(v).flatMap((l) => (l.includes(',') && l.length < 400 ? l.split(',') : [l]));
  const seen = new Set<string>();
  return out
    .map((s) => s.trim().replace(/[.;]$/, ''))
    .filter((s) => s && !isNo(s) && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()));
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Reads "2024-05", "May 2024", "05/2024", "2024" or "Present" into "YYYY-MM". */
export function parseYm(v?: string): YearMonth {
  const s = clean(v);
  if (!s || /^(present|current|now|to date|ongoing)$/i.test(s)) return '';
  let m = s.match(/^(\d{4})-(\d{1,2})$/);
  if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.](\d{4})$/);
  if (m) return `${m[2]}-${String(Number(m[1])).padStart(2, '0')}`;
  m = s.match(/([A-Za-z]{3,})\.?\s*,?\s*(\d{4})/);
  if (m) {
    const i = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase());
    if (i >= 0) return `${m[2]}-${String(i + 1).padStart(2, '0')}`;
  }
  m = s.match(/(\d{4})/);
  return m ? m[1]! : '';
}

/** Reads "Jan 2024 – Jun 2024" (or "2024 - present") into a start/end pair. */
export function parseRange(v?: string): { start: YearMonth; end: YearMonth; current: boolean } {
  const s = clean(v);
  const current = /present|current|now|ongoing|to date/i.test(s);
  const halves = s.split(/\s*(?:–|—|-{1,2}|\bto\b)\s*/i).filter(Boolean);
  if (halves.length >= 2) return { start: parseYm(halves[0]), end: current ? '' : parseYm(halves[halves.length - 1]), current };
  return { start: parseYm(s), end: '', current };
}

const PROFICIENCY = ['native', 'fluent', 'professional', 'intermediate', 'conversational', 'basic', 'beginner', 'mother tongue', 'advanced'];

/** Reads "English — Fluent" / "Sinhala (native)" into a CV language row. */
export function parseLanguage(line: string): CvLanguage {
  const l = newLanguage();
  const m = line.match(/^(.*?)\s*(?:[—–:\-|(]|\s{2,})\s*(.+?)\)?$/);
  const name = clean(m ? m[1] : line);
  const level = clean(m ? m[2] : '');
  l.name = name.replace(/[.:,]$/, '');
  const low = level.toLowerCase();
  const matched = PROFICIENCY.find((p) => low.includes(p));
  l.proficiency = matched ? matched.replace(/^./, (c) => c.toUpperCase()).replace('Mother tongue', 'Native') : level;
  l.native = /native|mother tongue/i.test(level) || (!level && /sinhala/i.test(name));
  return l;
}

const rows = (a: IntakeAnswers, id: string): IntakeEntry[] => {
  const g = ALL_GROUPS.find((x) => x.id === id) as IntakeGroup | undefined;
  if (!g) return [];
  return (a.groups[id] ?? []).filter((e) => !entryIsEmpty(e, g));
};
const f = (a: IntakeAnswers, id: string) => clean(a.fields[id]);
const on = (v?: string) => /^(1|true|yes|on)$/i.test(clean(v));

/* ------------------------------------------------------------- CV building */

/** Which region's rules the CV starts in, guessed from where the client wants to work. */
export function guessRegion(a: IntakeAnswers): Region {
  const t = `${f(a, 'contact.mobility')} ${f(a, 'target.industries')} ${f(a, 'target.adverts')}`.toLowerCase();
  if (/\bcanada|toronto|ontario|vancouver\b/.test(t)) return 'canada';
  if (/\buk\b|united kingdom|london|england|ireland/.test(t)) return 'uk';
  if (/\busa\b|united states|america|\bus\b/.test(t)) return 'us';
  if (/australia|new zealand|sydney|melbourne/.test(t)) return 'australia';
  if (/dubai|uae|qatar|saudi|gulf|kuwait|oman|bahrain|abu dhabi/.test(t)) return 'gulf';
  if (/europass|germany|netherlands|sweden|\beu\b|europe/.test(t)) return 'europass';
  if (/\bphd\b|masters|postdoc|research fellow|lecturer/.test(t)) return 'academic';
  return 'international';
}

/** A short summary draft built only from what the client actually told us. */
export function draftSummary(a: IntakeAnswers): string {
  const role = items(f(a, 'target.titles'))[0] ?? '';
  const level = f(a, 'target.level');
  const industries = items(f(a, 'target.industries')).slice(0, 2).join(' and ');
  const jobs = rows(a, 'experience');
  const degree = rows(a, 'education')[0]?.values.degree;
  const skills = items(f(a, 'skills.technical')).slice(0, 4).join(', ');
  const win = jobs.flatMap((j) => lines(j.values.achievements)).find((l) => /\d/.test(l));

  const who = [level && level !== 'Intern' ? level.toLowerCase() : '', role || 'professional'].filter(Boolean).join(' ');
  const parts: string[] = [];
  parts.push(
    `${degree ? `${clean(degree)} graduate` : jobs.length ? 'Experienced' : 'Motivated'} ${who}${industries ? ` with a focus on ${industries}` : ''}.`.replace(/\s+/g, ' '),
  );
  if (jobs.length) {
    const j = jobs[0]!.values;
    parts.push(`${clean(j.title) || 'Most recently'}${j.employer ? ` at ${clean(j.employer)}` : ''}, ${lines(j.responsibilities)[0]?.replace(/^[A-Z]/, (c) => c.toLowerCase()) ?? 'delivering day-to-day responsibilities'}.`);
  }
  if (win) parts.push(`${win.replace(/\.$/, '')}.`);
  if (skills) parts.push(`Strong in ${skills}.`);
  parts.push('[Tighten this summary to 3–4 lines using the exact keywords from the job advert.]');
  return parts.filter(Boolean).join(' ');
}

/**
 * Builds a CV draft from the answers. `designId` keeps the template the client
 * already chose on the /choose page.
 */
export function intakeToCv(intake: Intake, designId?: string): CvData {
  const a = intake.answers;
  const region = guessRegion(a);
  const cv = emptyCv(region, designId);

  /* personal */
  const full = f(a, 'contact.fullName') || intake.clientName;
  const [first, ...rest] = full.split(/\s+/).filter(Boolean);
  const portfolio = f(a, 'contact.portfolio');
  cv.personal = {
    ...cv.personal,
    firstName: first ?? '',
    lastName: rest.join(' '),
    headline: items(f(a, 'target.titles'))[0] ?? '',
    email: f(a, 'contact.email') || intake.clientEmail,
    phone: f(a, 'contact.phone') || intake.clientPhone,
    city: f(a, 'contact.city'),
    country: f(a, 'contact.city') || f(a, 'contact.district') ? 'Sri Lanka' : '',
    address: f(a, 'contact.district'),
    linkedin: f(a, 'contact.linkedin'),
    github: /github\.com/i.test(portfolio) ? portfolio : '',
    website: /github\.com/i.test(portfolio) ? '' : portfolio,
    workAuthorization: has(f(a, 'contact.mobility')) ? f(a, 'contact.mobility') : '',
  };

  cv.summary = draftSummary(a);

  /* experience */
  const jobs = rows(a, 'experience');
  cv.experience = jobs.length
    ? jobs.map((e) => {
        const v = e.values;
        const bullets = [...lines(v.responsibilities), ...lines(v.achievements), ...lines(v.recognition)];
        const tools = items(v.tools);
        if (tools.length) bullets.push(`Worked with ${tools.join(', ')}.`);
        return {
          ...newExperience(),
          title: clean(v.title),
          employer: clean(v.employer),
          employmentType: clean(v.type),
          city: clean(v.city),
          country: clean(v.city) ? 'Sri Lanka' : '',
          startDate: parseYm(v.start),
          endDate: on(v.current) ? '' : parseYm(v.end),
          current: on(v.current),
          bullets: bullets.length ? bullets : [''],
        };
      })
    : [];

  /* education */
  const degrees = rows(a, 'education');
  cv.education = degrees.map((e) => {
    const v = e.values;
    const bullets = [...lines(v.modules).map((m) => `Relevant modules: ${m}`)];
    return {
      ...newEducation(),
      degree: clean(v.degree),
      field: clean(v.faculty),
      institution: clean(v.institution),
      city: clean(v.city),
      startDate: parseYm(v.start),
      endDate: on(v.current) ? '' : parseYm(v.end),
      current: on(v.current),
      grade: clean(v.grade),
      bullets,
    };
  });
  for (const extra of [f(a, 'education.postgrad'), f(a, 'education.school')]) {
    for (const line of lines(extra)) cv.education.push({ ...newEducation(), degree: line, endDate: parseYm(line) });
  }
  if (!cv.education.length) cv.education = [newEducation()];

  /* skills */
  const technical = items(f(a, 'skills.technical'));
  const tools = [...new Set(jobs.flatMap((j) => items(j.values.tools)))].filter((t) => !technical.some((s) => s.toLowerCase() === t.toLowerCase()));
  const soft = items(f(a, 'skills.soft'));
  const toItems = (list: string[]): SkillItem[] => list.slice(0, 24).map((name) => ({ name, level: 4 }));
  cv.skills = [
    technical.length && { ...newSkillGroup('Technical Skills'), items: toItems(technical) },
    tools.length && { ...newSkillGroup('Tools & Software'), items: toItems(tools) },
    soft.length && { ...newSkillGroup('Professional Skills'), items: toItems(soft) },
  ].filter(Boolean) as CvData['skills'];
  if (!cv.skills.length) cv.skills = [newSkillGroup('Technical Skills')];

  /* languages */
  cv.languages = lines(f(a, 'skills.languages')).map(parseLanguage);
  const test = f(a, 'skills.englishTest');
  if (has(test)) {
    const english = cv.languages.find((l) => /english/i.test(l.name));
    if (english) english.certificate = test;
    else cv.languages.push({ ...newLanguage(), name: 'English', certificate: test });
  }

  /* certifications and courses */
  cv.certifications = rows(a, 'certifications').map((e) => ({
    ...newCertification(),
    name: clean(e.values.name),
    issuer: clean(e.values.issuer),
    date: parseYm(e.values.date),
    url: clean(e.values.link),
  }));
  cv.courses = lines(f(a, 'skills.courses')).map((l) => {
    const m = l.match(/^(.*?)\s*(?:[—–|(]|\s-\s)\s*(.+?)\)?$/);
    return { ...newCourse(), name: clean(m ? m[1] : l), provider: clean(m ? m[2]?.replace(/,?\s*\d{4}$/, '') : ''), date: parseYm(l) };
  });

  /* projects and research */
  cv.projects = rows(a, 'projects').map((e) => {
    const v = e.values;
    const r = parseRange(v.dates);
    const body = [clean(v.contribution), clean(v.result), v.team ? `Team of ${clean(v.team)}.` : ''].filter(Boolean).join('\n');
    return { ...newCvProject(), name: clean(v.name), role: clean(v.role), url: clean(v.link), startDate: r.start, endDate: r.end, description: body, tech: items(v.tech).join(', ') };
  });
  const research = f(a, 'projects.research');
  if (has(research)) cv.projects.push({ ...newCvProject(), name: lines(research)[0] ?? 'Research', role: 'Researcher', description: research });

  /* activities */
  cv.awards = lines(f(a, 'activities.awards')).map((l) => ({ ...newAward(), title: l, date: parseYm(l) }));
  cv.volunteering = lines(f(a, 'activities.volunteering')).map((l) => {
    const m = l.match(/^(.*?)\s*(?:[—–,|]|\sat\s)\s*(.+)$/);
    const r = parseRange(l);
    return { ...newVolunteering(), role: clean(m ? m[1] : l), organization: clean(m ? m[2]?.replace(/,?\s*\(?\d{4}.*$/, '') : ''), startDate: r.start, endDate: r.end };
  });
  cv.memberships = items(f(a, 'activities.memberships')).map((l) => ({ ...newMembership(), name: l }));
  cv.publications = lines(f(a, 'activities.publications')).map((l) => ({ ...newPublication(), title: l, date: parseYm(l) }));

  /* referees */
  cv.references = rows(a, 'referees').map((e) => ({
    ...newReference(),
    name: clean(e.values.name),
    position: clean(e.values.position),
    company: clean(e.values.organization),
    email: clean(e.values.email),
    phone: clean(e.values.phone),
    relationship: clean(e.values.relationship),
  }));
  cv.referencesOnRequest = cv.references.length === 0;

  /* Sections with nothing in them are hidden rather than deleted, so the
     administrator can switch one back on after filling it in. */
  const empty: CvData['hiddenSections'] = [];
  if (!cv.experience.length) empty.push('experience');
  if (!cv.projects.length) empty.push('projects');
  if (!cv.languages.length) empty.push('languages');
  if (!cv.certifications.length) empty.push('certifications');
  if (!cv.courses.length) empty.push('courses');
  if (!cv.awards.length) empty.push('awards');
  if (!cv.volunteering.length) empty.push('volunteering');
  if (!cv.memberships.length) empty.push('memberships');
  if (!cv.publications.length) empty.push('publications');
  if (!cv.references.length) empty.push('references');
  cv.hiddenSections = empty;
  if (!cv.experience.length) cv.experience = [newExperience()];

  return cv;
}

/** Notes worth keeping on the project but not shown on the CV. */
export function projectNotes(intake: Intake): string {
  const a = intake.answers;
  const out: string[] = [];
  const add = (label: string, value: string) => has(value) && out.push(`${label}: ${clean(value)}`);
  add('Target roles', f(a, 'target.titles'));
  add('Level', f(a, 'target.level'));
  add('Industries', f(a, 'target.industries'));
  add('Availability', f(a, 'contact.availability'));
  add('Relocation', f(a, 'contact.mobility'));
  add('Employment gaps', f(a, 'experience.gaps'));
  add('Remove these skills', f(a, 'skills.remove'));
  add('Current CV', f(a, 'finish.currentCv'));
  add('Client notes', f(a, 'finish.notes'));
  if (has(f(a, 'target.adverts'))) out.push(`\nJob advert(s) supplied by the client:\n${f(a, 'target.adverts')}`);
  return out.join('\n');
}

/** Every answer as plain text — for the admin's email, WhatsApp, or notes. */
export function intakeToText(intake: Intake): string {
  return answersToText(intake.answers, [
    `CV questionnaire — ${intake.clientName || f(intake.answers, 'contact.fullName') || 'client'}`,
    `Status: ${INTAKE_STATUS[intake.status].label}${intake.submittedAt ? ` · sent ${new Date(intake.submittedAt).toLocaleString()}` : ''}`,
  ]);
}
