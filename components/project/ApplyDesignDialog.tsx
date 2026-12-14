'use client';
import { useMemo, useState } from 'react';
import Modal from '@/components/ui/Modal';
import Icon from '@/components/ui/Icon';
import DesignGallery from '@/components/cv/DesignGallery';
import DesignThumb from '@/components/cv/DesignThumb';
import { DOC_KINDS } from '@/lib/types';
import type { CvData, DocumentRecord, Project } from '@/lib/types';
import { designById } from '@/lib/designs';
import { fullName, normalizeCv, sampleCv } from '@/lib/cv-model';
import { changeFor, changes, designExists, designIdOf, hasOverride, isStyled, suggestedDesign, type Change } from '@/lib/apply-design';
import { cx } from '@/lib/utils';

/**
 * Puts one template on the project's documents — all of them, or the ones
 * ticked.
 *
 * Everything the admin needs to commit is on the one screen: the template
 * going on, each document as it is now beside how it would look, and a plain
 * line for anything worth a second look. Nothing is written until Apply.
 */
export default function ApplyDesignDialog({
  project,
  docs,
  chosen,
  chosenBy,
  onClose,
  onApply,
}: {
  project: Project;
  /** Every document in the project; the ones without a design are filtered out here. */
  docs: DocumentRecord[];
  /** The template the client chose, when there is a linked request. */
  chosen: string | null;
  /** The client's name, for the line that says it was their choice. */
  chosenBy: string;
  onClose: () => void;
  onApply: (list: Change[], resetOverrides: boolean) => Promise<void>;
}) {
  const styled = useMemo(() => docs.filter(isStyled), [docs]);
  const [target, setTarget] = useState(() => suggestedDesign(styled, chosen));
  const [resetOverrides, setReset] = useState(true);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(
    () => styled.map((doc) => ({ doc, change: changeFor(doc, target, { resetOverrides }, project.region) })),
    [styled, target, resetOverrides, project.region],
  );

  // CVs are what the client chose a template for, so they start ticked.
  // Letters wear the design too, but changing them is a separate intention.
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(styled.filter((d) => d.kind === 'cv').map((d) => d.id)));

  const cvRows = rows.filter((r) => r.doc.kind === 'cv');
  const letterRows = rows.filter((r) => r.doc.kind !== 'cv');
  const picked = rows.filter((r) => ticked.has(r.doc.id) && changes(r.change));
  const overridden = rows.filter((r) => ticked.has(r.doc.id) && hasOverride(r.doc)).length;
  const warnings = picked.filter((r) => r.change.warning);

  // The thumbnails show this project's own CV, so the before and after are
  // the client's own page. A CV with nothing written in it yet renders a blank
  // sheet, which says nothing about the template, so that falls back to the
  // sample with the client's name on it.
  const preview = useMemo(() => {
    const doc = styled.find((d) => d.kind === 'cv') as DocumentRecord<CvData> | undefined;
    const real = doc ? normalizeCv(doc.data) : null;
    const written = real && (fullName(real.personal).trim() !== '' || real.summary.trim() !== '' || real.experience.some((e) => e.employer || e.title));
    if (real && written) return real;
    const sample = sampleCv(project.region);
    if (!chosenBy.trim()) return sample;
    const [first, ...rest] = chosenBy.trim().split(/\s+/);
    return { ...sample, personal: { ...sample.personal, firstName: first ?? '', lastName: rest.join(' ') } };
  }, [styled, project.region, chosenBy]);

  const toggle = (id: string) =>
    setTicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const setGroup = (group: typeof rows, on: boolean) =>
    setTicked((s) => {
      const next = new Set(s);
      for (const r of group) if (on) next.add(r.doc.id);
      else next.delete(r.doc.id);
      return next;
    });

  const apply = async () => {
    setBusy(true);
    try {
      await onApply(picked.map((r) => r.change), resetOverrides);
    } finally {
      setBusy(false);
    }
  };

  if (picking) {
    return (
      <Modal
        open
        onClose={() => setPicking(false)}
        title="Choose the template to apply"
        wide="xl"
        footer={
          <button className="btn-secondary" onClick={() => setPicking(false)}>
            Back
          </button>
        }
      >
        <DesignGallery
          cv={preview}
          selected={target}
          region={project.region}
          onSelect={(id) => {
            setTarget(id);
            setPicking(false);
          }}
        />
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Apply a template to this project"
      wide="xl"
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy || picked.length === 0 || !designExists(target)} onClick={apply}>
            {busy
              ? 'Applying…'
              : picked.length === 0
                ? 'Nothing to apply'
                : `Apply to ${picked.length} ${picked.length === 1 ? 'document' : 'documents'}`}
          </button>
        </>
      }
    >
      {styled.length === 0 ? (
        <p className="text-sm text-ink-mute">This project has no CV or letter yet. Create one and its template can be set from here.</p>
      ) : (
        <div className="space-y-4">
          {/* What is going on. */}
          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <div className="shrink-0 overflow-hidden rounded ring-1 ring-slate-200">
              <DesignThumb cv={preview} designId={target} width={84} region={project.region} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{designById(target).name}</span>
                <span className={cx('chip', designById(target).ats === 'optimized' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600')}>
                  {designById(target).ats === 'optimized' ? 'ATS-optimized' : 'ATS-friendly'}
                </span>
              </p>
              <p className="mt-0.5 text-xs text-ink-mute">{designById(target).family.description}</p>
              {chosen && designExists(chosen) && (
                <p className="mt-1 text-xs">
                  {target === chosen ? (
                    <span className="text-emerald-700">★ The template {chosenBy || 'the client'} chose.</span>
                  ) : (
                    <button className="font-medium text-brand-600 underline hover:text-brand-700" onClick={() => setTarget(chosen)}>
                      Use the one {chosenBy || 'the client'} chose ({designById(chosen).name})
                    </button>
                  )}
                </p>
              )}
            </div>
            <button className="btn-secondary btn-sm shrink-0" onClick={() => setPicking(true)}>
              <Icon name="palette" className="h-3.5 w-3.5" /> Choose a different one
            </button>
          </div>

          {rows.length > 0 && rows.every((r) => !changes(r.change)) && (
            <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-ink-soft">
              Every document here is already in <b>{designById(target).name}</b>. Choose a different template above to change them.
            </p>
          )}

          <Group label="CVs" rows={cvRows} ticked={ticked} toggle={toggle} setGroup={setGroup} preview={preview} project={project} />
          <Group label="Letters" rows={letterRows} ticked={ticked} toggle={toggle} setGroup={setGroup} preview={preview} project={project} />

          {overridden > 0 && (
            <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200 p-3 text-sm">
              <input type="checkbox" className="mt-0.5" checked={resetOverrides} onChange={(e) => setReset(e.target.checked)} />
              <span>
                Reset the colour and font to the template’s own
                <span className="block text-xs text-ink-mute">
                  {overridden} of the ticked {overridden === 1 ? 'document has' : 'documents have'} a colour or font set by hand. Leave this
                  off to keep it, and the template’s own colours will not show.
                </span>
              </span>
            </label>
          )}

          {warnings.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              {warnings.map((r) => (
                <li key={r.doc.id}>
                  <b>{r.doc.title}</b> — {r.change.warning}
                </li>
              ))}
            </ul>
          )}

          <p className="text-xs text-ink-mute">
            Each document keeps a copy of itself from just before this, so Restore in its history undoes it.
          </p>
        </div>
      )}
    </Modal>
  );
}

