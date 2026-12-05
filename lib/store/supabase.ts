import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { DocumentRecord, Project } from '../types';
import type { Selection, TemplateRequest } from '../requests';
import { normalizeAnswers, type Intake, type IntakeStatus } from '../questionnaire';
import { nowIso } from '../utils';
import type { AuthBackend, AuthUser, Repo } from './types';
import { notifyChange } from './events';
import { SUPABASE_KEY, SUPABASE_URL } from './config';
import { OFFLINE_MARKER, guardedFetch } from './health';

/**
 * Cloud mode: Supabase Auth for accounts, Postgres for storage. Row Level
 * Security (supabase/migrations/0001_init.sql) restricts every row to its
 * owner, so the browser can talk to the database directly and safely.
 */
let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient {
  client ??= createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true },
    // guardedFetch gives every call a deadline, notices a 52x "origin down"
    // page, and refuses background refreshes while the backend is unreachable
    // so a paused project cannot spin the retry loop.
    global: { fetch: guardedFetch },
  });
  return client;
}

type ProjectRow = {
  id: string;
  owner_id: string;
  name: string;
  target_role: string;
  company: string;
  region: Project['region'];
  job_description: string;
  notes: string;
  status: Project['status'];
  color: string;
  created_at: string;
  updated_at: string;
};
type DocRow = {
  id: string;
  project_id: string;
  owner_id: string;
  kind: DocumentRecord['kind'];
  title: string;
  data: unknown;
  versions: DocumentRecord['versions'];
  created_at: string;
  updated_at: string;
};

