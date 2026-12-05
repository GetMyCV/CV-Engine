import type { DocumentRecord, Project } from '../types';
import type { Selection, TemplateRequest } from '../requests';
import type { Intake } from '../questionnaire';

export type AuthUser = { id: string; email: string; name: string; mode: 'local' | 'cloud' };

/** Storage for one signed-in user. Every method only ever sees that user's rows. */
export interface Repo {
  listProjects(): Promise<Project[]>;
  getProject(id: string): Promise<Project | null>;
  saveProject(project: Project): Promise<Project>;
  deleteProject(id: string): Promise<void>;
  listDocuments(projectId?: string): Promise<DocumentRecord[]>;
  getDocument(id: string): Promise<DocumentRecord | null>;
  saveDocument(doc: DocumentRecord): Promise<DocumentRecord>;
  deleteDocument(id: string): Promise<void>;
  listRequests(): Promise<TemplateRequest[]>;
  saveRequest(r: TemplateRequest): Promise<TemplateRequest>;
  deleteRequest(id: string): Promise<void>;
  /** Selections clients submitted online (cloud mode only; empty otherwise). */
  listSubmittedSelections(): Promise<Selection[]>;
  /** Intake questionnaires sent to clients, newest first. */
  listIntakes(): Promise<Intake[]>;
  /**
   * Saves the questionnaire. The client's answers are left untouched unless
   * `answers` is set, so editing a client's details can never wipe what they
   * have typed while the admin page was open.
   */
  saveIntake(i: Intake, opts?: { answers?: boolean }): Promise<Intake>;
  deleteIntake(id: string): Promise<void>;
  /**
   * Calls back whenever a client saves answers, so the admin inbox updates
   * live. Only cloud mode can do this; returns an unsubscribe function.
   */
  watchIntakes?(cb: () => void): () => void;
}

export interface AuthBackend {
  mode: 'local' | 'cloud';
  current(): Promise<AuthUser | null>;
  signIn(email: string, password: string): Promise<AuthUser>;
  signUp(name: string, email: string, password: string): Promise<AuthUser | { pendingConfirmation: true }>;
  signOut(): Promise<void>;
  resetPassword?(email: string): Promise<void>;
  repo(user: AuthUser): Repo;
  onChange?(cb: (user: AuthUser | null) => void): () => void;
}
