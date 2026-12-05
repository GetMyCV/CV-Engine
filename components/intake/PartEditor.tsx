'use client';
import { MonthInput, Select, TextArea, TextInput, Toggle } from '@/components/ui/fields';
import Icon from '@/components/ui/Icon';
import { entryIsEmpty, entryTitle, newEntry, type IntakeAnswers, type IntakeField, type IntakeGroup, type IntakePart } from '@/lib/questionnaire';
import { cx } from '@/lib/utils';

/**
 * Renders one part of the questionnaire from the schema in lib/questionnaire.ts,
 * so the client form and the admin's copy always show the same questions in the
 * same order. Repeatable parts (jobs, degrees, projects, certificates,
 * referees) let the client add and remove entries.
 */

const isOn = (v?: string) => /^(1|true|yes|on)$/i.test(v ?? '');

function FieldInput({ field, value, onChange }: { field: IntakeField; value: string; onChange: (v: string) => void }) {
  const label = field.q ? `${field.q}. ${field.label}` : field.label;
  const common = { label, hint: field.hint, className: field.wide ? 'sm:col-span-2' : undefined, value, onChange, placeholder: field.placeholder };
  switch (field.kind) {
    case 'textarea':
      return <TextArea {...common} rows={field.hint && field.hint.length > 120 ? 4 : 3} maxLength={8000} />;
    case 'select':
      return <Select {...common} options={(field.options ?? []).map((o) => ({ value: o, label: o || 'Please choose…' }))} />;
    case 'month':
      return <MonthInput label={label} value={value} onChange={onChange} className={field.wide ? 'sm:col-span-2' : undefined} />;
    case 'toggle':
      return (
        <div className={cx('flex items-end pb-1', field.wide && 'sm:col-span-2')}>
          <Toggle label={field.label} checked={isOn(value)} onChange={(v) => onChange(v ? 'yes' : '')} />
        </div>
      );
    case 'email':
      return <TextInput {...common} type="email" autoComplete="email" maxLength={200} />;
    case 'tel':
      return <TextInput {...common} type="tel" autoComplete="tel" maxLength={60} />;
    case 'url':
      return <TextInput {...common} type="url" maxLength={300} />;
    default:
      return <TextInput {...common} maxLength={500} />;
  }
}

export default function PartEditor({
  part,
  answers,
  onField,
  onGroup,
  showRequired,
}: {
  part: IntakePart;
  answers: IntakeAnswers;
  onField: (id: string, value: string) => void;
  onGroup: (groupId: string, entries: IntakeAnswers['groups'][string]) => void;
  /** After a failed “send”, marks the required questions that are still blank. */
  showRequired?: boolean;
}) {
  return (
    <div className="space-y-6">
      {part.intro && <p className="rounded-xl bg-brand-50 p-3 text-sm text-brand-900">{part.intro}</p>}

      {part.fields.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {part.fields.map((f) => (
            <div
              key={f.id}
              className={cx(
                f.wide && 'sm:col-span-2',
                showRequired && f.required && !(answers.fields[f.id] ?? '').trim() && 'rounded-xl ring-2 ring-rose-300 ring-offset-4',
              )}
            >
              <FieldInput field={{ ...f, wide: false }} value={answers.fields[f.id] ?? ''} onChange={(v) => onField(f.id, v)} />
              {f.required && !(answers.fields[f.id] ?? '').trim() && <p className="mt-1 text-[11px] font-semibold text-rose-600">Needed for your CV</p>}
            </div>
          ))}
        </div>
      )}

      {part.groups.map((g) => (
        <GroupEditor key={g.id} group={g} entries={answers.groups[g.id] ?? []} onChange={(rows) => onGroup(g.id, rows)} />
      ))}
    </div>
  );
}

function GroupEditor({ group, entries, onChange }: { group: IntakeGroup; entries: IntakeAnswers['groups'][string]; onChange: (rows: IntakeAnswers['groups'][string]) => void }) {
  const list = entries.length ? entries : [newEntry()];
  const set = (i: number, fieldId: string, value: string) => onChange(list.map((e, j) => (j === i ? { ...e, values: { ...e.values, [fieldId]: value } } : e)));
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-base font-semibold">{group.title}</h3>
        <span className="text-xs text-ink-mute">{list.filter((e) => !entryIsEmpty(e, group)).length} added</span>
      </div>
      {group.intro && <p className="mt-1 text-sm text-ink-soft">{group.intro}</p>}
      <div className="mt-3 space-y-4">
        {list.map((entry, i) => (
          <div key={entry.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-ink-soft">{entryTitle(entry, group, i)}</span>
              {list.length > 1 && (
                <button
                  type="button"
                  className="btn-ghost btn-sm text-red-600"
                  onClick={() => onChange(list.filter((_, j) => j !== i))}
                  aria-label={`Remove ${group.singular} ${i + 1}`}
                >
                  <Icon name="trash" className="h-3.5 w-3.5" /> Remove
                </button>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {group.fields.map((f) => (
                <FieldInput key={f.id} field={f} value={entry.values[f.id] ?? ''} onChange={(v) => set(i, f.id, v)} />
              ))}
            </div>
          </div>
        ))}
      </div>
      {list.length < group.max && (
        <button type="button" className="btn-secondary btn-sm mt-3" onClick={() => onChange([...list, newEntry()])}>
          <Icon name="plus" className="h-3.5 w-3.5" /> Add another {group.singular}
        </button>
      )}
    </section>
  );
}

/** Read-only version of a part, for the administrator's copy of the answers. */
export function PartAnswers({ part, answers }: { part: IntakePart; answers: IntakeAnswers }) {
  const Row = ({ label, value, q }: { label: string; value: string; q?: number }) => (
    <div className="py-1.5">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-ink-mute">
        {q ? `${q}. ` : ''}
        {label}
      </dt>
      <dd className="whitespace-pre-line text-sm text-ink">{value}</dd>
    </div>
  );
  const fieldRows = part.fields
    .map((f) => ({ f, v: (answers.fields[f.id] ?? '').trim() }))
    .filter(({ f, v }) => (f.kind === 'toggle' ? isOn(v) : Boolean(v)));
  const groupRows = part.groups.map((g) => ({ g, rows: (answers.groups[g.id] ?? []).filter((e) => !entryIsEmpty(e, g)) })).filter(({ rows }) => rows.length);
  if (!fieldRows.length && !groupRows.length) return null;
  return (
    <section className="border-t border-slate-100 py-3 first:border-0">
      <h3 className="font-display text-sm font-bold text-ink">
        {part.icon} Part {part.number}: {part.title}
      </h3>
      {fieldRows.length > 0 && (
        <dl className="mt-1 divide-y divide-slate-50">
          {fieldRows.map(({ f, v }) => (
            <Row key={f.id} label={f.label} q={f.q} value={f.kind === 'toggle' ? 'Yes' : v} />
          ))}
        </dl>
      )}
      {groupRows.map(({ g, rows }) => (
        <div key={g.id} className="mt-2 space-y-2">
          {rows.map((e, i) => (
            <div key={e.id} className="rounded-xl bg-slate-50 p-3">
              <p className="text-sm font-semibold">{entryTitle(e, g, i)}</p>
              <dl className="mt-1 divide-y divide-white">
                {g.fields
                  .map((f) => ({ f, v: (e.values[f.id] ?? '').trim() }))
                  .filter(({ f, v }) => (f.kind === 'toggle' ? isOn(v) : Boolean(v)))
                  .map(({ f, v }) => (
                    <Row key={f.id} label={f.label} value={f.kind === 'toggle' ? 'Yes' : v} />
                  ))}
              </dl>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