const fromProject = (r: ProjectRow): Project => ({
  id: r.id,
  ownerId: r.owner_id,
  name: r.name,
  targetRole: r.target_role,
  company: r.company,
  region: r.region,
  jobDescription: r.job_description,
  notes: r.notes,
  status: r.status,
  color: r.color,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toProject = (p: Project, owner: string): ProjectRow => ({
  id: p.id,
  owner_id: owner,
  name: p.name,
  target_role: p.targetRole,
  company: p.company,
  region: p.region,
  job_description: p.jobDescription,
  notes: p.notes,
  status: p.status,
  color: p.color,
  created_at: p.createdAt,
  updated_at: nowIso(),
});
const fromDoc = (r: DocRow): DocumentRecord => ({
  id: r.id,
  projectId: r.project_id,
  ownerId: r.owner_id,
  kind: r.kind,
  title: r.title,
  data: r.data,
  versions: r.versions ?? [],
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toDoc = (d: DocumentRecord, owner: string): DocRow => ({
  id: d.id,
  project_id: d.projectId,
  owner_id: owner,
  kind: d.kind,
  title: d.title,
  data: d.data,
  versions: d.versions,
  created_at: d.createdAt,
  updated_at: nowIso(),
});

type IntakeRow = {
  id: string;
  secret: string;
  status: IntakeStatus;
  data: Partial<Intake> | null;
  client_updated_at: string | null;
  submitted_at: string | null;
};

/**
 * The whole questionnaire lives in `data`, but status and the two client
 * timestamps are kept in columns as well: the client updates those through
 * questionnaire_save(), so the columns — not the JSON — are authoritative.
 */
const fromIntakeRow = (r: IntakeRow): Intake => {
  const d = (r.data ?? {}) as Partial<Intake>;
  return {
    id: r.id,
    secret: r.secret,
    clientName: d.clientName ?? '',
    clientEmail: d.clientEmail ?? '',
    clientPhone: d.clientPhone ?? '',
    message: d.message ?? '',
    requestId: d.requestId ?? null,
    code: d.code ?? null,
    status: r.status,
    answers: normalizeAnswers(d.answers),
    createdAt: d.createdAt ?? r.client_updated_at ?? nowIso(),
    updatedAt: d.updatedAt ?? nowIso(),
    savedAt: r.client_updated_at,
    submittedAt: r.submitted_at,
    projectId: d.projectId ?? null,
  };
};

export const SETUP_HINT = 'The database is not set up yet. In Supabase, open SQL Editor → New query, paste the whole of supabase/setup.sql from the CV-Engine repository and click Run. Then reload this page.';

/** Turns raw PostgREST errors into messages that say what to do. */
function friendly(error: { message: string; code?: string }) {
  if (error.code === 'PGRST205' || error.code === '42P01' || /could not find the table|relation .* does not exist|schema cache/i.test(error.message)) return SETUP_HINT;
  if (error.code === '42501' || /row-level security/i.test(error.message)) return 'The database refused this account. Make sure supabase/setup.sql has been run (it adds inbox.ashen@gmail.com to public.admins) and that you are signed in with that email.';
  if (/is_admin|function .* does not exist/i.test(error.message)) return SETUP_HINT;
  return error.message;
}

const check = <T,>(res: { data: T; error: { message: string; code?: string } | null }) => {
  if (res.error) throw new Error(friendly(res.error));
  return res.data;
};

const UNREACHABLE =
  'Cannot reach the accounts service right now. The Supabase project behind CV Engine is paused, starting up, or no longer exists. Wait a minute and try again — if it keeps failing, check the project in the Supabase dashboard.';

const authMessage = (m: string) =>
  // Transport-level failures first: these are not credential problems, and
  // telling someone their password is wrong when the server is down is worse
  // than saying nothing.
  new RegExp(OFFLINE_MARKER).test(m) ||
  /failed to fetch|networkerror|load failed|fetch failed|aborted|timeout|retryable/i.test(m)
    ? UNREACHABLE
    : /invalid login credentials/i.test(m)
    ? 'Email or password is incorrect. First time here? Choose “Set up the admin account” to create it.'
    : /email not confirmed/i.test(m)
      ? 'Please confirm your email first — open the confirmation link Supabase sent to your inbox, then sign in.'
      : /user already registered/i.test(m)
        ? 'This account already exists — choose “Sign in” instead.'
        : /signups? not allowed|signup is disabled/i.test(m)
          ? 'New sign-ups are switched off in Supabase. Sign in with the existing admin account.'
          : m;

class SupabaseRepo implements Repo {
  constructor(private userId: string) {}
  async listProjects() {
    const rows = check(await supabase().from('projects').select('*').order('updated_at', { ascending: false }));
    return (rows as ProjectRow[]).map(fromProject);
  }
  async getProject(id: string) {
    const row = check(await supabase().from('projects').select('*').eq('id', id).maybeSingle());
    return row ? fromProject(row as ProjectRow) : null;
  }
  async saveProject(p: Project) {
    const row = check(await supabase().from('projects').upsert(toProject(p, this.userId)).select().single());
    notifyChange({ type: 'project', id: p.id });
    return fromProject(row as ProjectRow);
  }
  async deleteProject(id: string) {
    check(await supabase().from('projects').delete().eq('id', id));
  }
  async listDocuments(projectId?: string) {
    let q = supabase().from('documents').select('*').order('updated_at', { ascending: false });
    if (projectId) q = q.eq('project_id', projectId);
    return (check(await q) as DocRow[]).map(fromDoc);
  }
  async getDocument(id: string) {
    const row = check(await supabase().from('documents').select('*').eq('id', id).maybeSingle());
    return row ? fromDoc(row as DocRow) : null;
  }
  async saveDocument(d: DocumentRecord) {
    const row = check(await supabase().from('documents').upsert(toDoc(d, this.userId)).select().single());
    await supabase().from('projects').update({ updated_at: nowIso() }).eq('id', d.projectId);
    notifyChange({ type: 'document', id: d.id });
    return fromDoc(row as DocRow);
  }
  async deleteDocument(id: string) {
    check(await supabase().from('documents').delete().eq('id', id));
  }
  async listRequests() {
    const rows = check(await supabase().from('template_requests').select('id, data').order('updated_at', { ascending: false })) as { data: TemplateRequest }[];
    return rows.map((r) => r.data);
  }
  async saveRequest(r: TemplateRequest) {
    const next = { ...r, updatedAt: nowIso() };
    check(await supabase().from('template_requests').upsert({ id: r.id, owner_id: this.userId, data: next, updated_at: next.updatedAt }));
    return next;
  }
  async deleteRequest(id: string) {
    check(await supabase().from('template_requests').delete().eq('id', id));
  }
  async listIntakes() {
    const rows = check(
      await supabase().from('questionnaires').select('id, secret, status, data, client_updated_at, submitted_at').order('updated_at', { ascending: false }).limit(500),
    ) as IntakeRow[];
    return rows.map(fromIntakeRow);
  }
  async saveIntake(i: Intake, opts: { answers?: boolean } = {}) {
    const next: Intake = { ...i, updatedAt: nowIso() };
    const { answers, ...meta } = next;
    check(
      await supabase().rpc('questionnaire_admin_save', {
        p_id: next.id,
        p_secret: next.secret,
        p_meta: meta,
        p_status: next.status,
        p_answers: opts.answers ? answers : null,
        p_submitted_at: next.submittedAt,
        p_client_updated_at: next.savedAt,
      }),
    );
    return next;
  }
  async deleteIntake(id: string) {
    check(await supabase().from('questionnaires').delete().eq('id', id));
  }
  watchIntakes(cb: () => void) {
    const channel = supabase()
      .channel(`questionnaires:${this.userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'questionnaires' }, () => cb())
      .subscribe();
    return () => void supabase().removeChannel(channel);
  }
  async listSubmittedSelections() {
    const rows = check(await supabase().from('template_selections').select('*').order('created_at', { ascending: false }).limit(500)) as {
      request_id: string; design_id: string; client_name: string; client_email: string; client_phone: string; notes: string; created_at: string;
    }[];
    return rows.map((r) => ({ requestId: r.request_id, designId: r.design_id, name: r.client_name, email: r.client_email, phone: r.client_phone, notes: r.notes, at: r.created_at }));
  }
}

const toUser = (u: { id: string; email?: string; user_metadata?: Record<string, unknown> }): AuthUser => ({
  id: u.id,
  email: u.email ?? '',
  name: (u.user_metadata?.name as string) || (u.email ?? '').split('@')[0] || 'You',
  mode: 'cloud',
});

export const supabaseAuth: AuthBackend = {
  mode: 'cloud',
  async current() {
    const { data } = await supabase().auth.getSession();
    return data.session?.user ? toUser(data.session.user) : null;
  },
  async signIn(email, password) {
    const { data, error } = await supabase().auth.signInWithPassword({ email, password });
    if (error) throw new Error(authMessage(error.message));
    return toUser(data.user);
  },
  async signUp(name, email, password) {
    const { data, error } = await supabase().auth.signUp({
      email,
      password,
      options: { data: { name }, emailRedirectTo: typeof window !== 'undefined' ? `${window.location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/dashboard` : undefined },
    });
    if (error) throw new Error(authMessage(error.message));
    if (!data.session || !data.user) return { pendingConfirmation: true };
    return toUser(data.user);
  },
  async signOut() {
    await supabase().auth.signOut();
  },
  async resetPassword(email) {
    const { error } = await supabase().auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/login` });
    if (error) throw new Error(error.message);
  },
  repo(user) {
    return new SupabaseRepo(user.id);
  },
  onChange(cb) {
    const { data } = supabase().auth.onAuthStateChange((_e, session) => cb(session?.user ? toUser(session.user) : null));
    return () => data.subscription.unsubscribe();
  },
};
