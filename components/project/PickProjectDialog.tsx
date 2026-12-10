'use client';
import { useMemo, useState } from 'react';
import Modal from '@/components/ui/Modal';
import Icon from '@/components/ui/Icon';
import { TextInput } from '@/components/ui/fields';
import { cx } from '@/lib/utils';
import { STATUSES } from '@/lib/projects';
import type { Project } from '@/lib/types';

/**
 * Puts a request or a questionnaire into a CV project that already exists.
 *
 * The project page can already reach out and adopt one of these. This is the
 * same move from the end where the admin notices it is needed: a row in the
 * inbox, sitting next to the project it plainly belongs to.
 *
 * Projects that cannot take it are still listed, greyed out with the reason,
 * because "that one is already taken" is as often the answer the admin came
 * looking for as the link itself.
 */
export default function PickProjectDialog({
  noun,
  clientName,
  projects,
  problemOf,
  currentId,
  onClose,
  onPick,
}: {
  /** "template request" or "questionnaire", for the copy. */
  noun: string;
  clientName: string;
  /** Every project, ranked likeliest first by the caller. */
  projects: Project[];
  /** Why that project cannot take it, or null when it can. */
  problemOf: (project: Project) => string | null;
  /** The project it is in now, if any — shown as where it would move from. */
  currentId: string | null;
  onClose: () => void;
  onPick: (project: Project) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return projects
      .filter((p) => !needle || `${p.name} ${p.targetRole} ${p.company}`.toLowerCase().includes(needle))
      .map((p) => ({ project: p, problem: problemOf(p) }));
  }, [projects, problemOf, query]);

  const open = rows.filter((r) => !r.problem).length;

  const choose = async (project: Project) => {
    setBusy(project.id);
    try {
      await onPick(project);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={currentId ? `Move this ${noun} to another project` : `Add this ${noun} to a project`}
      wide
      footer={
        <button className="btn-secondary" onClick={onClose}>
          Cancel
        </button>
      }
    >
      {projects.length === 0 ? (
        <p className="text-sm text-ink-mute">
          There are no projects yet. Start one from the client’s chosen template or their answers, and it will appear here.
        </p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-ink-mute">
            {open === 0
              ? `Every project already has a ${noun}. Take the other one out first, or start a new project.`
              : `${open === 1 ? 'One project' : `${open} projects`} can take this ${noun}${
                  clientName ? `, ${clientName.split(' ')[0]}’s likeliest first` : ', most recent first'
                }. Adding it only points it at that project — nothing is copied, and you can take it out again.`}
          </p>

          {projects.length > 4 && <TextInput label="Search" value={query} onChange={setQuery} placeholder="Project, role or company" />}

          <ul className="max-h-[50vh] space-y-2 overflow-y-auto">
            {rows.map(({ project, problem }) => {
              const status = STATUSES.find((s) => s.id === project.status);
              // A project created from the dashboard is named after exactly
              // these two, so don't print the same line twice.
              const made = [project.targetRole, project.company].filter(Boolean).join(' · ');
              const where = made === project.name ? '' : made;
              return (
                <li key={project.id}>
                  <button
                    type="button"
                    disabled={Boolean(problem) || busy !== null}
                    onClick={() => choose(project)}
                    title={problem ?? undefined}
                    className={cx(
                      'flex w-full items-start gap-3 rounded-xl border p-3 text-left transition',
                      problem
                        ? 'cursor-not-allowed border-slate-200 bg-slate-50 opacity-70'
                        : 'border-slate-200 bg-white hover:border-brand-300 hover:bg-brand-50/40 disabled:opacity-60',
                    )}
                  >
                    <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ background: project.color }} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-2">
                        <span className="font-medium">{project.name}</span>
                        {status && <span className={cx('chip', status.className)}>{status.label}</span>}
                        {project.id === currentId && <span className="chip bg-brand-50 text-brand-700">Where it is now</span>}
                      </span>
                      {where && <span className="mt-0.5 block truncate text-xs text-ink-mute">{where}</span>}
                      <span className="mt-0.5 block text-xs text-ink-mute">
                        {problem ?? `Last worked on ${new Date(project.updatedAt).toLocaleDateString()}`}
                      </span>
                    </span>
                    {!problem && (
                      <span className="flex shrink-0 items-center gap-1 self-center text-xs font-semibold text-brand-600">
                        {busy === project.id ? (
                          'Adding…'
                        ) : (
                          <>
                            <Icon name="plus" className="h-3.5 w-3.5" /> {currentId ? 'Move here' : 'Add'}
                          </>
                        )}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>

          {rows.length === 0 && <p className="text-sm text-ink-mute">No project matches “{query}”.</p>}
        </div>
      )}
    </Modal>
  );
}
