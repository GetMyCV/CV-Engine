'use client';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import PartEditor from '@/components/intake/PartEditor';
import { emailAdmin, cloudAvailable, loadDraft, openRemote, saveDraft, saveRemote } from '@/lib/intake-api';
import {
  ANSWERS_PREFIX,
  PARTS,
  QUESTION_COUNT,
  answersToText,
  decodeIntakeLink,
  emptyAnswers,
  encodeAnswers,
  firstName,
  missingRequired,
  overallProgress,
  partProgress,
  type IntakeAnswers,
  type IntakeStatus,
} from '@/lib/questionnaire';
import { cx } from '@/lib/utils';

/**
 * The client's questionnaire. Reached only through the link the administrator
 * sends — no sign-in, no navigation, nothing else of the app.
 *
 * Answers are kept in three places, strongest last: this browser (every
 * keystroke, so nothing is ever lost), the database (each Save, so the admin
 * sees progress as it happens) and the admin's inbox (on Send). The client can
 * leave and come back to the same link as often as they like, and can still
 * change answers after sending.
 */

/**
 * `at` is the last time the answers reached somewhere the administrator can see
 * them. The copy in this browser is not that, so a resumed draft counts as
 * `dirty` until it has been saved or sent — the button must never tell the
 * client their answers are with us when they are not.
 */
type SaveState = { at: string | null; busy: boolean; error: string | null; dirty: boolean };

