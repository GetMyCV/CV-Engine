'use client';
import { useMemo, useState } from 'react';
import Modal from '@/components/ui/Modal';
import Icon from '@/components/ui/Icon';
import { useToast } from '@/components/ui/Toast';
import { cx } from '@/lib/utils';
import { sectionTitle } from '@/lib/cv-model';
import { cvToPlainText } from '@/lib/export/text';
import { runAi } from '@/lib/ai/client';
import { cleanResult, isChange, optimizableUnits, type Unit } from '@/lib/ai/optimize';
import type { CvData, Project, SectionKey } from '@/lib/types';

/**
 * Claude over a CV, with a look at every rewrite before any of it lands.
 *
 * Each piece of writing is sent on its own and compared with what it would
 * replace, because a rewrite is only worth having if you can see what it did.
 * Nothing is written to the CV until Apply, and what Apply writes is one
 * version in the document's history, so the whole batch undoes in one step.
 */
type Row = {
  unit: Unit;
  state: 'waiting' | 'running' | 'done' | 'same' | 'failed';
  after?: string;
  error?: string;
  take: boolean;
};

export default function AiOptimizeDialog({
  cv,
  project,
  only,
  label = 'AI',
  onClose,
  onApply,
}: {
  cv: CvData;
  project: Project | null;
  /** Limit to one section, for the button that sits in a section header. */
  only?: SectionKey;
  /** What to call the model, so a Workers AI deployment is not credited to Claude. */
  label?: string;
  onClose: () => void;
  onApply: (accepted: { id: string; text: string }[]) => Promise<void> | void;
}) {
  const toast = useToast();
  const units = useMemo(() => optimizableUnits(cv).filter((u) => !only || u.section === only), [cv, only]);
  const [rows, setRows] = useState<Row[]>(() => units.map((unit) => ({ unit, state: 'waiting', take: false })));
  const [running, setRunning] = useState(false);
  const [applied, setApplied] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(units.map((u) => u.id)));
  const [open, setOpen] = useState<string | null>(null);

  const started = rows.some((r) => r.state !== 'waiting');
  const ready = rows.filter((r) => r.state === 'done');
  const accepted = ready.filter((r) => r.take);

  const toggle = (id: string, within: Set<string>, set: (s: Set<string>) => void) => {
    const next = new Set(within);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    set(next);
  };

  /** Asks Claude for each chosen unit, a few at a time so one CV is not fifty calls at once. */
  const run = async () => {
    const todo = units.filter((u) => picked.has(u.id));
    if (!todo.length) return;
    setRunning(true);
    setRows(todo.map((unit) => ({ unit, state: 'waiting', take: false })));
    const shared = {
      cv: cvToPlainText(cv),
      targetRole: project?.targetRole ?? '',
      company: project?.company ?? '',
      jobDescription: project?.jobDescription ?? '',
      region: project?.region ?? '',
    };
    const update = (id: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.unit.id === id ? { ...r, ...patch } : r)));

    const queue = [...todo];
    const worker = async () => {
      for (;;) {
        const unit = queue.shift();
        if (!unit) return;
        update(unit.id, { state: 'running' });
        try {
          const raw = await runAi('optimize-unit', {
            ...shared,
            section: String(unit.section),
            shape: unit.shape,
            text: unit.text,
            context: unit.context ?? '',
            ...(unit.current === undefined ? {} : { current: String(unit.current) }),
          });
          const after = cleanResult(raw, unit.shape);
          const changed = isChange(unit.text, after);
          update(unit.id, { state: changed ? 'done' : 'same', after, take: changed });
        } catch (e) {
          update(unit.id, { state: 'failed', error: e instanceof Error ? e.message : `${label} could not be reached` });
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setRunning(false);
  };

  const apply = async () => {
    await onApply(accepted.map((r) => ({ id: r.unit.id, text: r.after! })));
    setApplied(true);
    toast(`Applied ${accepted.length} ${accepted.length === 1 ? 'rewrite' : 'rewrites'}`, 'success');
    onClose();
  };

  const bySection = useMemo(() => {
    const groups = new Map<SectionKey, Row[]>();
    for (const r of rows) groups.set(r.unit.section, [...(groups.get(r.unit.section) ?? []), r]);
    return [...groups.entries()];
  }, [rows]);

  const title = only ? `Optimize ${sectionTitle(cv, only)} with ${label}` : `Optimize this CV with ${label}`;

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      wide="xl"
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            {applied ? 'Close' : 'Cancel'}
          </button>
          {!started ? (
            <button className="btn-primary" disabled={picked.size === 0} onClick={run}>
              <Icon name="sparkles" className="h-3.5 w-3.5" /> Ask {label} ({picked.size})
            </button>
          ) : (
            <button className="btn-primary" disabled={running || accepted.length === 0} onClick={apply}>
              {running ? `${label} is working…` : accepted.length === 0 ? 'Nothing accepted' : `Apply ${accepted.length} ${accepted.length === 1 ? 'rewrite' : 'rewrites'}`}
            </button>
          )}
        </>
      }
    >
      {units.length === 0 ? (
        <p className="text-sm text-ink-mute">
          There is nothing written here for Claude to improve yet. Add a summary, some bullets or a description and ask again.
        </p>
      ) : !started ? (
        <div className="space-y-3">
          <p className="text-sm text-ink-soft">
            {label} rewrites each piece of writing on its own and shows you both versions. Dates, employers, institutions, titles and
            numbers are left exactly as they are — only the writing changes, and nothing is saved until you accept it.
          </p>
          {!project?.jobDescription && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
              No job description on this project. {label} will write for the target role alone; paste the advert into Project details
              first and the rewrites will use its wording.
            </p>
          )}
          <ul className="max-h-[46vh] space-y-1.5 overflow-y-auto">
            {units.map((u) => (
              <li key={u.id}>
                <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-200 p-2 text-sm hover:border-brand-300">
                  <input type="checkbox" className="mt-1" checked={picked.has(u.id)} onChange={() => toggle(u.id, picked, setPicked)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline gap-2">
                      <span className="font-medium">{u.label}</span>
                      <span className="chip bg-slate-100 text-slate-600">{sectionTitle(cv, u.section)}</span>
                      <span className="text-xs text-ink-mute">{u.shape === 'bullets' ? `${u.text.split('\n').length} bullets` : `${u.text.split(/\s+/).length} words`}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-ink-mute">{u.text.replace(/\n/g, ' · ')}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-ink-soft">
            {running
              ? `${label} is rewriting ${rows.filter((r) => r.state === 'running' || r.state === 'waiting').length} of ${rows.length}…`
              : `${ready.length} of ${rows.length} came back changed. Tick the ones to keep — the rest of the CV is untouched.`}
          </p>

          {bySection.map(([section, group]) => (
            <div key={section}>
              <h3 className="text-sm font-semibold">{sectionTitle(cv, section)}</h3>
              <ul className="mt-1.5 space-y-2">
                {group.map((r) => (
                  <li key={r.unit.id} className={cx('rounded-xl border p-2.5', r.state === 'done' && r.take ? 'border-brand-300 bg-brand-50/30' : 'border-slate-200')}>
                    <div className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        disabled={r.state !== 'done'}
                        checked={r.take}
                        onChange={() => setRows((rs) => rs.map((x) => (x.unit.id === r.unit.id ? { ...x, take: !x.take } : x)))}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-medium">{r.unit.label}</span>
                          <State row={r} />
                        </div>
                        {r.state === 'done' && (
                          <>
                            <button
                              className="mt-1 text-xs font-medium text-brand-600 underline hover:text-brand-700"
                              onClick={() => setOpen(open === r.unit.id ? null : r.unit.id)}
                            >
                              {open === r.unit.id ? 'Hide what it replaces' : 'Show what it replaces'}
                            </button>
                            {open === r.unit.id && (
                              <pre className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 p-2 text-xs text-ink-mute">{r.unit.text}</pre>
                            )}
                            <pre className="mt-1 whitespace-pre-wrap rounded-lg bg-white p-2 text-xs ring-1 ring-slate-200">{r.after}</pre>
                          </>
                        )}
                        {r.state === 'failed' && <p className="mt-1 text-xs text-red-600">{r.error}</p>}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

function State({ row }: { row: Row }) {
  if (row.state === 'running') return <span className="chip animate-pulse bg-brand-50 text-brand-700">Thinking…</span>;
  if (row.state === 'waiting') return <span className="chip bg-slate-100 text-slate-500">Queued</span>;
  if (row.state === 'same') return <span className="chip bg-emerald-50 text-emerald-700">Already strong</span>;
  if (row.state === 'failed') return <span className="chip bg-red-50 text-red-700">Failed</span>;
  return <span className="chip bg-brand-50 text-brand-700">Rewritten</span>;
}
