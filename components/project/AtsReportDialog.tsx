'use client';
import { useMemo, useState } from 'react';
import Modal from '@/components/ui/Modal';
import Icon from '@/components/ui/Icon';
import AtsReportSheet from '@/components/ats/AtsReportSheet';
import FitWidth from '@/components/ats/FitWidth';
import type { DocumentRecord, Project } from '@/lib/types';
import { AUDIENCES, PAPERS, buildReport, paperById, reportable, reportText, type Audience, type Paper } from '@/lib/ats/report';
import { baseName, whoFor } from '@/lib/export/bundle';
import { cx, downloadBlob } from '@/lib/utils';

/**
 * Generates an ATS report over one CV or several from the same project.
 *
 * The report is shown before it leaves: the page on screen is the page that
 * prints, so nothing is sent to a client sight unseen. Which CVs are in it and
 * who it is written for are both changed here, and the report redraws.
 */
export default function AtsReportDialog({
  project,
  docs,
  only,
  onClose,
  onPrint,
  onRecord,
}: {
  project: Project | null;
  /** Every document in the project; letters are filtered out here. */
  docs: DocumentRecord[];
  /** Pre-select a single CV, for the button inside the editor. */
  only?: string;
  onClose: () => void;
  /** Hands the laid-out report to the print window. */
  onPrint: (node: React.ReactNode, name: string, paper: Paper) => Promise<void> | void;
  /** Stores each CV's score against it, so the next report can show the climb. */
  onRecord: (reports: { docId: string; score: number; grade: 'Excellent' | 'Good' | 'Needs work' | 'Poor' }[]) => Promise<void>;
}) {
  const cvs = useMemo(() => reportable(docs), [docs]);
  const [audience, setAudience] = useState<Audience>('client');
  const [paper, setPaper] = useState<Paper>('A4');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(only ? [only] : cvs.map((d) => d.id)));
  const [busy, setBusy] = useState(false);

  const chosen = cvs.filter((d) => picked.has(d.id));
  const bundle = useMemo(() => buildReport(chosen, project, audience), [chosen, project, audience]);

  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** The report's own filename, built from the first CV the same way its PDF is. */
  const fileBase = () => {
    const first = chosen[0];
    const who = first ? baseName(whoFor(first, project), first.title) : 'ATS-Report';
    const scope = chosen.length === 1 ? '' : `-${chosen.length}-CVs`;
    return `${who}-ATS-Report${scope}${paper === 'A5' ? '-A5' : ''}`;
  };

  const remember = async () => {
    await onRecord(bundle.cvs.map((c) => ({ docId: c.docId, score: c.report.score, grade: c.report.grade })));
  };

  const print = async () => {
    setBusy(true);
    try {
      await remember();
      await onPrint(<AtsReportSheet bundle={bundle} paper={paper} />, fileBase(), paper);
    } finally {
      setBusy(false);
    }
  };

  const saveText = async () => {
    setBusy(true);
    try {
      await remember();
      downloadBlob(new Blob([reportText(bundle)], { type: 'text/plain' }), `${fileBase()}.txt`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="ATS score report"
      wide="xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>
            Close
          </button>
          <button className="btn-ghost" disabled={busy || chosen.length === 0} onClick={saveText}>
            <Icon name="file" className="h-4 w-4" /> Save as text
          </button>
          <button className="btn-primary" disabled={busy || chosen.length === 0} onClick={print}>
            {busy ? 'Preparing…' : 'Download PDF'}
          </button>
        </div>
      }
    >
      {cvs.length === 0 ? (
        <p className="text-sm text-ink-mute">This project has no CVs to score yet.</p>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-4 lg:grid-cols-2">
            {/* ------------------------------------------- who it is for */}
            <fieldset>
              <legend className="label">Written for</legend>
              <div className="mt-2 space-y-2">
                {AUDIENCES.map((a) => (
                  <label
                    key={a.id}
                    className={cx(
                      'flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors',
                      audience === a.id ? 'border-brand-500 bg-brand-50/60' : 'border-slate-200 hover:border-slate-300',
                    )}
                  >
                    <input
                      type="radio"
                      name="ats-audience"
                      className="mt-1"
                      checked={audience === a.id}
                      onChange={() => setAudience(a.id)}
                    />
                    <span>
                      <span className="block text-sm font-medium">{a.label}</span>
                      <span className="block text-[11px] text-ink-mute">{a.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="mt-3">
                <div className="label">Paper</div>
                <div className="mt-1.5 flex gap-2">
                  {PAPERS.map((pp) => (
                    <label
                      key={pp.id}
                      className={cx(
                        'flex flex-1 cursor-pointer items-start gap-2 rounded-xl border p-2.5 transition-colors',
                        paper === pp.id ? 'border-brand-500 bg-brand-50/60' : 'border-slate-200 hover:border-slate-300',
                      )}
                    >
                      <input type="radio" name="ats-paper" className="mt-0.5" checked={paper === pp.id} onChange={() => setPaper(pp.id)} />
                      <span>
                        <span className="block text-sm font-medium">{pp.label}</span>
                        <span className="block text-[11px] text-ink-mute">{pp.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </fieldset>

            {/* ------------------------------------------ which CVs are in */}
            <div>
              <div className="flex items-center justify-between">
                <div className="label">
                  CVs in this report
                  <span className="ml-2 text-[11px] font-normal text-ink-mute">
                    {chosen.length} of {cvs.length}
                  </span>
                </div>
                {cvs.length > 1 && (
                  <div className="flex gap-1">
                    <button className="btn-ghost btn-sm" onClick={() => setPicked(new Set(cvs.map((d) => d.id)))} disabled={chosen.length === cvs.length}>
                      All
                    </button>
                    <button className="btn-ghost btn-sm" onClick={() => setPicked(new Set())} disabled={chosen.length === 0}>
                      None
                    </button>
                  </div>
                )}
              </div>
              <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                {cvs.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 p-2.5">
                    <input type="checkbox" checked={picked.has(d.id)} onChange={() => toggle(d.id)} aria-label={`Include ${d.title}`} />
                    <span className="min-w-0 flex-1 break-words text-sm">{d.title}</span>
                  </li>
                ))}
              </ul>
              {chosen.length === 0 && <p className="mt-2 text-[11px] text-ink-mute">Tick at least one CV.</p>}
            </div>
          </div>

          {/* ---------------------------------------------- the report itself */}
          {chosen.length > 0 && (
            <div>
              <div className="label">Preview</div>
              <div className="mt-2 max-h-[55vh] overflow-y-auto rounded-xl bg-slate-100 p-3 sm:p-4">
                <FitWidth width={paperById(paper).width}>
                  <AtsReportSheet bundle={bundle} paper={paper} />
                </FitWidth>
              </div>
              <p className="mt-2 text-[11px] text-ink-mute">
                This is the page that prints. Generating the report also records today&rsquo;s score against each CV, so
                the next one can show how far it has come.
              </p>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
