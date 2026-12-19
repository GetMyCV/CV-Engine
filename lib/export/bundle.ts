/**
 * Downloading a whole project as one ZIP.
 *
 * The admin picks, per document, which formats to include; this works out what
 * each file will be called, builds them, and packs them. Every file is named
 * after the person, what it is and the job it is aimed at —
 * <FirstName><LastName>-CV-<Job Position>.<ext> — because that is the name a
 * recruiter sees attached to an email, and "CV (3).docx" is not it.
 *
 * PDF is deliberately missing: a PDF is produced by the browser's print
 * window, which hands the file to the person, never to the page, so there is
 * nothing to put in an archive. The dialog prints those one at a time instead.
 */
import type { CvData, DocKind, DocumentRecord, LetterData, LinkedInData, Project } from '../types';
import { DOC_KINDS } from '../types';
import { fullName, normalizeCv } from '../cv-model';
import { toDocumentFile } from './document';
import { makeZip, type ZipEntry } from './zip';

export type BundleFormat = 'pdf' | 'docx' | 'txt' | 'json' | 'images' | 'ats';

export const FORMATS: { id: BundleFormat; label: string; short: string; hint: string }[] = [
  { id: 'pdf', label: 'PDF', short: 'printed', hint: 'Print-ready, with clickable links. Printed one at a time, not put in the ZIP.' },
  { id: 'docx', label: 'Word', short: '.docx', hint: 'Editable, single-column ATS format' },
  { id: 'txt', label: 'Text', short: '.txt', hint: 'For online application forms' },
  { id: 'json', label: 'JSON', short: '.json', hint: 'CV Engine file — re-import any time' },
  { id: 'images', label: 'Images', short: '.png', hint: 'LinkedIn banner, profile photo and post image' },
  { id: 'ats', label: 'ATS report', short: 'report', hint: 'The ATS score, what to fix and the keyword match, as a text report' },
];

/** Formats a document of this kind can actually be produced in. */
export function formatsFor(kind: DocKind): BundleFormat[] {
  if (kind === 'linkedin') return ['txt', 'json', 'images'];
  // Only a CV is scored: the checklist is about CV sections, so a letter has
  // nothing to report on.
  if (kind === 'cv') return ['pdf', 'docx', 'txt', 'json', 'ats'];
  return ['pdf', 'docx', 'txt', 'json'];
}

/**
 * Why a format cannot be ticked for this kind, or null when it can.
 *
 * PDF can be ticked wherever the document is a printed page: it just leaves by
 * the print window rather than in the ZIP, which the column header says.
 */
export function unavailableReason(kind: DocKind, format: BundleFormat): string | null {
  if (formatsFor(kind).includes(format)) return null;
  const label = DOC_KINDS.find((k) => k.id === kind)?.short ?? 'This document';
  if (format === 'ats') return `${label} is not scored — the ATS checklist is about CV sections.`;
  if (format === 'images') return `${label} has no images to export.`;
  if (format === 'docx') return `${label} is a set of images and text, not a Word document.`;
  if (format === 'pdf') return `${label} is not a printed page.`;
  return `${label} cannot be exported as ${format}.`;
}

/** Everything that goes in the ZIP can be built here; a PDF cannot. */
export const ZIPPABLE: BundleFormat[] = ['docx', 'txt', 'json', 'images', 'ats'];

/* ------------------------------------------------------------------ names */

/** Typographic characters that have a plain equivalent worth keeping. */
const PUNCTUATION: [RegExp, string][] = [
  [/[‐-―−]/g, '-'], // dashes of every width, and the minus sign
  [/[‘’ʼ]/g, "'"],
  [/[“”]/g, '"'],
  [/[·•‧]/g, '-'], // middle dot and bullets, used as separators
  [/…/g, '...'],
];

/**
 * Makes one part of a filename safe.
 *
 * Windows forbids \ / : * ? " < > | and a trailing dot, and a space inside a
 * downloaded name is awkward, so spaces become hyphens. The result is also
 * folded to ASCII, which is not fussiness: a browser saving a Blob discards
 * the whole filename and calls the file "download" if a single character is
 * outside ASCII, so "Senevirathné" would cost the name rather than the accent.
 * Letters with accents keep their base form; a script with no ASCII form at
 * all drops out, and the caller falls back to the document's title.
 */
