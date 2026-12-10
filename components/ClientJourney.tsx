'use client';
import { useState } from 'react';
import Link from 'next/link';
import Icon from '@/components/ui/Icon';
import Modal from '@/components/ui/Modal';
import { TextArea, TextInput } from '@/components/ui/fields';
import { firstName } from '@/lib/questionnaire';
import { DEFAULT_INTAKE_MESSAGE } from '@/lib/questionnaire';
import { inviteText, type ClientDetails, type ClientJourney, type JourneyStep } from '@/lib/client-journey';
import { cx } from '@/lib/utils';

/**
 * The client's side of a project, in one place: which template they chose and
 * how far through the questionnaire they are, with the links to send them.
 *
 * Both links are the short ones wherever a code exists, because this is the
 * panel the administrator copies from.
 */

const DEFAULT_TEMPLATE_MESSAGE =
  'Please choose the CV template you like. Tap a design to preview it, then press “Choose this template”. I will build your CV in that design.';

const DOT: Record<JourneyStep['stage'], string> = {
  none: 'bg-slate-300',
  waiting: 'bg-amber-400',
  working: 'bg-brand-500',
  done: 'bg-emerald-500',
};

export default function ClientJourneyPanel({
  journey,
  onStartTemplates,
  onStartQuestionnaire,
  onLinkExisting,
  onUnlink,
  linkable,
  onCopied,
}: {
  journey: ClientJourney;
  onStartTemplates: (client: ClientDetails, message: string) => Promise<void>;
  onStartQuestionnaire: (client: ClientDetails, message: string) => Promise<void>;
  /** Opens the picker of requests and questionnaires attached to no project. */
  onLinkExisting: (kind: 'templates' | 'questionnaire') => void;
  /** Detaches what is attached, leaving the record itself untouched. */
  onUnlink: (kind: 'templates' | 'questionnaire') => Promise<void>;
  /** How many unattached records of each kind there are, so the offer to link
      only appears when there is something to link. */
  linkable: { templates: number; questionnaire: number };
  onCopied: (what: string) => void;
}) {
  const [asking, setAsking] = useState<'templates' | 'questionnaire' | null>(null);
  const { client, templates, questionnaire } = journey;
  const who = firstName(client.name);

  return (
    <section className="card mt-6 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold">
          Client{client.name ? <span className="text-ink-soft"> · {client.name}</span> : <span className="text-sm font-normal text-ink-mute"> — not linked to a client yet</span>}
        </h2>
        {(client.email || client.phone) && <p className="text-xs text-ink-mute">{[client.email, client.phone].filter(Boolean).join(' · ')}</p>}
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        <Step
          icon="palette"
          title="Template selection"
          step={templates}
          who={who}
          kind="templates"
          href={journey.request ? `/requests?open=${journey.request.id}` : undefined}
          hrefLabel="Open in Client requests"
          onStart={() => setAsking('templates')}
          onLinkExisting={() => onLinkExisting('templates')}
          onUnlink={() => onUnlink('templates')}
          linkable={linkable.templates}
          onCopied={onCopied}
        />
        <Step
          icon="file"
          title="CV questionnaire"
          step={questionnaire}
          who={who}
          kind="questionnaire"
          href={journey.intake ? `/intake?open=${journey.intake.id}` : undefined}
          hrefLabel="Read the answers"
          onStart={() => setAsking('questionnaire')}
          onLinkExisting={() => onLinkExisting('questionnaire')}
          onUnlink={() => onUnlink('questionnaire')}
          linkable={linkable.questionnaire}
          onCopied={onCopied}
        />
      </div>

      {asking && (
        <StartDialog
          kind={asking}
          client={client}
          onClose={() => setAsking(null)}
          onConfirm={async (details, message) => {
            await (asking === 'templates' ? onStartTemplates(details, message) : onStartQuestionnaire(details, message));
            setAsking(null);
          }}
        />
      )}
    </section>
  );
}