type Row = { doc: DocumentRecord; change: Change };

function Group({
  label,
  rows,
  ticked,
  toggle,
  setGroup,
  preview,
  project,
}: {
  label: string;
  rows: Row[];
  ticked: Set<string>;
  toggle: (id: string) => void;
  setGroup: (rows: Row[], on: boolean) => void;
  preview: CvData;
  project: Project;
}) {
  if (rows.length === 0) return null;
  const changeable = rows.filter((r) => changes(r.change));
  const all = changeable.length > 0 && changeable.every((r) => ticked.has(r.doc.id));
  return (
    <div>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          {label} <span className="font-normal text-ink-mute">({rows.length})</span>
        </h3>
        {changeable.length > 1 && (
          <button className="text-xs font-medium text-brand-600 underline hover:text-brand-700" onClick={() => setGroup(changeable, !all)}>
            {all ? 'Select none' : 'Select all'}
          </button>
        )}
      </div>

      <ul className="mt-2 space-y-2">
        {rows.map(({ doc, change }) => {
          const same = !changes(change);
          const kind = DOC_KINDS.find((k) => k.id === doc.kind);
          const now = designIdOf(doc);
          return (
            <li key={doc.id}>
              <label
                className={cx(
                  'flex items-center gap-3 rounded-xl border p-2.5 text-sm',
                  same ? 'cursor-default border-slate-200 bg-slate-50 text-ink-mute' : 'cursor-pointer border-slate-200 hover:border-brand-300 hover:bg-brand-50/30',
                )}
              >
                <input type="checkbox" disabled={same} checked={!same && ticked.has(doc.id)} onChange={() => toggle(doc.id)} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-2">
                    <span className="font-medium text-ink">{doc.title}</span>
                    {kind && <span className="chip bg-slate-100 text-slate-600">{kind.short}</span>}
                  </span>
                  <span className="mt-0.5 block text-xs text-ink-mute">
                    {same
                      ? 'Already in this template'
                      : `${now && designExists(now) ? designById(now).name : 'No template yet'} → ${designById(change.to).name}`}
                  </span>
                </span>
                {doc.kind === 'cv' && (
                  <span className="hidden shrink-0 items-center gap-1 sm:flex" aria-hidden>
                    <span className="overflow-hidden rounded ring-1 ring-slate-200">
                      <DesignThumb cv={preview} designId={now && designExists(now) ? now : change.to} width={46} region={project.region} />
                    </span>
                    <Icon name="target" className="h-3 w-3 text-ink-mute" />
                    <span className={cx('overflow-hidden rounded ring-1', same ? 'ring-slate-200' : 'ring-brand-300')}>
                      <DesignThumb cv={preview} designId={change.to} width={46} region={project.region} />
                    </span>
                  </span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