export const fileSafe = (text: string) => {
  let out = text.normalize('NFC');
  for (const [from, to] of PUNCTUATION) out = out.replace(from, to);
  return out
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // the accents NFKD just split off
    .replace(/[^\x20-\x7e]/g, '') // anything still outside printable ASCII
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.,]+|[-.,]+$/g, '')
    .slice(0, 80)
    .replace(/[-.,]+$/g, '');
};

type Who = { person: string; position: string; kind: DocKind };

/**
 * The word that says what the document is, for the middle of a filename.
 *
 * `DOC_KINDS[].short` is written for screen labels ("Cover letter"), and a
 * filename wants every word capitalised, so the words live here instead.
 */
const KIND_WORD: Record<DocKind, string> = {
  cv: 'CV',
  cover: 'Cover-Letter',
  motivation: 'Motivation-Letter',
  sop: 'SOP',
  linkedin: 'LinkedIn',
};

/**
 * The job a document is aimed at.
 *
 * The document's own headline wins, as asked: it is written on the page the
 * recruiter opens, so the filename matches what they then read. The project's
 * Target Job Position is the fallback, for a document whose headline is still
 * empty.
 */
const positionFor = (project: Project | null, headline: string | undefined) =>
  headline?.trim() || project?.targetRole?.trim() || '';

/** The person and job behind a CV, taken from the CV itself. */
export const cvWho = (cv: CvData, project: Project | null): Who => ({
  person: fullName(cv.personal),
  position: positionFor(project, cv.personal.headline),
  kind: 'cv',
});

/** The person and job behind a letter. */
export const letterWho = (letter: LetterData, project: Project | null, kind: DocKind): Who => ({
  person: letter.sender?.name ?? '',
  position: positionFor(project, letter.sender?.headline),
  kind,
});

/** The person and the job a document is aimed at, with sensible fallbacks. */
export function whoFor(doc: DocumentRecord, project: Project | null): Who {
  if (doc.kind === 'cv') return cvWho(normalizeCv(doc.data as Partial<CvData>), project);
  if (doc.kind === 'linkedin') {
    const d = doc.data as LinkedInData;
    return { person: d.banner?.name ?? '', position: positionFor(project, d.headline || d.banner?.headline), kind: 'linkedin' };
  }
  return letterWho(doc.data as LetterData, project, doc.kind);
}

/**
 * <FirstName><LastName>-<CV>-<Job Position>, with no extension. The names run
 * together, as asked; the job position keeps its words, joined by hyphens.
 * Anything missing is simply left out rather than leaving a stray hyphen.
 *
 * The kind sits in the middle because a single download has no folder around
 * it to say what it is: a recruiter receiving two attachments named only after
 * the person and the job cannot tell the CV from the letter, and the second
 * one to be saved would land as "(1)".
 */
export function baseName(who: Who, fallback: string): string {
  const person = fileSafe(who.person).replace(/-/g, '');
  // A headline is often "Senior Data Analyst | SQL, Python | 8+ years". Only
  // the job in front of the first separator belongs in a filename.
  const position = fileSafe(who.position.split(/[|·•–—]/)[0] ?? '');
  // The kind alone says nothing about whose document it is, so a document with
  // neither a name nor a job is named after its title rather than called "CV".
  if (!person && !position) return fileSafe(fallback) || KIND_WORD[who.kind] || 'document';
  return [person, KIND_WORD[who.kind], position].filter(Boolean).join('-');
}

/** The folder a kind's files go in, when folders are switched on. */
export const folderFor = (kind: DocKind) => fileSafe(DOC_KINDS.find((k) => k.id === kind)?.short ?? 'Documents');

/** Every file one document would contribute in one format. */
export function fileNames(doc: DocumentRecord, project: Project | null, format: BundleFormat, folders: boolean): string[] {
  const base = baseName(whoFor(doc, project), doc.title);
  const dir = folders ? `${folderFor(doc.kind)}/` : '';
  if (format === 'images') return [`${dir}${base}-Banner.png`, `${dir}${base}-Profile-Photo.png`, `${dir}${base}-Post.png`];
  const ext =
    format === 'docx' ? 'docx' : format === 'txt' ? 'txt' : format === 'json' ? 'cv-engine.json' : format === 'ats' ? 'ats-report.txt' : 'pdf';
  return [`${dir}${base}.${ext}`];
}