function Step({
  icon,
  title,
  step,
  who,
  kind,
  href,
  hrefLabel,
  onStart,
  onLinkExisting,
  onUnlink,
  linkable,
  onCopied,
}: {
  icon: string;
  title: string;
  step: JourneyStep;
  who: string;
  kind: 'templates' | 'questionnaire';
  href?: string;
  hrefLabel: string;
  onStart: () => void;
  onLinkExisting: () => void;
  onUnlink: () => Promise<void>;
  linkable: number;
  onCopied: (what: string) => void;
}) {
  const [unlinking, setUnlinking] = useState(false);
  const text = step.url ? inviteText(kind, who, step.url) : '';
  return (
    <div className="rounded-xl border border-slate-200 p-3">
      <div className="flex items-center gap-2">
        <span className={cx('h-2 w-2 shrink-0 rounded-full', DOT[step.stage])} aria-hidden />
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="ml-auto text-xs text-ink-mute">{step.label}</span>
      </div>
      <p className="mt-1 text-xs text-ink-soft">{step.detail}</p>

      {step.url ? (
        <>
          <p className="mt-2 line-clamp-2 break-all font-mono text-[11px] text-brand-700" title={step.url}>
            {step.url.replace(/^https?:\/\//, '')}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              className="btn-secondary btn-sm"
              onClick={async () => {
                await navigator.clipboard.writeText(step.url);
                onCopied(`${title} link`);
              }}
            >
              <Icon name="copy" className="h-3.5 w-3.5" /> Copy link
            </button>
            <a className="btn-secondary btn-sm" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
              WhatsApp
            </a>
            {href && (
              <Link className="btn-ghost btn-sm" href={href}>
                {hrefLabel}
              </Link>
            )}
            <button
              className="btn-ghost btn-sm text-ink-mute"
              disabled={unlinking}
              title="Detach this from the project. The request itself is kept."
              onClick={async () => {
                setUnlinking(true);
                try {
                  await onUnlink();
                } finally {
                  setUnlinking(false);
                }
              }}
            >
              {unlinking ? 'Unlinking…' : 'Unlink'}
            </button>
          </div>
          {!step.short && <p className="mt-1.5 text-[11px] text-amber-700">This is the full link — short links need the database.</p>}
        </>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button className="btn-primary btn-sm" onClick={onStart}>
            <Icon name="plus" className="h-3.5 w-3.5" /> Send {kind === 'templates' ? 'a template link' : 'the questionnaire'}
          </button>
          {/* Only offered when something is actually waiting to be attached,
              so the panel does not advertise an empty picker. */}
          {linkable > 0 && (
            <button className="btn-secondary btn-sm" onClick={onLinkExisting}>
              Link an existing one ({linkable})
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function StartDialog({
  kind,
  client,
  onClose,
  onConfirm,
}: {
  kind: 'templates' | 'questionnaire';
  client: ClientDetails;
  onClose: () => void;
  onConfirm: (client: ClientDetails, message: string) => Promise<void>;
}) {
  const [name, setName] = useState(client.name);
  const [email, setEmail] = useState(client.email);
  const [phone, setPhone] = useState(client.phone);
  const [message, setMessage] = useState(kind === 'templates' ? DEFAULT_TEMPLATE_MESSAGE : DEFAULT_INTAKE_MESSAGE);
  const [busy, setBusy] = useState(false);

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={kind === 'templates' ? 'Send a template selection link' : 'Send the CV questionnaire'}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn-primary"
            disabled={busy || !name.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm({ name: name.trim(), email: email.trim(), phone: phone.trim() }, message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Creating…' : 'Create the link'}
          </button>
        </>
      }
    >
      <p className="text-sm text-ink-soft">
        This is linked to the project, so whatever the client chooses or writes comes back here.
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <TextInput label="Client name" value={name} onChange={setName} />
        <TextInput label="Email (optional)" type="email" value={email} onChange={setEmail} />
        <TextInput label="WhatsApp / phone (optional)" type="tel" value={phone} onChange={setPhone} hint="With country code" />
        <TextArea className="sm:col-span-3" label="Message the client sees" value={message} onChange={setMessage} rows={4} />
      </div>
    </Modal>
  );
}
