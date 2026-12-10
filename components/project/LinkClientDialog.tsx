'use client';
import { useMemo, useState } from 'react';
import Modal from '@/components/ui/Modal';
import Icon from '@/components/ui/Icon';
import { TextInput } from '@/components/ui/fields';
import { cx } from '@/lib/utils';
import { STATUS_LABEL, type TemplateRequest } from '@/lib/requests';
import { INTAKE_STATUS, overallProgress, type Intake } from '@/lib/questionnaire';
import { designById } from '@/lib/designs';

export type LinkKind = 'templates' | 'questionnaire';

/**
 * Picks work that already exists and attaches it to this project.
 *
 * A template request or a questionnaire that arrived on its own has no way
 * back to the project it belongs to. This lists the ones attached to nothing,
 * likeliest client first, with enough on each row — who, when, how far along —
 * to tell two clients of the same name apart before committing.
 */
export default function LinkClientDialog({
  kind,
  requests,
  intakes,
  title,
  intro,
  empty,
  onClose,
  onLink,
}: {
  kind: LinkKind;
  /** Already filtered to the eligible ones and ranked for the caller. */
  requests: TemplateRequest[];
  intakes: Intake[];
  /** Overrides for the other use of this picker: joining a questionnaire and
      a template request that were sent separately. */
  title?: string;
  intro?: (count: number, noun: string) => string;
  empty?: (noun: string) => string;
  onClose: () => void;
  onLink: (choice: { kind: 'request'; value: TemplateRequest } | { kind: 'intake'; value: Intake }) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = (...fields: string[]) => !needle || fields.some((f) => f.toLowerCase().includes(needle));
    return kind === 'templates'
      ? requests.filter((r) => matches(r.clientName, r.clientEmail, r.clientPhone, r.selection?.name ?? '')).map((r) => ({ id: r.id, request: r, intake: null as Intake | null }))
      : intakes.filter((i) => matches(i.clientName, i.clientEmail, i.clientPhone)).map((i) => ({ id: i.id, request: null as TemplateRequest | null, intake: i }));
  }, [kind, requests, intakes, query]);

  const total = kind === 'templates' ? requests.length : intakes.length;
  const noun = kind === 'templates' ? 'template request' : 'questionnaire';

  const choose = async (row: { request: TemplateRequest | null; intake: Intake | null }) => {
    setBusy(row.request?.id ?? row.intake?.id ?? '');
    try {
      await (row.request ? onLink({ kind: 'request', value: row.request }) : onLink({ kind: 'intake', value: row.intake! }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={title ?? `Link an existing ${noun}`}
      wide
      footer={
        <button className="btn-secondary" onClick={onClose}>
          Cancel
        </button>
      }
    >
      {total === 0 ? (
        <p className="text-sm text-ink-mute">
          {empty
            ? empty(noun)
            : `Every ${noun} is already attached to a project. One that arrives later, or that you raise from the ${
                kind === 'templates' ? 'Client requests' : 'Questionnaires'
              } page without a project, will appear here.`}
        </p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-ink-mute">
            {intro
              ? intro(total, noun)
              : `${total === 1 ? `This is the one ${noun}` : `These are the ${total} ${noun}s`} attached to no project, the likeliest client first. Linking one only points it at this project — nothing is copied, and you can unlink it again.`}
          </p>

          {total > 4 && (
            <TextInput label="Search" value={query} onChange={setQuery} placeholder="Name, email or phone" />
          )}

          <ul className="max-h-[50vh] space-y-2 overflow-y-auto">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => choose(row)}
                  className="flex w-full items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-brand-300 hover:bg-brand-50/40 disabled:opacity-60"
                >
                  <span className="mt-0.5 text-brand-600">
                    <Icon name="plus" className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline gap-2">
                      <span className="font-medium">{nameOf(row) || 'Unnamed client'}</span>
                      {row.request && (
                        <span className={cx('chip', STATUS_LABEL[row.request.status].className)}>
                          {STATUS_LABEL[row.request.status].label}
                        </span>
                      )}
                      {row.intake && <span className="chip bg-slate-100 text-slate-600">{INTAKE_STATUS[row.intake.status].label}</span>}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-ink-mute">{contactOf(row) || 'No contact details'}</span>
                    <span className="mt-0.5 block text-xs text-ink-mute">{detailOf(row)}</span>
                  </span>
                  <span className="shrink-0 self-center text-xs font-semibold text-brand-600">
                    {busy === row.id ? 'Linking…' : 'Link'}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {rows.length === 0 && <p className="text-sm text-ink-mute">Nothing matches “{query}”.</p>}
        </div>
      )}
    </Modal>
  );
}

type Row = { request: TemplateRequest | null; intake: Intake | null };

const nameOf = (row: Row) => row.request?.clientName || row.request?.selection?.name || row.intake?.clientName || '';

const contactOf = (row: Row) =>
  [row.request?.clientEmail || row.intake?.clientEmail, row.request?.clientPhone || row.intake?.clientPhone].filter(Boolean).join(' · ');

/** The one line that tells two similar rows apart: how far along, and when. */
function detailOf(row: Row): string {
  const when = (iso: string) => new Date(iso).toLocaleDateString();
  if (row.request) {
    const r = row.request;
    const chose = r.selection ? `chose ${designById(r.selection.designId).name}` : 'no template chosen yet';
    return `Sent ${when(r.createdAt)} · ${chose}`;
  }
  const i = row.intake!;
  const progress = overallProgress(i.answers);
  return `Sent ${when(i.createdAt)} · ${progress.answered > 0 ? `${progress.answered} answered · ${progress.percent}%` : 'nothing answered yet'}`;
}
