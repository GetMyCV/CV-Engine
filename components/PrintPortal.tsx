'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { paginate } from '@/lib/paginate';
import { PAGE } from '@/components/cv/CvRenderer';
import Modal from '@/components/ui/Modal';
import { inspectPdf, reportAdvice, type PdfReport } from '@/lib/pdf-report';
import { cx } from '@/lib/utils';

export type PageSize = 'A4' | 'Letter' | 'A5';

type Job = { node: React.ReactNode; title: string; size: PageSize };
type Step = 'destination' | 'printing' | 'check';

/**
 * Renders a sheet at 100% size into a print-only container and opens the
 * browser's print dialog.
 *
 * The destination chosen in that dialog decides what the file is. The
 * browser's own "Save as PDF" writes real text and a link annotation for every
 * anchor. A system PDF printer — "Microsoft Print to PDF" and friends — draws
 * each letter as an outline and discards every link, which leaves a CV that
 * looks right, cannot be searched or copied, reads as blank to an applicant
 * tracking system and has nothing to click.
 *
 * No web page can set that destination, and the browser never says which one
 * was used. So the choice is spelled out before the window opens, and the
 * saved file can be checked here afterwards.
 */
export function usePrint() {
  const [job, setJob] = useState<Job | null>(null);
  const [step, setStep] = useState<Step>('destination');
  const [linkCount, setLinkCount] = useState(0);
  const [report, setReport] = useState<PdfReport | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState('');

  // Resolved when the dialog closes, so a caller printing several documents
  // can wait for one to be saved before opening the next.
  const finish = useRef<(() => void) | null>(null);

  const close = useCallback(() => {
    setJob(null);
    setStep('destination');
    setReport(null);
    setReadError('');
    finish.current?.();
    finish.current = null;
  }, []);

  useEffect(() => {
    if (!job || step !== 'printing') return;
    const prevTitle = document.title;
    document.title = job.title;
    const style = document.createElement('style');
    style.textContent = `@page { size: ${job.size === 'Letter' ? 'letter' : job.size === 'A5' ? 'A5' : 'A4'}; margin: 0; }`;
    document.head.appendChild(style);
    const done = () => {
      document.title = prevTitle;
      style.remove();
      setStep('check');
    };
    // Wait for fonts and images before printing.
    const t = setTimeout(async () => {
      await document.fonts?.ready;
      const sheet = document.querySelector<HTMLElement>('.print-only [data-cv-sheet]');
      if (sheet) paginate(sheet, PAGE[job.size].height);
      setLinkCount(new Set(Array.from(document.querySelectorAll<HTMLAnchorElement>('.print-only [data-cv-sheet] a')).map((a) => a.href)).size);
      window.addEventListener('afterprint', done, { once: true });
      window.print();
      // A browser that never fires afterprint must still reach the check step.
      setTimeout(() => document.title !== prevTitle && done(), 60_000);
    }, 250);
    return () => clearTimeout(t);
  }, [job, step]);

  const checkFile = async (file: File) => {
    setReading(true);
    setReadError('');
    setReport(null);
    try {
      setReport(await inspectPdf(await file.arrayBuffer(), linkCount));
    } catch (e) {
      setReadError(e instanceof Error ? e.message : 'That file could not be read as a PDF.');
    } finally {
      setReading(false);
    }
  };

  const dialog = job && (
    <Modal
      open
      onClose={close}
      title={step === 'destination' ? 'Save as PDF' : step === 'printing' ? 'Printing…' : 'Check the file you saved'}
      footer={
        step === 'destination' ? (
          <>
            <button className="btn-secondary" onClick={close}>
              Cancel
            </button>
            <button className="btn-primary" onClick={() => setStep('printing')}>
              Open the print window
            </button>
          </>
        ) : step === 'printing' ? (
          // Not every browser fires afterprint, so there is always a way on.
          <button className="btn-primary" onClick={() => setStep('check')}>
            I have saved the file
          </button>
        ) : (
          <>
            <button className="btn-secondary" onClick={() => setStep('printing')}>
              Print again
            </button>
            <button className="btn-primary" onClick={close}>
              Done
            </button>
          </>
        )
      }
    >
      {step === 'destination' ? (
        <div className="space-y-3 text-sm">
          <p>
            A print window will open. Set <b>Destination</b> (Chrome) or <b>Printer</b> (Edge, Firefox) to:
          </p>
          <p className="rounded-lg bg-emerald-50 px-3 py-2 font-semibold text-emerald-800">✓ Save as PDF</p>
          <p className="text-ink-mute">
            Not <b>Microsoft Print to PDF</b>, and not a real printer. Those go through the printer and draw every letter as a picture: the CV looks identical, but nothing can be clicked, nothing can be copied or searched, and an applicant tracking system reads a blank page.
          </p>
          <p className="text-ink-mute">You can check the saved file on the next step.</p>
        </div>
      ) : step === 'printing' ? (
        <div className="space-y-3 text-sm">
          <p>
            The print window is open. Set the destination to <b>Save as PDF</b> and save the file.
          </p>
          <p className="text-ink-mute">This dialog moves on by itself once the print window closes.</p>
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <p>
            Open the PDF you just saved to make sure it came out right — {linkCount > 0 ? <>it should hold <b>{linkCount} clickable link{linkCount === 1 ? '' : 's'}</b> and selectable text.</> : <>it should hold selectable text.</>}
          </p>
          <label className="btn-secondary inline-flex cursor-pointer items-center gap-2">
            {reading ? 'Reading…' : 'Choose the saved PDF'}
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void checkFile(f);
                e.target.value = '';
              }}
            />
          </label>
          {readError && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{readError}</p>}
          {report && (
            <div className={cx('rounded-lg px-3 py-2', report.verdict === 'good' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700')}>
              <p className="font-semibold">{report.verdict === 'good' ? '✓ The file is good' : '✗ This file will not do'}</p>
              <p className="mt-1">{reportAdvice(report)}</p>
            </div>
          )}
          <p className="text-ink-mute">Nothing is uploaded — the file is read in this browser.</p>
        </div>
      )}
    </Modal>
  );

  const portal =
    typeof document !== 'undefined' && job && step !== 'destination'
      ? createPortal(<div className="print-only">{job.node}</div>, document.body)
      : null;

  return {
    /** Resolves once the dialog is closed, so several prints can be queued. */
    print: (node: React.ReactNode, title: string, size: PageSize) => {
      setReport(null);
      setReadError('');
      setStep('destination');
      setJob({ node, title, size });
      return new Promise<void>((resolve) => {
        finish.current?.();
        finish.current = resolve;
      });
    },
    portal: (
      <>
        {portal}
        {dialog}
      </>
    ),
  };
}
