'use client';
import { useMemo, useState } from 'react';
import Modal from '@/components/ui/Modal';
import Icon from '@/components/ui/Icon';
import { cx, downloadBlob } from '@/lib/utils';
import { DOC_KINDS, type DocumentRecord, type Project } from '@/lib/types';
import {
  FORMATS,
  ZIPPABLE,
  baseName,
  buildBundle,
  bundleFileName,
  fileNames,
  formatsFor,
  unavailableReason,
  whoFor,
  type BundleFormat,
  type Selection,
} from '@/lib/export/bundle';

/**
 * "Download documents" on a project: a table of every document against every
 * format, with a checkbox where that combination exists. What is ticked comes
 * out as one ZIP, each file named after the person and the job it targets.
 *
 * The PDF column is shown but never tickable. A PDF comes out of the browser's
 * print window, which hands the file to the person and not to this page, so
 * there is no way to put one in an archive; the button below prints the
 * selected documents instead, one dialog each.
 */
export default function BundleDialog({
  open,
  onClose,
  project,
  documents,
  onPrint,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  project: Project;
  documents: DocumentRecord[];
  /** Prints these documents as PDFs, one after another. */
  onPrint: (docs: DocumentRecord[]) => void;
  onDone: (message: string, tone: 'success' | 'error') => void;
}) {
  const [selection, setSelection] = useState<Selection>(() => Object.fromEntries(documents.map((d) => [d.id, defaultFormats(d)])));
  const [folders, setFolders] = useState(true);
  const [busy, setBusy] = useState(false);

  const picked = (id: string, format: BundleFormat) => (selection[id] ?? []).includes(format);
  const toggle = (id: string, format: BundleFormat, on: boolean) =>
    setSelection((s) => ({ ...s, [id]: on ? [...new Set([...(s[id] ?? []), format])] : (s[id] ?? []).filter((f) => f !== format) }));

  /** Ticks or clears a whole column, skipping documents that cannot do it. */
  const toggleColumn = (format: BundleFormat, on: boolean) =>
    setSelection((s) =>
      Object.fromEntries(
        documents.map((d) => {
          const current = s[d.id] ?? [];
          if (!formatsFor(d.kind).includes(format)) return [d.id, current];
          return [d.id, on ? [...new Set([...current, format])] : current.filter((f) => f !== format)];
        }),
      ),
    );

  const toggleRow = (doc: DocumentRecord, on: boolean) =>
    setSelection((s) => ({ ...s, [doc.id]: on ? formatsFor(doc.kind).filter((f) => ZIPPABLE.includes(f)) : [] }));

  const zipped = useMemo(
    () =>
      documents.flatMap((d) =>
        (selection[d.id] ?? []).filter((f) => ZIPPABLE.includes(f)).flatMap((f) => fileNames(d, project, f, folders)),
      ),
    [documents, selection, project, folders],
  );
  const toPrint = useMemo(() => documents.filter((d) => (selection[d.id] ?? []).includes('pdf')), [documents, selection]);

  const download = async () => {
    setBusy(true);
    try {
      const { blob, names, skipped } = await buildBundle(documents, project, selection, folders);
      if (!names.length) {
        onDone('Nothing was selected to put in the ZIP.', 'error');
        return;
      }
      downloadBlob(blob, bundleFileName(project));
      onDone(
        `${names.length} file${names.length === 1 ? '' : 's'} downloaded${skipped.length ? `, ${skipped.length} skipped` : ''}`,
        skipped.length ? 'error' : 'success',
      );
      if (skipped.length) console.warn('Left out of the bundle:', skipped);
    } catch (e) {
      onDone(e instanceof Error ? e.message : 'The ZIP could not be built', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Download documents"
      wide="xl"
      footer={
        <>
          <span className="mr-auto text-xs text-ink-mute">
            {zipped.length} file{zipped.length === 1 ? '' : 's'} in the ZIP
            {toPrint.length > 0 && ` · ${toPrint.length} PDF${toPrint.length === 1 ? '' : 's'} to print`}
          </span>
          <button className="btn-secondary" onClick={onClose}>
            Close
          </button>
          {toPrint.length > 0 && (
            <button className="btn-secondary" onClick={() => onPrint(toPrint)}>
              <Icon name="print" /> Print {toPrint.length} PDF{toPrint.length === 1 ? '' : 's'}
            </button>
          )}
          <button className="btn-primary" onClick={download} disabled={busy || zipped.length === 0}>
            <Icon name="download" /> {busy ? 'Building…' : `Download ZIP (${zipped.length})`}
          </button>
        </>
      }
    >
      {documents.length === 0 ? (
        <p className="text-sm text-ink-mute">This project has no documents yet.</p>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-ink-mute">
            Tick what you need. Each file is named <b>FirstnameLastname-Job-Position</b>, taking the job from that
            document’s own headline.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Documents in this project against the formats each can be exported in</caption>
              <thead>
                <tr className="border-b border-slate-200 text-left">
                  <th scope="col" className="py-2 pr-3 font-semibold">
                    Document
                  </th>
                  {FORMATS.map((f) => (
                    <th key={f.id} scope="col" className="px-2 py-2 text-center font-semibold" title={f.hint}>
                      <span className="block">{f.label}</span>
                      <span className="block text-[11px] font-normal text-ink-mute">{f.short}</span>
                      {ZIPPABLE.includes(f.id) && (
                        <button
                          type="button"
                          className="mt-1 block w-full text-[11px] font-medium text-brand-600 hover:underline"
                          onClick={() => toggleColumn(f.id, !documents.every((d) => !formatsFor(d.kind).includes(f.id) || picked(d.id, f.id)))}
                        >
                          all
                        </button>
                      )}
                    </th>
                  ))}
                  <th scope="col" className="py-2 pl-3 text-left font-semibold">
                    File name
                  </th>
                </tr>
              </thead>
              <tbody>
                {documents.map((doc) => {
                  const who = whoFor(doc, project);
                  const base = baseName(who, doc.title);
                  const kind = DOC_KINDS.find((k) => k.id === doc.kind);
                  const rowAll = formatsFor(doc.kind).filter((f) => ZIPPABLE.includes(f));
                  const allOn = rowAll.length > 0 && rowAll.every((f) => picked(doc.id, f));
                  return (
                    <tr key={doc.id} className="border-b border-slate-100 align-top">
                      <th scope="row" className="py-2.5 pr-3 text-left font-normal">
                        <label className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={allOn}
                            onChange={(e) => toggleRow(doc, e.target.checked)}
                            aria-label={`Select every format for ${doc.title}`}
                          />
                          <span>
                            <span className="block font-medium">{doc.title}</span>
                            <span className="block text-[11px] text-ink-mute">
                              {kind?.short}
                              {who.position ? ` · ${who.position}` : ' · no job title yet'}
                            </span>
                          </span>
                        </label>
                      </th>
                      {FORMATS.map((f) => {
                        const reason = unavailableReason(doc.kind, f.id);
                        const disabled = Boolean(reason);
                        return (
                          <td key={f.id} className="px-2 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={picked(doc.id, f.id)}
                              disabled={disabled}
                              title={reason ?? `${f.label} of ${doc.title}`}
                              aria-label={`${f.label} of ${doc.title}`}
                              onChange={(e) => toggle(doc.id, f.id, e.target.checked)}
                              className={cx(disabled && 'cursor-not-allowed opacity-30')}
                            />
                          </td>
                        );
                      })}
                      <td className="py-2.5 pl-3 text-[11px] text-ink-mute">
                        <code className="break-all">{base}</code>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={folders} onChange={(e) => setFolders(e.target.checked)} />
            Put each type in its own folder inside the ZIP
            <span className="text-xs text-ink-mute">(keeps a CV and a cover letter with the same name apart)</span>
          </label>

          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-ink-mute">
            <b>PDFs cannot go in a ZIP.</b> The browser builds a PDF in its print window and saves it for you, so this
            page never sees the file. Tick the PDF column and use <b>Print PDFs</b>: each document opens its own print
            window, already named, and you pick <b>Save as PDF</b> as the destination.
          </p>

          {zipped.length > 0 && (
            <details className="text-xs text-ink-mute">
              <summary className="cursor-pointer font-medium text-ink-soft">Show the {zipped.length} files</summary>
              <ul className="mt-2 space-y-0.5">
                {zipped.map((n) => (
                  <li key={n}>
                    <code className="break-all">{n}</code>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </Modal>
  );
}

/** Everything a document can give a ZIP, ticked to start with. */
const defaultFormats = (doc: DocumentRecord): BundleFormat[] => formatsFor(doc.kind).filter((f) => ZIPPABLE.includes(f));