function Questionnaire() {
  const token = useSearchParams().get('q') ?? '';
  const link = useMemo(() => decodeIntakeLink(token), [token]);

  const [answers, setAnswers] = useState<IntakeAnswers>(emptyAnswers);
  const [loaded, setLoaded] = useState(false);
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState<IntakeStatus>('sent');
  const [save, setSave] = useState<SaveState>({ at: null, busy: false, error: null, dirty: false });
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [sendFailed, setSendFailed] = useState(false);
  const [showRequired, setShowRequired] = useState(false);
  const [copied, setCopied] = useState(false);
  const top = useRef<HTMLDivElement>(null);

  /* ------------------------------------------------- load what we have */
  useEffect(() => {
    if (!link) return;
    let alive = true;
    (async () => {
      const draft = loadDraft(link.id);
      const remote = await openRemote(link).catch(() => null);
      if (!alive) return;
      // Whichever copy was written last wins, so answers typed on a phone are
      // not overwritten by an older copy in a laptop browser.
      const useRemote = remote && (!draft || (remote.savedAt ?? '') > (draft.at ?? ''));
      const chosen = useRemote ? remote! : draft;
      if (chosen) setAnswers(chosen.answers);
      // Changes typed but never saved online are still waiting to be sent.
      const unsent = Boolean(draft && (draft.at ?? '') > (remote?.savedAt ?? ''));
      if (remote) {
        setStatus(remote.status);
        setSubmitted(remote.submittedAt);
        setSave((s) => ({ ...s, at: remote.savedAt, dirty: unsent }));
      } else if (draft) {
        setSubmitted(draft.submittedAt);
        setSave((s) => ({ ...s, at: null, dirty: true }));
        if (draft.submittedAt) setStatus('submitted');
      }
      setLoaded(true);
    })();
    return () => {
      alive = false;
    };
  }, [link]);

  /* ------------------------------- keep this browser's copy up to date */
  const persistLocal = useCallback(
    (next: IntakeAnswers) => {
      if (!link) return;
      saveDraft(link.id, { answers: next, at: new Date().toISOString(), submittedAt: submitted });
    },
    [link, submitted],
  );

  const update = useCallback(
    (fn: (a: IntakeAnswers) => IntakeAnswers) => {
      setAnswers((prev) => {
        const next = fn(prev);
        persistLocal(next);
        return next;
      });
      setSave((s) => ({ ...s, dirty: true, error: null }));
    },
    [persistLocal],
  );

  const onField = useCallback((id: string, value: string) => update((a) => ({ ...a, fields: { ...a.fields, [id]: value } })), [update]);
  const onGroup = useCallback((groupId: string, entries: IntakeAnswers['groups'][string]) => update((a) => ({ ...a, groups: { ...a.groups, [groupId]: entries } })), [update]);

  /* --------------------------------------------------------- saving */
  const text = useCallback(
    () =>
      answersToText(answers, [
        `CV questionnaire — ${answers.fields['contact.fullName']?.trim() || link?.name || 'client'}`,
        `${overallProgress(answers).answered} of ${overallProgress(answers).total} questions answered`,
      ]),
    [answers, link?.name],
  );

  const submittedRef = useRef<string | null>(null);
  submittedRef.current = submitted;

  const push = useCallback(
    async (submit: boolean) => {
      if (!link) return false;
      setSave((s) => ({ ...s, busy: true, error: null }));
      let ok = false;
      let message: string | null = null;
      if (cloudAvailable()) {
        try {
          const res = await saveRemote(link, answers, submit);
          setStatus(res.status);
          setSubmitted(res.submittedAt);
          setSave({ at: res.savedAt, busy: false, error: null, dirty: false });
          if (link) saveDraft(link.id, { answers, at: res.savedAt ?? new Date().toISOString(), submittedAt: res.submittedAt });
          ok = true;
        } catch (e) {
          message = e instanceof Error ? e.message : 'Could not save right now.';
        }
      } else {
        message = 'This questionnaire is not connected to our server. Please use “Send by email” below so your answers reach us.';
      }

      // On Send, email a copy as well: the admin then has the answers even if
      // the database is unavailable.
      if (submit) {
        const emailed = await emailAdmin(
          `CV questionnaire ${ok ? 'submitted' : '(server unavailable)'} — ${answers.fields['contact.fullName']?.trim() || link.name || 'client'}`,
          text(),
          { name: answers.fields['contact.fullName']?.trim() || link.name, email: answers.fields['contact.email']?.trim() ?? '', phone: answers.fields['contact.phone']?.trim() ?? '' },
        );
        if (emailed) ok = true;
        if (ok && !submittedRef.current) {
          const now = new Date().toISOString();
          setSubmitted(now);
          setStatus('submitted');
          saveDraft(link.id, { answers, at: now, submittedAt: now });
        }
      }
      if (!ok) setSave((s) => ({ ...s, busy: false, error: message }));
      else setSave((s) => ({ ...s, busy: false, error: null, dirty: false }));
      return ok;
    },
    [link, answers, text],
  );

  // A gentle warning if they close the tab with unsaved changes. The local copy
  // is already written, so this is only about the copy we hold.
  useEffect(() => {
    if (!save.dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [save.dirty]);

  if (!link)
    return (
      <Shell>
        <div className="card mx-auto mt-16 max-w-md p-8 text-center">
          <h1 className="font-display text-xl font-semibold">This questionnaire link is not valid</h1>
          <p className="mt-2 text-sm text-ink-mute">The link may be incomplete — links are long, so please copy the whole thing. Ask us for a fresh link and we will send it again.</p>
        </div>
      </Shell>
    );

  const progress = overallProgress(answers);
  const part = PARTS[step]!;
  const last = step === PARTS.length - 1;
  const missing = missingRequired(answers);
  const greeting = firstName(link.name) ? `Hi ${firstName(link.name)}` : 'Hello';

  const send = async () => {
    if (missing.length) {
      setShowRequired(true);
      setStep(PARTS.findIndex((p) => p.id === missing[0]!.part.id));
      top.current?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const ok = await push(true);
    setSendFailed(!ok);
    if (ok) top.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // Built only after the answers have loaded: the code they carry is stamped
  // with the time, which the server could not have rendered to match.
  const mail = !loaded
    ? ''
    : `mailto:${encodeURIComponent(link.admin)}?subject=${encodeURIComponent(`My CV questionnaire — ${answers.fields['contact.fullName']?.trim() || link.name}`)}&body=${encodeURIComponent(
    `${text().slice(0, 1800)}\n\n--- full answers code (please keep this) ---\n${encodeAnswers(link.id, link.name, answers).slice(0, 4000)}\n`,
  )}`;
  const whatsapp = loaded && link.whatsapp ? `https://wa.me/${link.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(text().slice(0, 2500))}` : '';

  return (
    <Shell>
      <div ref={top} className="container-app max-w-4xl py-6 sm:py-8">
        {/* ----------------------------------------------------- heading */}
        <h1 className="font-display text-2xl font-bold sm:text-3xl">
          {greeting}, let’s build your CV <span aria-hidden>👋</span>
        </h1>
        {link.message && <p className="mt-3 whitespace-pre-line rounded-xl bg-brand-50 p-4 text-sm text-brand-900">{link.message}</p>}

        {submitted && (
          <div role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            <b>Your answers are with us.</b> Sent {new Date(submitted).toLocaleString()}. You can still change anything below — press <b>Save</b> and we will see the update straight away.
          </div>
        )}

        {/* ---------------------------------------------------- progress */}
        <div className="mt-6">
          <div className="flex items-end justify-between gap-3">
            <p className="text-sm font-semibold text-ink-soft">
              {progress.answered} answered so far
              {progress.required > progress.requiredDone && <span className="ml-2 font-normal text-ink-mute">· {progress.required - progress.requiredDone} still needed before you can send</span>}
            </p>
            <p className="text-sm font-bold text-brand-700">{progress.percent}%</p>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={progress.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Questionnaire progress">
            <div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-brand-700 transition-all" style={{ width: `${Math.max(progress.percent, 2)}%` }} />
          </div>
        </div>

        {/* ------------------------------------------------------- steps */}
        <nav className="mt-5 flex gap-2 overflow-x-auto pb-1" aria-label="Questionnaire parts">
          {PARTS.map((p, i) => {
            const pp = partProgress(p, answers);
            return (
              <button
                key={p.id}
                onClick={() => setStep(i)}
                aria-current={i === step ? 'step' : undefined}
                className={cx(
                  'flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition',
                  i === step ? 'bg-ink text-white' : pp.answered > 0 ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-200' : 'bg-white text-ink-soft ring-1 ring-slate-200 hover:bg-slate-50',
                )}
              >
                <span aria-hidden>{pp.done ? '✓' : p.icon}</span>
                <span className="hidden sm:inline">{p.title}</span>
                <span className="sm:hidden">Part {p.number}</span>
              </button>
            );
          })}
        </nav>

        {/* -------------------------------------------------------- part */}
        <div className="card mt-4 p-4 sm:p-6">
          <div className="mb-4 flex items-baseline gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-brand-600">
              Part {part.number} of {PARTS.length}
            </span>
          </div>
          <h2 className="font-display text-xl font-bold">
            <span aria-hidden>{part.icon}</span> {part.title}
          </h2>
          <div className="mt-5">
            {loaded ? (
              <PartEditor part={part} answers={answers} onField={onField} onGroup={onGroup} showRequired={showRequired} />
            ) : (
              <p className="animate-pulse py-10 text-center text-sm text-ink-mute">Loading your answers…</p>
            )}
          </div>
        </div>

        {/* ----------------------------------------------------- actions */}
        <div className="sticky bottom-0 z-10 -mx-4 mt-4 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-secondary" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>
              ← Back
            </button>
            {!last && (
              <button className="btn-primary" onClick={() => setStep((s) => Math.min(PARTS.length - 1, s + 1))}>
                Next: {PARTS[step + 1]!.title} →
              </button>
            )}
            <button className="btn-secondary" onClick={() => push(false)} disabled={save.busy || (!save.dirty && Boolean(save.at))}>
              {save.busy ? 'Saving…' : !save.dirty && save.at ? 'Saved ✓' : 'Save my answers'}
            </button>
            {last && (
              <button className="btn-primary" onClick={send} disabled={save.busy}>
                {submitted ? 'Send the update' : 'Send my answers'} ✓
              </button>
            )}
            <span className="ml-auto text-xs text-ink-mute">
              {save.error ? (
                <span className="font-semibold text-rose-600">{save.error}</span>
              ) : save.dirty ? (
                save.at ? 'Changed since you last saved — press Save' : 'Kept in this browser — press Save so we can see it'
              ) : save.at ? (
                `Saved ${new Date(save.at).toLocaleTimeString()} — we can see your answers`
              ) : (
                'Nothing saved yet'
              )}
            </span>
          </div>
          {showRequired && missing.length > 0 && (
            <p className="mt-2 text-xs font-semibold text-rose-600">
              Please answer {missing.length} more {missing.length === 1 ? 'question' : 'questions'} first: {missing.slice(0, 3).map((m) => `${m.field.label}`).join(', ')}
              {missing.length > 3 ? '…' : ''}
            </p>
          )}
        </div>

        {/* ------------------------------------------------- always-there help */}
        <details className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 text-sm" open={sendFailed || Boolean(save.error)}>
          <summary className="cursor-pointer font-semibold">Other ways to send your answers</summary>
          <p className="mt-2 text-ink-soft">
            Your answers are always kept in this browser, so nothing is lost. If saving does not work — no internet, or our server is busy — you can send them straight to us instead:
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a className="btn-secondary btn-sm" href={mail || undefined} aria-disabled={!mail}>
              Send by email
            </a>
            {whatsapp && (
              <a className="btn-secondary btn-sm" href={whatsapp} target="_blank" rel="noreferrer">
                Send on WhatsApp
              </a>
            )}
            <button
              className="btn-ghost btn-sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(encodeAnswers(link.id, link.name, answers));
                  setCopied(true);
                } catch {
                  /* clipboard unavailable */
                }
              }}
            >
              {copied ? 'Copied ✓' : 'Copy answers code'}
            </button>
          </div>
          <p className="mt-2 text-xs text-ink-mute">
            The answers code starts with <code>{ANSWERS_PREFIX}</code> and holds everything you typed. Paste it to us in a message and we can load it straight into your CV.
          </p>
        </details>

        <p className="mt-6 text-center text-xs text-ink-mute">
          {QUESTION_COUNT} questions in {PARTS.length} short parts. Short answers are fine — write “No” for anything that does not apply.
        </p>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="container-app flex h-14 max-w-4xl items-center gap-2 font-display text-lg font-bold">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-sm text-white">CV</span>
          Your CV questionnaire
        </div>
      </header>
      {children}
    </div>
  );
}

export default function QuestionnairePage() {
  return (
    <Suspense>
      <Questionnaire />
    </Suspense>
  );
}
