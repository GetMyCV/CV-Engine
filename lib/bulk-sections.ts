/**
 * Updating the sections every CV in a project shares, from one place.
 *
 * A project is one client, and it grows CV after CV: the original, a copy cut
 * down for a particular advert, another in the format an agency asked for.
 * They are the same person throughout, so when a phone number changes, or a
 * certificate finally arrives, the correction belongs in all of them. Done by
 * hand it is the same edit typed three times, and the one that gets missed is
 * the one that goes out.
 *
 * One CV is named as the master and its sections are pushed to the others. The
 * scope is deliberately a single project: across projects the CVs belong to
 * different people, and pushing one person's contact details over another's is
 * not a feature.
 *
 * Nothing is written until it is asked for, nothing is written that would not
 * change, and every document keeps a version of itself from just before the
 * push, so a bulk update is one Restore away in the editor's history.
 */
import { normalizeCv } from './cv-model';
import { withVersion } from './projects';
import type { CvData, DocumentRecord, SectionKey } from './types';
import type { Repo } from './store';
import { nowIso, uid } from './utils';

/* ------------------------------------------------------------- groups */

export type GroupId = 'contact' | 'experience' | 'strengths' | 'qualifications' | 'layout';

/**
 * The sections offered, in groups rather than one tickbox per section: nobody
 * pushes a corrected phone number without the email beside it.
 *
 * `lists` marks a group whose sections are lists of entries, which is what the
 * merge-or-replace choice applies to. The other groups hold one value each,
 * so pushing them always means replacing them.
 */
export const GROUPS: { id: GroupId; label: string; hint: string; lists: boolean }[] = [
  {
    id: 'contact',
    label: 'Contact details and summary',
    hint: 'Name, headline, email, phone, city, links and the professional summary.',
    lists: false,
  },
  {
    id: 'experience',
    label: 'Work experience',
    hint: 'Roles, employers, dates and bullet points. Always copied whole, so every CV ends up with the same work history.',
    lists: false,
  },
  {
    id: 'strengths',
    label: 'Skills, languages and interests',
    hint: 'The skill groups and their items, the language list and interests.',
    lists: true,
  },
  {
    id: 'qualifications',
    label: 'Education, certifications and courses',
    hint: 'Qualifications, certifications, courses and memberships.',
    lists: true,
  },
  {
    id: 'layout',
    label: 'Layout, headings and design',
    hint: 'Section order, renamed headings, hidden sections, the references line, template, colour, font, page size and page breaks.',
    lists: false,
  },
];

export const groupById = (id: GroupId) => GROUPS.find((g) => g.id === id)!;

/** Which keys of a CV each group carries. */
const KEYS: Record<GroupId, (keyof CvData)[]> = {
  contact: ['personal', 'summary'],
  experience: ['experience'],
  strengths: ['skills', 'languages', 'interests'],
  qualifications: ['education', 'certifications', 'courses', 'memberships'],
  layout: ['sectionOrder', 'hiddenSections', 'sectionTitles', 'referencesOnRequest', 'design'],
};

/* -------------------------------------------------------------- merge */

export type Mode = 'merge' | 'replace';

/**
 * What makes two entries the same entry, across two documents.
 *
 * Not the id: ids are minted per document, so the same certificate in two CVs
 * has two of them. Identity is what a person would read off the page, folded
 * so that spacing and capitals do not split one entry into two.
 */
const key = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

const identity: Record<string, (entry: Record<string, unknown>) => string> = {
  skills: (e) => key(String(e.name ?? '')),
  languages: (e) => key(String(e.name ?? '')),
  education: (e) => `${key(String(e.degree ?? ''))}|${key(String(e.institution ?? ''))}`,
  certifications: (e) => `${key(String(e.name ?? ''))}|${key(String(e.issuer ?? ''))}`,
  courses: (e) => `${key(String(e.name ?? ''))}|${key(String(e.provider ?? ''))}`,
  memberships: (e) => `${key(String(e.name ?? ''))}|${key(String(e.role ?? ''))}`,
};

/**
 * Some entries hold a list of their own, and two copies of the same entry merge
 * those lists rather than standing as duplicates: a skill group takes the
 * skills it is missing, a role takes the bullet points it is missing.
 *
 * For a role that means an achievement added to the master reaches the other
 * CVs without replacing anything else about the role — and equally that a
 * bullet cut from one CV for a particular advert comes back on the next push.
 * Replacing the whole list is the way to make them identical instead.
 */
