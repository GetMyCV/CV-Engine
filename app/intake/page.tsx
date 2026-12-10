'use client';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import { RequireAuth } from '@/components/AuthProvider';
import { PartAnswers } from '@/components/intake/PartEditor';
import Modal from '@/components/ui/Modal';
import Icon from '@/components/ui/Icon';
import { TextArea, TextInput } from '@/components/ui/fields';
import { useToast } from '@/components/ui/Toast';
import { PRIMARY_ADMIN } from '@/lib/admin';
import { docHref, newDocument, newProject } from '@/lib/projects';
import { guessRegion, intakeToCv, intakeToText, projectNotes } from '@/lib/intake-to-cv';
import {
  ANSWERS_PREFIX,
  DEFAULT_INTAKE_MESSAGE,
  INTAKE_STATUS,
  PARTS,
  QUESTION_COUNT,
  decodeAnswers,
  firstName,
  intakeLinkPath,
  intakeLinkUrl,
  newIntake,
  overallProgress,
  type Intake,
  type IntakeStatus,
} from '@/lib/questionnaire';
import type { AuthUser, Repo } from '@/lib/store';
import { cloudEnabled } from '@/lib/store';
import { saveShortLink, shortUrl } from '@/lib/short-links';
import { cx } from '@/lib/utils';
import type { TemplateRequest } from '@/lib/requests';
import { pairIntakeWithRequest, pairableRequests, rankForClient, unpairIntake } from '@/lib/client-journey';
import LinkClientDialog from '@/components/project/LinkClientDialog';
import {
  attachToProject,
  detachFromProject,
  projectProblem,
  rankProjectsForClient,
  type Attachable,
} from '@/lib/client-journey';
import PickProjectDialog from '@/components/project/PickProjectDialog';
import { focusRing, useFocusRow } from '@/components/useFocusRow';
import type { Project } from '@/lib/types';

/**
 * The administrator's questionnaire inbox.
 *
 * One row per client. Progress updates by itself as the client types and
 * saves — through Supabase Realtime where it is available, and a quiet poll
 * every 20 seconds as a backstop. "Generate the CV" turns the answers into a
 * project with a CV draft already filled in.
 */
export default function IntakePage() {
  return (
    <AppShell>
      <RequireAuth>
        {(ctx) => (
          <Suspense>
            <Intakes {...ctx} />
          </Suspense>
        )}
      </RequireAuth>
    </AppShell>
  );
}

const POLL_MS = 20_000;

