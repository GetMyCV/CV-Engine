'use client';
import { useMemo, useState } from 'react';
import Modal from '@/components/ui/Modal';
import Icon from '@/components/ui/Icon';
import type { CvData, DocumentRecord } from '@/lib/types';
import { fullName, normalizeCv } from '@/lib/cv-model';
import {
  GROUPS,
  bulkTargets,
  changeFor,
  changes,
  suggestedSource,
  type Change,
  type GroupId,
  type Mode,
} from '@/lib/bulk-sections';
import { cx } from '@/lib/utils';

/**
 * Pushes the sections a client's CVs share from one of them to the others.
 *
 * Everything needed to commit is on one screen: which CV is the master, which
 * sections travel, whether a list is added to or replaced, and — per CV — the
 * exact count of what would change. Nothing is written until Update.
 *
 * No section group starts ticked. A bulk write over several CVs is not
 * something to arrive at by accepting a default, and the layout group in
 * particular is an extra rather than part of "fix the contact details".
 */
export default function BulkSectionsDialog({
  docs,
  onClose,
  onApply,
}: {
  /** Every document in the project; letters are filtered out here. */
  docs: DocumentRecord[];
  onClose: () => void;
  onApply: (list: Change[], sourceTitle: string) => Promise<void>;
}) {
  const cvs = useMemo(() => docs.filter((d) => d.kind === 'cv'), [docs]);
  const [sourceId, setSourceId] = useState(() => suggestedSource(cvs)?.id ?? '');
  const [groups, setGroups] = useState<Set<GroupId>>(() => new Set());
  const [mode, setMode] = useState<Mode>('merge');
  const [busy, setBusy] = useState(false);

  const source = cvs.find((d) => d.id === sourceId) ?? null;
  const targets = useMemo(() => bulkTargets(cvs, sourceId), [cvs, sourceId]);
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());

  const sourceCv = useMemo(() => (source ? normalizeCv(source.data as Partial<CvData>) : null), [source]);

  const rows = useMemo(() => {
    if (!sourceCv || groups.size === 0) return [];
    const opts = { groups: [...groups], mode };
    return targets.map((doc) => ({ doc, change: changeFor(sourceCv, doc, opts) }));
  }, [sourceCv, targets, groups, mode]);

  const picked = rows.filter((r) => !skipped.has(r.doc.id) && changes(r.change));
  const warnings = picked.filter((r) => r.change.warning);
  const listGroupTicked = [...groups].some((id) => GROUPS.find((g) => g.id === id)?.lists);

  const toggleGroup = (id: GroupId) =>
    setGroups((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleDoc = (id: string) =>
    setSkipped((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const apply = async () => {
    setBusy(true);
    try {
      await onApply(picked.map((r) => r.change), source?.title ?? 'another CV');
    } finally {
      setBusy(false);
    }
  };

  const nothingToDo = cvs.length < 2;

  return (
    <Modal
      open
      onClose={onClose}
      title="Update sections across this client's CVs"
      wide="xl"
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy || picked.length === 0} onClick={apply}>
            {busy ? 'Updating…' : picked.length ? `Update ${picked.length} CV${picked.length === 1 ? '' : 's'}` : 'Nothing to update'}
          </button>
        </>
      }
    >
      {nothingToDo ? (
        <p className="text-sm text-ink-mute">
          This project has {cvs.length === 1 ? 'only one CV' : 'no CVs'}. Bulk updates copy sections from one CV to the
          others, so there needs to be at least two.
        </p>
      ) : (
        <div className="space-y-6">
          {/* ------------------------------------------------ the master */}
          <div>
            <label className="label" htmlFor="bulk-source">
              Copy from
            </label>
            <select id="bulk-source" className="input" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              {cvs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-ink-mute">
              The CV holding the correct version. It is never changed itself
              {sourceCv && fullName(sourceCv.personal).trim() ? ` — ${fullName(sourceCv.personal)}` : ''}.
            </p>
          </div>

          {/* ------------------------------------------------ what travels */}
          <fieldset>
            <legend className="label">Sections to copy</legend>
            <div className="mt-2 space-y-2">
              {GROUPS.map((g) => (
                <label
                  key={g.id}
                  className={cx(
                    'flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors',
                    groups.has(g.id) ? 'border-brand-500 bg-brand-50/60' : 'border-slate-200 hover:border-slate-300',
                  )}
                >
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={groups.has(g.id)}
                    onChange={() => toggleGroup(g.id)}
                  />
                  <span>
                    <span className="block text-sm font-medium">
                      {g.label}
                      {g.id === 'layout' && <span className="ml-2 text-[11px] font-normal text-ink-mute">optional</span>}
                    </span>
                    <span className="block text-[11px] text-ink-mute">{g.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            {groups.size === 0 && (
              <p className="mt-2 text-[11px] text-ink-mute">Tick at least one group to see what would change.</p>
            )}
          </fieldset>

          {/* --------------------------------------------- merge or replace */}
          {listGroupTicked && (
            <fieldset>
              <legend className="label">Entries already in the other CVs</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {(
                  [
                    {
                      id: 'merge' as const,
                      label: 'Add what is missing',
                      hint: 'New entries are added. A role or skill group already there keeps its wording and gains any bullets or skills it lacks.',
                    },
                    { id: 'replace' as const, label: 'Replace the whole list', hint: 'The other CVs end up with exactly this list.' },
                  ]
                ).map((m) => (
                  <label
                    key={m.id}
                    className={cx(
                      'flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors',
                      mode === m.id ? 'border-brand-500 bg-brand-50/60' : 'border-slate-200 hover:border-slate-300',
                    )}
                  >
                    <input type="radio" name="bulk-mode" className="mt-1" checked={mode === m.id} onChange={() => setMode(m.id)} />
                    <span>
                      <span className="block text-sm font-medium">{m.label}</span>
                      <span className="block text-[11px] text-ink-mute">{m.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="mt-1 text-[11px] text-ink-mute">
                Contact details, the summary, work experience and the layout are always copied whole, so every CV ends
                up with the same ones.
              </p>
            </fieldset>
          )}

          {/* ------------------------------------------------- the targets */}
          {groups.size > 0 && (
            <div>
              <div className="flex items-center justify-between">
                <div className="label">
                  Copy to
                  <span className="ml-2 text-[11px] font-normal text-ink-mute">
                    {picked.length} of {rows.filter((r) => changes(r.change)).length} selected
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => setSkipped(new Set())}
                    disabled={picked.length === rows.filter((r) => changes(r.change)).length}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => setSkipped(new Set(rows.map((r) => r.doc.id)))}
                    disabled={picked.length === 0}
                  >
                    Skip all
                  </button>
                </div>
              </div>
              <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                {rows.map(({ doc, change }) => {
                  const will = changes(change);
                  const off = skipped.has(doc.id);
                  return (
                    <li key={doc.id} className="flex items-start gap-3 p-3">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={will && !off}
                        disabled={!will}
                        onChange={() => toggleDoc(doc.id)}
                        aria-label={`Update ${doc.title}`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{doc.title}</div>
                        {will ? (
                          <div className={cx('text-[11px]', off ? 'text-ink-mute line-through' : 'text-ink-mute')}>
                            {change.notes.join(' · ')}
                          </div>
                        ) : (
                          <div className="text-[11px] text-ink-mute">Already matches — nothing to copy.</div>
                        )}
                        {will && off && <div className="text-[11px] font-medium text-ink-mute">Skipped — left as it is.</div>}
                        {change.warning && will && !off && (
                          <div className="mt-1 flex items-start gap-1 text-[11px] text-amber-700">
                            <Icon name="alert" className="mt-0.5 h-3 w-3 shrink-0" />
                            <span>{change.warning}</span>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-[11px] text-ink-mute">
                Every CV written keeps a version of itself from just before the update, so this is one Restore away in
                the editor&rsquo;s history.
                {warnings.length > 0 && ' Read the highlighted lines first.'}
              </p>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