const nestedList: Record<string, { field: string; keyOf: (item: unknown) => string }> = {
  skills: {
    field: 'items',
    keyOf: (item) => key(typeof item === 'string' ? item : String((item as { name?: string } | null)?.name ?? '')),
  },
};

type Entry = Record<string, unknown> & { id?: string };

/**
 * Adds the entries the target is missing and leaves the ones it has.
 *
 * A CV cut down for one advert keeps whatever was tailored into it; only what
 * is genuinely absent arrives. An id that would collide inside the target is
 * replaced, because an id has to be unique within its own document.
 */
function mergeEntries(
  mine: Entry[],
  theirs: Entry[],
  field: string,
  newId: () => string,
): { list: Entry[]; entries: number; nested: number } {
  const id = identity[field];
  if (!id) return { list: mine, entries: 0, nested: 0 };
  const taken = new Set(mine.map((e) => String(e.id ?? '')));
  const seen = new Map(mine.map((e) => [id(e), e] as const));
  const nest = nestedList[field];
  const list = [...mine];
  let entries = 0;
  let nested = 0;

  for (const entry of theirs) {
    const k = id(entry);
    const already = seen.get(k);

    if (!already) {
      const copy = { ...entry };
      if (taken.has(String(copy.id ?? ''))) copy.id = newId();
      taken.add(String(copy.id ?? ''));
      list.push(copy);
      seen.set(k, copy);
      entries += 1;
      continue;
    }

    // The same entry on both sides: take whatever its own list is missing.
    if (nest) {
      const mineItems = (already[nest.field] as unknown[]) ?? [];
      const theirItems = (entry[nest.field] as unknown[]) ?? [];
      const have = new Set(mineItems.map(nest.keyOf));
      const extra = theirItems.filter((i) => !have.has(nest.keyOf(i)));
      if (extra.length) {
        const at = list.indexOf(already);
        list[at] = { ...already, [nest.field]: [...mineItems, ...extra] };
        nested += extra.length;
      }
    }
  }

  return { list, entries, nested };
}

/**
 * What to call each thing in the preview. "3 added to certifications" is a
 * developer's sentence; the admin is reading a list of CVs and deciding
 * whether to press the button, so the line says qualifications and skills
 * instead. Work experience is copied whole, so it is named in REPLACED.
 */
const NAMES: Record<string, { one: string; many: string; nestedOne?: string; nestedMany?: string }> = {
  skills: { one: 'skill group', many: 'skill groups', nestedOne: 'skill', nestedMany: 'skills' },
  languages: { one: 'language', many: 'languages' },
  education: { one: 'qualification', many: 'qualifications' },
  certifications: { one: 'certification', many: 'certifications' },
  courses: { one: 'course', many: 'courses' },
  memberships: { one: 'membership', many: 'memberships' },
  interests: { one: 'interest', many: 'interests' },
};

/** And what to call a section that is replaced whole. */
const REPLACED: Record<string, string> = {
  personal: 'Contact details',
  summary: 'Summary',
  experience: 'Work experience',
  sectionOrder: 'Section order',
  hiddenSections: 'Hidden sections',
  sectionTitles: 'Section headings',
  referencesOnRequest: 'References line',
  design: 'Design',
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Interests are plain strings, so they merge on their own text. */
function mergeInterests(mine: string[], theirs: string[]): { list: string[]; added: number } {
  const have = new Set(mine.map(key));
  const extra = theirs.filter((i) => !have.has(key(i)));
  return { list: extra.length ? [...mine, ...extra] : mine, added: extra.length };
}

/* ------------------------------------------------------------ changes */

export type Options = {
  groups: GroupId[];
  mode: Mode;
};

export type Change = {
  doc: DocumentRecord;
  /** One line per section that would change, for the preview. */
  notes: string[];
  /** Entries a merge would add. */
  added: number;
  /** Sections a replace would write over. */
  replaced: number;
  /** Worth reading twice before applying; never a reason to refuse. */
  warning: string | null;
  /** The CV as it would be saved, or null when this push would change nothing. */
  next: CvData | null;
};

export const changes = (c: Change) => c.next !== null;

/**
 * Whether two sections hold the same thing.
 *
 * Ids are stripped first. They are minted per document, so the same role in
 * two CVs carries two of them — comparing them raw would call every section
 * different, report "replaced" on a CV that already matches, and bury a
 * history version behind every push. What is being compared is the content a
 * reader sees, not the keys underneath it.
 */
const withoutIds = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutIds);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([k]) => k !== 'id')
        .map(([k, v]) => [k, withoutIds(v)]),
    );
  }
  return value;
};