/* ------------------------------------------------------------------ build */

export type Selection = Record<string, BundleFormat[]>;

export type BundleResult = { blob: Blob; names: string[]; skipped: string[] };

/** Renders a LinkedIn canvas off-screen and returns the PNG bytes. */
async function png(draw: (canvas: HTMLCanvasElement) => Promise<void>): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  await draw(canvas);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

/**
 * Builds the archive. `selection` maps a document id to the formats wanted for
 * it; anything that cannot be produced is reported in `skipped` rather than
 * failing the whole download.
 */
export async function buildBundle(
  documents: DocumentRecord[],
  project: Project | null,
  selection: Selection,
  folders = true,
): Promise<BundleResult> {
  const entries: ZipEntry[] = [];
  const skipped: string[] = [];

  for (const doc of documents) {
    const wanted = (selection[doc.id] ?? []).filter((f) => ZIPPABLE.includes(f) && formatsFor(doc.kind).includes(f));
    if (!wanted.length) continue;
    const dir = folders ? `${folderFor(doc.kind)}/` : '';
    const base = baseName(whoFor(doc, project), doc.title);

    for (const format of wanted) {
      try {
        if (format === 'json') {
          entries.push({ name: `${dir}${base}.cv-engine.json`, data: JSON.stringify(toDocumentFile(doc), null, 2) });
        } else if (format === 'txt') {
          entries.push({ name: `${dir}${base}.txt`, data: await plainText(doc) });
        } else if (format === 'docx') {
          entries.push({ name: `${dir}${base}.docx`, data: new Uint8Array(await (await wordFile(doc)).arrayBuffer()) });
        } else if (format === 'ats') {
          // Imported here rather than at the top: the report engine pulls in
          // the whole ATS checklist and keyword vocabulary, which a ZIP of
          // Word files has no use for.
          const { buildReport, reportText } = await import('../ats/report');
          entries.push({ name: `${dir}${base}.ats-report.txt`, data: reportText(buildReport([doc], project, 'internal')) });
        } else if (format === 'images') {
          const made = await linkedInImages(doc, `${dir}${base}`);
          if (!made.length) skipped.push(`${doc.title} — images can only be drawn in a browser`);
          entries.push(...made);
        }
      } catch (e) {
        skipped.push(`${doc.title} (${format}) — ${e instanceof Error ? e.message : 'could not be built'}`);
      }
    }
  }

  return { blob: makeZip(entries), names: entries.map((e) => e.name), skipped };
}

async function plainText(doc: DocumentRecord): Promise<string> {
  if (doc.kind === 'cv') {
    const { cvToPlainText } = await import('./text');
    return cvToPlainText(normalizeCv(doc.data as Partial<CvData>));
  }
  if (doc.kind === 'linkedin') {
    const d = doc.data as LinkedInData;
    return [`Headline\n${d.headline ?? ''}`, `\nAbout\n${d.about ?? ''}`].join('\n').trim();
  }
  const { letterPlainText } = await import('../letters/model');
  return letterPlainText(doc.data as LetterData);
}

async function wordFile(doc: DocumentRecord): Promise<Blob> {
  const { cvToDocx, letterToDocx } = await import('./docx');
  return doc.kind === 'cv' ? cvToDocx(normalizeCv(doc.data as Partial<CvData>)) : letterToDocx(doc.data as LetterData);
}

async function linkedInImages(doc: DocumentRecord, base: string): Promise<ZipEntry[]> {
  const d = doc.data as LinkedInData;
  const { renderBanner, renderAvatar, renderPost } = await import('../linkedin/render');
  const jobs: [string, (c: HTMLCanvasElement) => Promise<void>][] = [
    [`${base}-Banner.png`, (c) => renderBanner(c, d.banner)],
    [`${base}-Profile-Photo.png`, (c) => renderAvatar(c, d.avatar)],
    [`${base}-Post.png`, (c) => renderPost(c, d.post, d.banner?.name ?? '')],
  ];
  const out: ZipEntry[] = [];
  for (const [name, draw] of jobs) {
    const data = await png(draw);
    if (data) out.push({ name, data });
  }
  return out;
}

/** What the download itself is called. */
export const bundleFileName = (project: Project | null) => `${fileSafe(project?.name ?? 'Project') || 'Project'}-documents.zip`;