function Intakes({ user, repo }: { user: AuthUser; repo: Repo }) {
  const toast = useToast();
  const router = useRouter();
  const [list, setList] = useState<Intake[] | null>(null);
  const [editing, setEditing] = useState<Intake | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [code, setCode] = useState('');
  const [filter, setFilter] = useState<IntakeStatus | 'all'>('all');
  const [liveAt, setLiveAt] = useState<string | null>(null);
  /** Every template request, so a questionnaire can be joined to one. */
  const [requests, setRequests] = useState<TemplateRequest[]>([]);
  const [pairing, setPairing] = useState<Intake | null>(null);
  /** Every project, so a questionnaire can be put into one that already exists. */
  const [projects, setProjects] = useState<Project[]>([]);
  const [picking, setPicking] = useState<Intake | null>(null);

  const load = useCallback(async () => {
    const [rows, reqs] = await Promise.all([repo.listIntakes(), repo.listRequests().catch(() => [] as TemplateRequest[])]);
    setList(rows);
    setRequests(reqs);
    setProjects(await repo.listProjects().catch(() => [] as Project[]));
    setLiveAt(new Date().toISOString());
    return rows;
  }, [repo]);

  /**
   * Joining a questionnaire to the template request sent to the same client.
   * The two only know each other when the questionnaire was raised from the
   * request; sent separately, this is what puts them together.
   */
  const pairWith = async (intake: Intake, request: TemplateRequest) => {
    try {
      await pairIntakeWithRequest(repo, intake, request, list ?? []);
      setPairing(null);
      toast('Linked to the template request', 'success');
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not link them', 'error');
    }
  };

  /**
   * Putting a questionnaire into a project that already exists, and taking
   * it back out. A template request joined to it comes along either way.
   */
  const addToProject = async (intake: Intake, project: Project) => {
    try {
      await attachToProject(repo, { kind: 'intake', value: intake }, project, requests, list ?? []);
      setPicking(null);
      toast(`Added to ${project.name}`, 'success');
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not add it to that project', 'error');
    }
  };

  const takeOutOfProject = async (intake: Intake) => {
    try {
      await detachFromProject(repo, { kind: 'intake', value: intake }, requests, list ?? []);
      toast('Taken out of the project', 'success');
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not take it out', 'error');
    }
  };

  const unpair = async (intake: Intake) => {
    try {
      await unpairIntake(repo, intake);
      toast('Separated from the template request', 'success');
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not separate them', 'error');
    }
  };

  useEffect(() => {
    load().catch((e) => toast(e instanceof Error ? e.message : 'Could not load questionnaires', 'error'));
  }, [load, toast]);

  // Live: Supabase Realtime, plus a poll in case Realtime is switched off.
  const known = useRef(new Map<string, string>());
  useEffect(() => {
    if (!list) return;
    const next = new Map<string, string>();
    for (const i of list) next.set(i.id, `${i.status}|${i.savedAt ?? ''}`);
    if (known.current.size) {
      for (const [id, sig] of next) {
        const before = known.current.get(id);
        if (before && before !== sig) {
          const row = list.find((x) => x.id === id);
          if (row) toast(`${row.clientName || 'A client'} ${row.status === 'submitted' ? 'has sent their answers' : 'is filling the questionnaire'}`, 'success');
        }
      }
    }
    known.current = next;
  }, [list, toast]);

  useEffect(() => {
    const stop = repo.watchIntakes?.(() => void load().catch(() => {}));
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load().catch(() => {});
    }, POLL_MS);
    return () => {
      stop?.();
      clearInterval(timer);
    };
  }, [repo, load]);

  /**
   * Saves the questionnaire and points its short link at the current path.
   * The code is reused, so a client who already has the address keeps it even
   * after their name or the greeting changes. A short link that cannot be
   * written is not fatal — the full link still works — so it only warns.
   */
  const save = async (i: Intake) => {
    let next = i;
    if (cloudEnabled) {
      try {
        const code = await saveShortLink(intakeLinkPath(i, PRIMARY_ADMIN, i.clientPhone), { code: i.code, kind: 'questionnaire', label: i.clientName });
        next = { ...i, code };
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Could not make a short link — the full link still works.', 'error');
      }
    }
    await repo.saveIntake(next);
    await load();
  };

  /** Builds the CV project and the CV draft from the client's answers. */
  const generate = async (i: Intake) => {
    const a = i.answers;
    const name = a.fields['contact.fullName']?.trim() || i.clientName || 'Client';
    const role = (a.fields['target.titles'] ?? '').split(/[,\n]/)[0]?.trim() ?? '';
    const cv = intakeToCv(i);
    const project = await repo.saveProject(
      newProject(user.id, {
        name: `CV — ${name}${role ? ` (${role})` : ''}`,
        targetRole: role,
        region: guessRegion(a),
        jobDescription: a.fields['target.adverts'] ?? '',
        notes: projectNotes(i),
      }),
    );
    const doc = await repo.saveDocument(newDocument(project, 'cv', `CV — ${name}`, cv));
    await repo.saveIntake({ ...i, status: 'used', projectId: project.id });
    // Keep the three in step: the template request this questionnaire came
    // from now belongs to the project as well.
    if (i.requestId) {
      const request = (await repo.listRequests().catch(() => [])).find((r) => r.id === i.requestId && !r.projectId);
      if (request) await repo.saveRequest({ ...request, projectId: project.id });
    }
    await load();
    toast('CV draft created from the questionnaire', 'success');
    router.push(docHref(doc));
  };

  // A project links straight to its client's questionnaire: /intake/?open=<id>.
  const focused = useFocusRow(list !== null, () => setFilter('all'));

  const shown = useMemo(() => (list ?? []).filter((i) => filter === 'all' || i.status === filter), [list, filter]);
  const counts = useMemo(() => {
    const c: Partial<Record<IntakeStatus, number>> = {};
    for (const i of list ?? []) c[i.status] = (c[i.status] ?? 0) + 1;
    return c;
  }, [list]);
  const open = list?.find((i) => i.id === viewing) ?? null;

  const importCode = async () => {
    const parsed = decodeAnswers(code);
    if (!parsed) return toast('That code is not valid — it should start with CVQ1.', 'error');
    const existing = (list ?? []).find((i) => i.id === parsed.id);
    const base = existing ?? newIntake({ id: parsed.id, clientName: parsed.name, message: '(created from the answers code the client sent)' });
    await repo.saveIntake(
      {
        ...base,
        clientName: base.clientName || parsed.name,
        answers: parsed.answers,
        status: base.status === 'used' ? 'used' : 'submitted',
        savedAt: parsed.at,
        submittedAt: base.submittedAt ?? parsed.at,
      },
      { answers: true },
    );
    setImporting(false);
    setCode('');
    await load();
    toast(`Loaded ${parsed.name || 'the client'}’s answers`, 'success');
  };

  return (
    <div className="container-app py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold">Client questionnaires</h1>
          <p className="text-sm text-ink-mute">
            Send a client one link with all {QUESTION_COUNT} CV questions. They can save, come back and change anything — their answers appear here as they go.
          </p>
        </div>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => setImporting(true)}>
            <Icon name="download" /> Paste answers code
          </button>
          <button className="btn-primary" onClick={() => setEditing(newIntake())}>
            <Icon name="plus" /> New questionnaire
          </button>
        </div>
      </div>

      {!cloudEnabled && (
        <div role="status" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          This browser is in local mode, so clients cannot save answers online. Their questionnaire still works — it emails you the answers and offers an answers code you can paste in here. Connect
          Supabase to watch answers arrive live.
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {(['all', 'sent', 'in-progress', 'submitted', 'used'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={cx('rounded-full px-3 py-1 text-xs font-semibold', filter === s ? 'bg-ink text-white' : 'bg-white text-ink-soft ring-1 ring-slate-200 hover:bg-slate-50')}
          >
            {s === 'all' ? `All (${list?.length ?? 0})` : `${INTAKE_STATUS[s].label} (${counts[s] ?? 0})`}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-2 text-xs text-ink-mute">
          <span className={cx('h-2 w-2 rounded-full', cloudEnabled ? 'bg-emerald-500' : 'bg-slate-300')} aria-hidden />
          {cloudEnabled ? 'Live' : 'Local only'}
          {liveAt && ` · checked ${new Date(liveAt).toLocaleTimeString()}`}
          <button className="btn-ghost btn-sm" onClick={() => load()}>
            ↻ Refresh
          </button>
        </span>
      </div>

      {list === null ? (
        <p className="mt-8 animate-pulse text-sm text-ink-mute">Loading…</p>
      ) : list.length === 0 ? (
        <div className="card mt-6 p-10 text-center">
          <div className="text-4xl" aria-hidden>
            📝
          </div>
          <h2 className="mt-3 font-display text-xl font-semibold">No questionnaires yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-ink-mute">
            Create one, send the link on WhatsApp, and every answer lands here. One click then turns them into a CV draft with the sections already filled in.
          </p>
          <button className="btn-primary mt-5" onClick={() => setEditing(newIntake())}>
            <Icon name="plus" /> New questionnaire
          </button>
        </div>
      ) : (
        <div className="mt-6 space-y-3">
          {shown.map((i) => (
            <IntakeCard
              key={i.id}
              intake={i}
              onView={() => setViewing(i.id)}
              onEdit={() => setEditing(i)}
              onGenerate={() => generate(i)}
              onOpenProject={() => router.push(`/project?id=${i.projectId}`)}
              onDelete={async () => {
                if (!confirm(`Delete the questionnaire for ${i.clientName || 'this client'}? Their answers will be lost.`)) return;
                await repo.deleteIntake(i.id);
                await load();
              }}
              onCopied={() => toast('Questionnaire link copied', 'success')}
              onStatus={(status) => save({ ...i, status })}
              onShorten={() => save(i)}
              request={requests.find((r) => r.id === i.requestId) ?? null}
              pairable={pairableRequests(i, requests, list ?? []).length}
              onPair={() => setPairing(i)}
              project={projects.find((p) => p.id === i.projectId) ?? null}
              onPickProject={() => setPicking(i)}
              focused={focused === i.id}
              onLeaveProject={() => takeOutOfProject(i)}
              onUnpair={() => unpair(i)}
            />
          ))}
        </div>
      )}

      {picking && (
        <PickProjectDialog
          noun="questionnaire"
          clientName={picking.clientName}
          currentId={picking.projectId}
          projects={rankProjectsForClient(
            { name: picking.clientName, email: picking.clientEmail, phone: picking.clientPhone },
            projects,
          )}
          problemOf={(p) => projectProblem({ kind: 'intake', value: picking } as Attachable, p, requests, list ?? [])}
          onClose={() => setPicking(null)}
          onPick={(p) => addToProject(picking, p)}
        />
      )}

      {pairing && (
        <LinkClientDialog
          kind="templates"
          requests={rankForClient(
            { name: pairing.clientName, email: pairing.clientEmail, phone: pairing.clientPhone },
            pairableRequests(pairing, requests, list ?? []),
          )}
          intakes={[]}
          title="Link the template request"
          intro={(count, noun) =>
            `${count === 1 ? `This is the one ${noun}` : `These are the ${count} ${noun}s`} that could belong to this client, the likeliest first. Linking fills in whatever either side is missing — contact details, and the project if one of them has one.`
          }
          empty={(noun) => `There is no ${noun} left to link: every one is already joined to a questionnaire.`}
          onClose={() => setPairing(null)}
          onLink={async (choice) => {
            if (choice.kind === 'request') await pairWith(pairing, choice.value);
          }}
        />
      )}

      {editing && (
        <IntakeEditor
          initial={editing}
          onClose={() => setEditing(null)}
          onSave={async (i) => {
            await save(i);
            setEditing(null);
            toast('Saved — now send the link to your client.', 'success');
          }}
        />
      )}

      {open && <AnswersModal intake={open} onClose={() => setViewing(null)} onGenerate={() => generate(open)} onCopied={(what) => toast(`${what} copied`, 'success')} />}

      <Modal
        open={importing}
        onClose={() => setImporting(false)}
        title="Paste a client’s answers code"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setImporting(false)}>
              Cancel
            </button>
            <button className="btn-primary" onClick={importCode}>
              Load answers
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">
          If a client could not save online, their questionnaire offers them an answers code starting with <code>{ANSWERS_PREFIX}</code>. Paste it here and every answer is loaded, ready to turn into a
          CV.
        </p>
        <textarea className="input mt-3 min-h-[120px] font-mono text-xs" value={code} onChange={(e) => setCode(e.target.value)} placeholder={`${ANSWERS_PREFIX}…`} />
      </Modal>
    </div>
  );
}

/* ------------------------------------------------------------------- card */

function IntakeCard({
  intake,
  onView,
  onEdit,
  onGenerate,
  onOpenProject,
  onDelete,
  onCopied,
  onStatus,
  onShorten,
  request,
  pairable,
  onPair,
  onUnpair,
  project,
  onPickProject,
  onLeaveProject,
  focused,
}: {
  intake: Intake;
  onView: () => void;
  onEdit: () => void;
  onGenerate: () => void;
  onOpenProject: () => void;
  onDelete: () => void;
  onCopied: () => void;
  onStatus: (s: IntakeStatus) => void;
  onShorten: () => void;
  /** The template request this questionnaire is joined to, if any. */
  request: TemplateRequest | null;
  /** How many requests it could be joined to, so the offer only shows when there are some. */
  pairable: number;
  onPair: () => void;
  onUnpair: () => Promise<void>;
  /** The CV project this questionnaire is in, if any. */
  project: Project | null;
  onPickProject: () => void;
  onLeaveProject: () => Promise<void>;
  /** True when a project sent the admin straight to this row. */
  focused: boolean;
}) {
  const longUrl = intakeLinkUrl(intake, PRIMARY_ADMIN, intake.clientPhone);
  const url = intake.code ? shortUrl(intake.code) : longUrl;
  const st = INTAKE_STATUS[intake.status];
  const p = overallProgress(intake.answers);
  const first = firstName(intake.clientName) || 'there';
  const text = `Hi ${first}, please fill in your CV questionnaire here — you can save it and come back any time: ${url}`;
  const phone = intake.clientPhone.replace(/\D/g, '');
  return (
    <div id={`row-${intake.id}`} className={cx('card p-4', focusRing(focused))}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{intake.clientName || 'Unnamed client'}</h3>
        <span className={cx('chip', st.className)}>{st.label}</span>
        <span className="text-xs text-ink-mute">
          {p.answered}/{p.total} answered
          {intake.savedAt && ` · last saved ${new Date(intake.savedAt).toLocaleString()}`}
        </span>
      </div>
      <p className="text-xs text-ink-mute">{[intake.clientEmail, intake.clientPhone].filter(Boolean).join(' · ')}</p>
      <p className="mt-1 break-all text-xs">
        {intake.code ? (
          <span className="font-mono text-brand-700">{url.replace(/^https?:\/\//, '')}</span>
        ) : (
          <button className="font-semibold text-brand-700 hover:underline" onClick={onShorten}>
            Make a short link
          </button>
        )}
      </p>

      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={p.percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${intake.clientName} progress`}>
        <div className={cx('h-full rounded-full transition-all', intake.status === 'submitted' || intake.status === 'used' ? 'bg-emerald-500' : 'bg-brand-500')} style={{ width: `${Math.max(p.percent, 2)}%` }} />
      </div>

      {/* Which CV project this questionnaire belongs to, and how to change it. */}
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-mute">
        {project ? (
          <>
            <Link className="chip bg-slate-100 text-slate-600 hover:bg-slate-200" href={`/project?id=${project.id}`}>
              In {project.name}
            </Link>
            <button className="underline hover:text-ink" onClick={onPickProject}>
              Move
            </button>
            <button className="underline hover:text-ink" onClick={onLeaveProject}>
              Take out
            </button>
          </>
        ) : (
          <>
            <button className="font-medium text-brand-600 underline hover:text-brand-700" onClick={onPickProject}>
              Add to an existing project
            </button>{' '}
            if this client already has one.
          </>
        )}
      </p>

      {/* The other half of this client's journey, and the way to join it. */}
      {request ? (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
          <span className="chip bg-brand-50 text-brand-700">Template request</span>
          <span>
            {request.selection ? `${request.clientName || request.selection.name} chose a template` : `Sent to ${request.clientName || 'the client'} · no choice yet`}
          </span>
          <button className="text-ink-mute underline hover:text-ink" onClick={onUnpair}>
            Separate
          </button>
        </p>
      ) : (
        pairable > 0 && (
          <p className="mt-2 text-xs text-ink-mute">
            <button className="font-medium text-brand-600 underline hover:text-brand-700" onClick={onPair}>
              Link the template request ({pairable})
            </button>{' '}
            sent to this client separately.
          </p>
        )
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {p.answered > 0 && (
          <button className="btn-secondary btn-sm" onClick={onView}>
            <Icon name="eye" className="h-3.5 w-3.5" /> Read the answers
          </button>
        )}
        {intake.projectId ? (
          <button className="btn-primary btn-sm" onClick={onOpenProject}>
            Open CV project
          </button>
        ) : (
          p.answered > 2 && (
            <button className="btn-primary btn-sm" onClick={onGenerate}>
              <Icon name="sparkles" className="h-3.5 w-3.5" /> Generate the CV
            </button>
          )
        )}
        <button
          className="btn-secondary btn-sm"
          onClick={async () => {
            await navigator.clipboard.writeText(url);
            onCopied();
          }}
        >
          <Icon name="copy" className="h-3.5 w-3.5" /> Copy link
        </button>
        {phone && (
          <a className="btn-secondary btn-sm" href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
            WhatsApp
          </a>
        )}
        {intake.clientEmail && (
          <a className="btn-secondary btn-sm" href={`mailto:${encodeURIComponent(intake.clientEmail)}?subject=${encodeURIComponent('Your CV questionnaire')}&body=${encodeURIComponent(`${text}\n`)}`}>
            Email
          </a>
        )}
        <a className="btn-ghost btn-sm" href={url} target="_blank" rel="noreferrer">
          Open as the client
        </a>
        <button className="btn-ghost btn-sm" onClick={onEdit}>
          Edit
        </button>
        <select className="input w-auto py-1 text-xs" value={intake.status} onChange={(e) => onStatus(e.target.value as IntakeStatus)} aria-label="Status">
          {(Object.keys(INTAKE_STATUS) as IntakeStatus[]).map((s) => (
            <option key={s} value={s}>
              {INTAKE_STATUS[s].label}
            </option>
          ))}
        </select>
        <button className="btn-ghost btn-sm text-red-600" onClick={onDelete} aria-label="Delete questionnaire">
          <Icon name="trash" className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- editor */

function IntakeEditor({ initial, onClose, onSave }: { initial: Intake; onClose: () => void; onSave: (i: Intake) => void }) {
  const [i, setI] = useState(initial);
  const up = (patch: Partial<Intake>) => setI((x) => ({ ...x, ...patch }));
  return (
    <Modal
      open
      onClose={onClose}
      title={initial.clientName ? `Questionnaire for ${initial.clientName}` : 'New client questionnaire'}
      wide
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!i.clientName.trim()} onClick={() => onSave(i)}>
            Save
          </button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <TextInput label="Client name" value={i.clientName} onChange={(v) => up({ clientName: v })} />
        <TextInput label="Client email (optional)" type="email" value={i.clientEmail} onChange={(v) => up({ clientEmail: v })} />
        <TextInput label="WhatsApp / phone (optional)" type="tel" value={i.clientPhone} onChange={(v) => up({ clientPhone: v })} hint="With country code, e.g. +94 77 123 4567" />
        <TextArea className="sm:col-span-3" label="Greeting shown at the top of their questionnaire" value={i.message} onChange={(v) => up({ message: v })} rows={5} />
      </div>
      <button className="btn-ghost btn-sm mt-2" onClick={() => up({ message: DEFAULT_INTAKE_MESSAGE })}>
        Reset the greeting
      </button>
      <p className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-ink-soft">
        The link you send carries this questionnaire’s own secret key, so only the person you send it to can open or change these answers. Clients never sign in.
      </p>
    </Modal>
  );
}

/* --------------------------------------------------------------- answers */

function AnswersModal({ intake, onClose, onGenerate, onCopied }: { intake: Intake; onClose: () => void; onGenerate: () => void; onCopied: (what: string) => void }) {
  const p = overallProgress(intake.answers);
  const text = intakeToText(intake);
  return (
    <Modal
      open
      onClose={onClose}
      title={`${intake.clientName || 'Client'} — ${p.answered}/${p.total} answered`}
      wide="xl"
      footer={
        <>
          <button
            className="btn-secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(text);
              onCopied('Answers');
            }}
          >
            <Icon name="copy" className="h-3.5 w-3.5" /> Copy as text
          </button>
          <button className="btn-secondary" onClick={onClose}>
            Close
          </button>
          {!intake.projectId && (
            <button className="btn-primary" onClick={onGenerate}>
              <Icon name="sparkles" className="h-3.5 w-3.5" /> Generate the CV
            </button>
          )}
        </>
      }
    >
      <div>
        {intake.status === 'in-progress' && (
          <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            The client is still filling this in — they last saved {intake.savedAt ? new Date(intake.savedAt).toLocaleString() : 'a moment ago'}. You can already generate the CV and the rest will
            follow.
          </p>
        )}
        {PARTS.map((part) => (
          <PartAnswers key={part.id} part={part} answers={intake.answers} />
        ))}
        {p.answered === 0 && <p className="py-8 text-center text-sm text-ink-mute">Nothing answered yet.</p>}
      </div>
    </Modal>
  );
}
