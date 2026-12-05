import { cloudEnabled } from './store';
import { supabase } from './store/supabase';
import { OFFLINE_MARKER } from './store/health';
import { draftKey, normalizeAnswers, type IntakeAnswers, type IntakeLink, type IntakeStatus } from './questionnaire';

/**
 * How the client's questionnaire page talks to the outside world.
 *
 * Nothing here needs a login: the link carries the row id and its secret, and
 * the database only exposes two security-definer functions that check that
 * secret (supabase/migrations/0003_questionnaires.sql). Every route is
 * optional — answers are always kept in the client's own browser first, so the
 * form keeps working when the database or the network is unavailable.
 */

export type RemoteIntake = { answers: IntakeAnswers; status: IntakeStatus; savedAt: string | null; submittedAt: string | null };

const TIMEOUT = 15_000;

const withTimeout = () => {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT);
  return { signal: ac.signal, done: () => clearTimeout(t) };
};

export const cloudAvailable = () => cloudEnabled;

/** Reads the answers already saved online for this link. */
export async function openRemote(link: Pick<IntakeLink, 'id' | 'secret'>): Promise<RemoteIntake | null> {
  if (!cloudEnabled) return null;
  const { signal, done } = withTimeout();
  try {
    const { data, error } = await supabase().rpc('questionnaire_open', { p_id: link.id, p_secret: link.secret }).abortSignal(signal);
    if (error) throw new Error(error.message);
    if (!data) return null;
    const row = data as { data?: { answers?: unknown }; status?: IntakeStatus; client_updated_at?: string | null; submitted_at?: string | null };
    return {
      answers: normalizeAnswers(row.data?.answers),
      status: row.status ?? 'sent',
      savedAt: row.client_updated_at ?? null,
      submittedAt: row.submitted_at ?? null,
    };
  } finally {
    done();
  }
}

/**
 * Saves the client's answers online. `submit` marks the questionnaire finished;
 * the client may still come back and change it afterwards.
 */
export async function saveRemote(link: Pick<IntakeLink, 'id' | 'secret'>, answers: IntakeAnswers, submit = false): Promise<RemoteIntake> {
  if (!cloudEnabled) throw new Error('This questionnaire is not connected to the database.');
  const { signal, done } = withTimeout();
  try {
    const { data, error } = await supabase()
      .rpc('questionnaire_save', { p_id: link.id, p_secret: link.secret, p_data: { answers }, p_submit: submit })
      .abortSignal(signal);
    if (error) throw new Error(saveMessage(error.message));
    const row = (data ?? {}) as { status?: IntakeStatus; client_updated_at?: string | null; submitted_at?: string | null };
    return { answers, status: row.status ?? (submit ? 'submitted' : 'in-progress'), savedAt: row.client_updated_at ?? new Date().toISOString(), submittedAt: row.submitted_at ?? null };
  } finally {
    done();
  }
}

/** Turns raw PostgREST errors into something a client can act on. */
function saveMessage(m: string) {
  // guardedFetch (lib/store/health.ts) marks a backend that is down or
  // unreachable, rather than letting the call fail as a bare "Failed to fetch".
  if (new RegExp(OFFLINE_MARKER).test(m)) return 'Our server is not answering right now. Your answers are safe in this browser — try Save again in a few minutes, or use “Send by email” below.';
  if (/invalid questionnaire link/i.test(m)) return 'This questionnaire link is no longer valid. Please ask us for a new one.';
  if (/too large/i.test(m)) return 'These answers are too long to save. Please shorten the longest ones and try again.';
  if (/could not find the function|schema cache|pgrst202/i.test(m)) return 'The questionnaire is not set up on the server yet. Your answers are saved in this browser — please use “Send by email” below.';
  if (/failed to fetch|networkerror|load failed|aborted|signal is aborted/i.test(m)) return 'We could not reach the server. Your answers are safe in this browser — check your connection and press Save again.';
  return m;
}

/** Emails the admin a copy, so the answers arrive even with no database. */
export async function emailAdmin(subject: string, body: string, from: { name: string; email: string; phone: string }): Promise<boolean> {
  const key = process.env.NEXT_PUBLIC_WEB3FORMS_KEY;
  if (!key) return false;
  try {
    const res = await fetch('https://api.web3forms.com/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        access_key: key,
        subject,
        from_name: 'CV Engine questionnaire',
        name: from.name,
        email: from.email || undefined,
        phone: from.phone,
        answers: body.slice(0, 40_000),
      }),
    });
    return res.ok && ((await res.json()) as { success?: boolean }).success === true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------- the client's own browser */

export type LocalDraft = { answers: IntakeAnswers; at: string; submittedAt: string | null };

/** Keeps the answers in this browser, so a lost connection never loses work. */
export function saveDraft(id: string, draft: LocalDraft) {
  try {
    localStorage.setItem(draftKey(id), JSON.stringify(draft));
  } catch {
    /* private mode or a full quota: the cloud copy and the email still work */
  }
}

export function loadDraft(id: string): LocalDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(id));
    if (!raw) return null;
    const j = JSON.parse(raw) as Partial<LocalDraft>;
    return { answers: normalizeAnswers(j.answers), at: typeof j.at === 'string' ? j.at : '', submittedAt: typeof j.submittedAt === 'string' ? j.submittedAt : null };
  } catch {
    return null;
  }
}