const same = (a: unknown, b: unknown) => JSON.stringify(withoutIds(a) ?? null) === JSON.stringify(withoutIds(b) ?? null);

const fullName = (cv: CvData) => `${cv.personal.firstName} ${cv.personal.lastName}`.trim();

/**
 * The one thing worth stopping on. A project is meant to be one client, so two
 * different names inside it usually means a CV was filed in the wrong project —
 * and pushing contact details would then overwrite a real person's details with
 * somebody else's.
 */
function warningFor(source: CvData, target: CvData, groups: GroupId[]): string | null {
  if (!groups.includes('contact')) return null;
  const from = fullName(source);
  const to = fullName(target);
  if (!from || !to || key(from) === key(to)) return null;
  return `This CV is in ${to}'s name, not ${from}'s — its contact details would be replaced.`;
}

/** What pushing these groups would do to one CV, worked out before anything is written. */
export function changeFor(source: CvData, doc: DocumentRecord, opts: Options): Change {
  const target = normalizeCv(doc.data as Partial<CvData>);
  const next: CvData = { ...target };
  const notes: string[] = [];
  let added = 0;
  let replaced = 0;

  for (const group of opts.groups) {
    const lists = groupById(group).lists;

    for (const field of KEYS[group]) {
      const theirs = source[field];
      const mine = target[field];

      if (lists && opts.mode === 'merge') {
        if (field === 'interests') {
          const out = mergeInterests(mine as string[], theirs as string[]);
          if (out.added) {
            (next[field] as string[]) = out.list;
            added += out.added;
            notes.push(`${count(out.added, 'interest', 'interests')} added`);
          }
          continue;
        }
        const out = mergeEntries(mine as Entry[], theirs as Entry[], field, uid);
        if (out.entries || out.nested) {
          (next[field] as Entry[]) = out.list;
          added += out.entries + out.nested;
          const name = NAMES[field] ?? { one: field, many: field };
          if (out.entries) notes.push(`${count(out.entries, name.one, name.many)} added`);
          if (out.nested && name.nestedOne && name.nestedMany) {
            notes.push(`${count(out.nested, name.nestedOne, name.nestedMany)} added to ones already there`);
          }
        }
        continue;
      }

      if (same(mine, theirs)) continue;
      (next[field] as unknown) = theirs;
      replaced += 1;
      notes.push(`${REPLACED[field] ?? field} replaced`);
    }
  }

  const touched = added > 0 || replaced > 0;
  return {
    doc,
    notes,
    added,
    replaced,
    warning: warningFor(source, target, opts.groups),
    next: touched ? next : null,
  };
}

/** The document as it would be saved, with a version of the old one kept. */
export function applied(doc: DocumentRecord, next: CvData, label: string): DocumentRecord {
  const kept = withVersion(doc, label);
  return { ...kept, data: next as DocumentRecord['data'], updatedAt: nowIso() };
}

/** The wording on the kept version, so the editor's history says where it came from. */
export const versionLabel = (sourceTitle: string) => `Before update from “${sourceTitle}”`;

/** Writes the ones that would actually change, and says how many were written. */
export async function applySections(repo: Repo, list: Change[], sourceTitle: string): Promise<number> {
  const real = list.filter(changes);
  for (const c of real) await repo.saveDocument(applied(c.doc, c.next!, versionLabel(sourceTitle)));
  return real.length;
}

/* -------------------------------------------------------------- picking */

/** Only CVs take part: a letter has none of these sections. */
export const bulkTargets = (docs: DocumentRecord[], sourceId: string) =>
  docs.filter((d) => d.kind === 'cv' && d.id !== sourceId);

/**
 * The CV to offer as the master: the one edited most recently, which is where
 * a correction has just been typed.
 */
export function suggestedSource(docs: DocumentRecord[]): DocumentRecord | null {
  const cvs = docs.filter((d) => d.kind === 'cv');
  if (!cvs.length) return null;
  return [...cvs].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0];
}
