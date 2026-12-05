import type { DocumentRecord, Project } from './types';
import type { Repo } from './store';
import { newDocument, newProject } from './projects';
import { readProjectFile, toProjectFile, type ParsedProjectFile } from './export/project';

/**
 * Moving a whole project in and out of a workspace as one .json file.
 *
 * Export is a plain read. Import always builds a new project with new ids, so
 * a file can be imported as many times as you like — into this workspace, a
 * different device, or a fresh account — without ever overwriting what is
 * already there.
 */

export async function exportProject(repo: Repo, project: Project) {
  const documents = await repo.listDocuments(project.id);
  return toProjectFile(project, documents);
}

export type ImportResult = { project: Project; documents: DocumentRecord[]; skipped: number };

export async function importProjectFile(repo: Repo, ownerId: string, parsed: ParsedProjectFile): Promise<ImportResult> {
  const project = await repo.saveProject(newProject(ownerId, { ...parsed.project, color: parsed.project.color || undefined }));
  const documents: DocumentRecord[] = [];
  for (const d of parsed.documents) {
    const doc = newDocument(project, d.kind, d.title, d.data);
    documents.push(await repo.saveDocument({ ...doc, createdAt: d.createdAt ?? doc.createdAt }));
  }
  return { project, documents, skipped: parsed.skipped };
}

/** Reads a dropped or chosen file, with messages a person can act on. */
export async function parseProjectUpload(file: File): Promise<ParsedProjectFile> {
  if (file.size > 25 * 1024 * 1024) throw new Error('That file is larger than 25 MB — it does not look like a project export.');
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  const parsed = readProjectFile(raw);
  if (!parsed) throw new Error('That is not a CV Engine project file. Export one with “Export project” to see the format.');
  return parsed;
}
