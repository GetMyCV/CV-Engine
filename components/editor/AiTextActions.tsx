'use client';
import { useState } from 'react';
import Icon from '@/components/ui/Icon';
import { cx } from '@/lib/utils';
import { runAi } from '@/lib/ai/client';
import { cleanResult } from '@/lib/ai/optimize';
import { TEXT_ACTIONS, actionById, canRun, cleanInstruction, targetWords, wordsIn, type TextActionId } from '@/lib/ai/actions';

/**
 * One named change to one field: shorter, longer, plainer.
 *
 * The result is never written straight into the field. It appears underneath
 * with both word counts, so the admin can see what the change cost before
 * taking it — the whole point of asking for "shorter" is the number going
 * down, and a model that ignores the instruction should be obvious at a
 * glance rather than discovered later in the PDF.
 */
export default function AiTextActions({
  text,
  onReplace,
  field,
  shape = 'prose',
  context,
  label = 'AI',
  className,
}: {
  text: string;
  onReplace: (next: string) => void;
  /** What this field is, for the prompt: "professional summary". */
  field: string;
  shape?: 'prose' | 'bullets';
  /** The rest of the CV and the job, so an expansion has something true to draw on. */
  context: Record<string, string>;
  /** What to call the model, so a Workers AI deployment is not credited to Claude. */
  label?: string;
  className?: string;
}) {
  const [more, setMore] = useState(false);
  const [action, setAction] = useState<TextActionId | null>(null);
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState<TextActionId | null>(null);
  const [result, setResult] = useState<{ action: TextActionId; text: string } | null>(null);
  const [error, setError] = useState('');

  const before = wordsIn(text);

  const run = async (id: TextActionId) => {
    setError('');
    setBusy(id);
    setResult(null);
    try {
      const target = targetWords(id, before);
      const raw = await runAi('rewrite-text', {
        ...context,
        text,
        field,
        shape,
        action: id,
        ...(target ? { targetWords: String(target) } : {}),
        ...(id === 'custom' ? { instruction: cleanInstruction(instruction) } : {}),
      });
      setResult({ action: id, text: cleanResult(raw, shape) });
    } catch (e) {
      setError(e instanceof Error ? e.message : `${label} could not be reached`);
    } finally {
      setBusy(null);
    }
  };

  const shown = TEXT_ACTIONS.filter((a) => a.primary || more);
  const after = result ? wordsIn(result.text) : 0;
  const delta = result ? after - before : 0;

  return (
    <div className={cx('rounded-xl border border-slate-200 bg-white p-2', className)}>
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-semibold text-ink-mute">
          <Icon name="sparkles" className="h-3 w-3" /> {label}
        </span>
        {shown.map((a) => (
          <button
            key={a.id}
            className={cx('rounded-full px-2.5 py-1 text-xs font-medium ring-1 transition', busy === a.id ? 'bg-brand-50 text-brand-700 ring-brand-200' : 'text-ink-soft ring-slate-200 hover:bg-slate-50', action === a.id && a.id === 'custom' && 'bg-brand-50 text-brand-700 ring-brand-200')}
            title={a.hint}
            disabled={busy !== null || before === 0}
            onClick={() => {
              if (a.id === 'custom') {
                setAction(action === 'custom' ? null : 'custom');
                return;
              }
              setAction(a.id);
              void run(a.id);
            }}
          >
            {busy === a.id ? 'Thinking…' : a.label}
          </button>
        ))}
        {!more && (
          <button className="rounded-full px-2 py-1 text-xs text-ink-mute hover:text-ink" onClick={() => setMore(true)}>
            More…
          </button>
        )}
        {before === 0 && <span className="text-[11px] text-ink-mute">Write something first.</span>}
      </div>

      {action === 'custom' && (
        <div className="mt-2 flex gap-2">
          <input
            className="input flex-1 py-1 text-xs"
            placeholder="e.g. mention the Europass format and drop the second sentence"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canRun('custom', text, instruction) && !busy) void run('custom');
            }}
          />
          <button className="btn-secondary btn-sm" disabled={!canRun('custom', text, instruction) || busy !== null} onClick={() => void run('custom')}>
            {busy === 'custom' ? 'Thinking…' : 'Go'}
          </button>
        </div>
      )}

      {error && <p className="mt-2 rounded-lg bg-red-50 px-2 py-1.5 text-xs text-red-700">{error}</p>}

      {result && (
        <div className="mt-2 rounded-lg border border-brand-200 bg-brand-50/40 p-2">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-mute">
            <span className="font-semibold text-brand-700">{actionById(result.action).label}</span>
            <span>
              {before} → {after} words
            </span>
            <span className={cx('chip', delta < 0 ? 'bg-emerald-100 text-emerald-700' : delta > 0 ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600')}>
              {delta === 0 ? 'same length' : `${delta > 0 ? '+' : ''}${delta}`}
            </span>
          </div>
          <pre className="mt-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap rounded bg-white p-2 text-xs ring-1 ring-slate-200">{result.text}</pre>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              className="btn-primary btn-sm"
              onClick={() => {
                onReplace(result.text);
                setResult(null);
              }}
            >
              Use this
            </button>
            <button className="btn-secondary btn-sm" disabled={busy !== null} onClick={() => void run(result.action)}>
              Try again
            </button>
            <button className="btn-ghost btn-sm" onClick={() => setResult(null)}>
              Discard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
