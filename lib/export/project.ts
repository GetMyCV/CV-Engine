import type { CvData, DocKind, DocumentRecord, Project, ProjectStatus, Region } from '../types';
import { DOC_KINDS, REGIONS } from '../types';
import { STATUSES } from '../projects';
import { normalizeCv } from '../cv-model';
import { nowIso } from '../utils';

/**
 * CV Engine's own JSON format for a whole project: the project itself and
 * every document in it, so one file is a complete backup that can be imported
 * again — here, on another device, or into a fresh workspace.
 *
 * Ids and owners are deliberately left out. An import always creates a NEW
 * project with new ids, so importing a file twice gives two separate projects
 * instead of silently overwriting the first.
 */
export type ProjectFileDocument = {
  kind: DocKind;
  title: string;
  createdAt?: string;
  updatedAt?: string;
  data: unknown;
};

export type CvEngineProjectFile = {
  app: 'cv-engine';
  format: 'cv-engine-project';
  version: 1;
  exportedAt: string;
  project: {
    name: string;
    targetRole: string;
    company: string;
    region: Region;
    jobDescription: string;
    notes: string;
    status: ProjectStatus;
    color: string;
  };
  documents: ProjectFileDocument[];
};

export const PROJECT_FILE_FORMAT = 'cv-engine-project';

/** Documents are kept in a stable order so two exports of the same project match. */
const byOldestFirst = (a: DocumentRecord, b: DocumentRecord) => (a.createdAt || '').localeCompare(b.createdAt || '');

export function toProjectFile(project: Project, documents: DocumentRecord[]): CvEngineProjectFile {
  return {
    app: 'cv-engine',
    format: PROJECT_FILE_FORMAT,
    version: 1,
    exportedAt: nowIso(),
    project: {
      name: project.name,
      targetRole: project.targetRole,
      company: project.company,
      region: project.region,
      jobDescription: project.jobDescription,
      notes: project.notes,
      status: project.status,
      color: project.color,
    },
    // Version history is left out on purpose: it is a working aid, and keeping
    // every snapshot would multiply the file size for no benefit on import.
    documents: [...documents].sort(byOldestFirst).map((d) => ({ kind: d.kind, title: d.title, createdAt: d.createdAt, updatedAt: d.updatedAt, data: d.data })),
  };
}

export function isProjectFile(raw: unknown): raw is CvEngineProjectFile {
  const j = raw as Partial<CvEngineProjectFile> | null;
  return Boolean(j && j.app === 'cv-engine' && j.format === PROJECT_FILE_FORMAT && j.project && typeof j.project === 'object' && Array.isArray(j.documents));
}

const KINDS = new Set(DOC_KINDS.map((k) => k.id));
const REGION_IDS = new Set(REGIONS.map((r) => r.id));
const STATUS_IDS = new Set(STATUSES.map((s) => s.id));
const text = (v: unknown, max: number, fallback = '') => (typeof v === 'string' ? v.slice(0, max) : fallback);

/** The most documents one file may carry, so a bad file cannot flood a workspace. */
export const MAX_IMPORT_DOCUMENTS = 200;

export type ParsedProjectFile = {
  project: CvEngineProjectFile['project'];
  documents: ProjectFileDocument[];
  /** Documents left out because their kind is not one this version knows. */
  skipped: number;
};

/**
 * Validates and cleans a parsed .json file. Returns null when it is not a
 * project file at all; throws with a readable reason when it is one but cannot
 * be used, so the caller can show the problem rather than a stack trace.
 */
export function readProjectFile(raw: unknown): ParsedProjectFile | null {
  if (!isProjectFile(raw)) return null;
  if (typeof raw.version === 'number' && raw.version > 1) {
    throw new Error('This file was made by a newer version of CV Engine. Please update before importing it.');
  }
  const p = raw.project as Partial<CvEngineProjectFile['project']>;
  const region = (typeof p.region === 'string' && REGION_IDS.has(p.region as Region) ? p.region : 'international') as Region;
  const status = (typeof p.status === 'string' && STATUS_IDS.has(p.status as ProjectStatus) ? p.status : 'draft') as ProjectStatus;

  let skipped = 0;
  const documents: ProjectFileDocument[] = [];
  for (const d of raw.documents) {
    const doc = d as Partial<ProjectFileDocument>;
    if (!doc || typeof doc !== 'object' || !KINDS.has(doc.kind as DocKind) || !doc.data || typeof doc.data !== 'object') {
      skipped++;
      continue;
    }
    if (documents.length >= MAX_IMPORT_DOCUMENTS) {
      skipped++;
      continue;
    }
    documents.push({
      kind: doc.kind as DocKind,
      title: text(doc.title, 200, 'Untitled'),
      createdAt: typeof doc.createdAt === 'string' ? doc.createdAt : undefined,
      updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : undefined,
      // A CV from an older version is filled out from the current empty model,
      // so missing fields never reach the editor as undefined.
      data: doc.kind === 'cv' ? normalizeCv(doc.data as Partial<CvData>) : doc.data,
    });
  }

  if (!documents.length && raw.documents.length) {
    throw new Error('None of the documents in this file could be read. It may have been made by a different app.');
  }

  return {
    project: {
      name: text(p.name, 200, 'Imported project'),
      targetRole: text(p.targetRole, 200),
      company: text(p.company, 200),
      region,
      jobDescription: text(p.jobDescription, 20_000),
      notes: text(p.notes, 20_000),
      status,
      color: /^#[0-9a-f]{6}$/i.test(String(p.color)) ? String(p.color) : '',
    },
    documents,
    skipped,
  };
}

/** A short, safe filename for the download. */
export const projectFileName = (name: string) =>
  `${
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .slice(0, 60) || 'project'
  }.cv-engine-project.json`;
