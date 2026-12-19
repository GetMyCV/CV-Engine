'use client';
import type { ReportBundle, CvReport } from '@/lib/ats/report';
import { gradeNote } from '@/lib/ats/report';
import { ScoreRing } from '@/components/ats/AtsPanel';
import Icon from '@/components/ui/Icon';
import { cx } from '@/lib/utils';

/**
 * The ATS report as a page.
 *
 * One component for the screen and for the print window, so what is read on
 * screen is what comes out of Save as PDF. It is laid out as sheets rather
 * than one long column: a page break between CVs is the difference between a
 * report and a printout.
 *
 * Every colour is also stated in words or a number. A report printed in black
 * and white, or read by someone who cannot separate red from green, has to say
 * the same thing.
 */

const band = (score: number) =>
  score >= 85
    ? { text: 'text-emerald-700', bg: 'bg-emerald-50', bar: 'bg-emerald-500' }
    : score >= 70
      ? { text: 'text-blue-700', bg: 'bg-blue-50', bar: 'bg-blue-500' }
      : score >= 50
        ? { text: 'text-amber-700', bg: 'bg-amber-50', bar: 'bg-amber-500' }
        : { text: 'text-red-700', bg: 'bg-red-50', bar: 'bg-red-500' };

const prettyDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** One A4-width sheet. `break` starts it on a fresh page when printed. */
function Sheet({ children, fresh = false }: { children: React.ReactNode; fresh?: boolean }) {
  return (
    <section
      className="ats-sheet mx-auto w-[794px] max-w-full bg-white p-10 text-ink shadow-sm ring-1 ring-slate-200 print:shadow-none print:ring-0"
      style={fresh ? { breakBefore: 'page' } : undefined}
    >
      {children}
    </section>
  );
}

function Header({ bundle }: { bundle: ReportBundle }) {
  return (
    <header className="flex items-start justify-between border-b border-slate-200 pb-4">
      <div>
        <div className="font-display text-xl font-bold">ATS Score Report</div>
        <div className="mt-0.5 text-[11px] text-ink-mute">
          {prettyDate(bundle.at)}
          {bundle.audience === 'internal' && ' · internal copy'}
        </div>
      </div>
      <div className="text-right text-[11px] text-ink-mute">
        <div className="font-semibold text-ink">CV Engine</div>
        <div>Applicant tracking review</div>
      </div>
    </header>
  );
}

function Meta({ bundle }: { bundle: ReportBundle }) {
  const rows = [
    ['Prepared for', bundle.cvs[0]?.person || bundle.project.name],
    ['Target role', bundle.project.targetRole],
    ['Employer', bundle.project.company],
    ['CVs reviewed', String(bundle.cvs.length)],
  ].filter(([, v]) => v);
  return (
    <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 text-[11px]">
      {rows.map(([k, v]) => (
        <div key={k} className="flex min-w-0 gap-2">
          <dt className="w-24 shrink-0 text-ink-mute">{k}</dt>
          <dd className="min-w-0 flex-1 break-words font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The comparison table, which only earns its place with more than one CV. */
function Comparison({ bundle }: { bundle: ReportBundle }) {
  if (bundle.cvs.length < 2) return null;
  return (
    <div className="mt-6">
      <h2 className="text-sm font-semibold">At a glance</h2>
      <table className="mt-2 w-full border-collapse text-[11px]">
        <thead>
          <tr className="border-b border-slate-200 text-left text-ink-mute">
            <th className="py-1 font-medium">CV</th>
            <th className="py-1 font-medium">Score</th>
            <th className="py-1 font-medium">Rating</th>
            <th className="py-1 font-medium">To fix</th>
          </tr>
        </thead>
        <tbody>
          {bundle.cvs.map((cv) => (
            <tr key={cv.docId} className="border-b border-slate-100">
              <td className="max-w-[280px] break-words py-1.5 pr-2">{cv.title}</td>
              <td className={cx('py-1.5 font-bold', band(cv.report.score).text)}>{cv.report.score}</td>
              <td className="py-1.5">{cv.report.grade}</td>
              <td className="py-1.5">{cv.priorities.length || '—'}</td>
            </tr>
          ))}
          <tr>
            <td className="py-1.5 pr-2 font-medium">Average</td>
            <td className="py-1.5 font-bold">{bundle.average}</td>
            <td className="py-1.5" colSpan={2} />
          </tr>
        </tbody>
      </table>
      {bundle.best && bundle.worst && bundle.best.report.score !== bundle.worst.report.score && (
        <p className="mt-2 text-[11px] text-ink-mute">
          Strongest: <span className="font-medium text-ink">{bundle.best.title}</span>. Weakest:{' '}
          <span className="font-medium text-ink">{bundle.worst.title}</span>, {bundle.best.report.score - bundle.worst.report.score} points behind.
        </p>
      )}
    </div>
  );
}

function Bars({ cv }: { cv: CvReport }) {
  return (
    <div className="mt-5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Where the score comes from</h3>
      <div className="mt-2 space-y-1.5">
        {cv.categories.map((c) => (
          <div key={c.category} className="flex items-center gap-3 text-[11px]">
            <div className="w-40 shrink-0 break-words">{c.category}</div>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div className={cx('h-full rounded-full', band(c.percent).bar)} style={{ width: `${c.percent}%` }} />
            </div>
            <div className="w-10 shrink-0 text-right font-semibold tabular-nums">{c.percent}%</div>
            <div className="w-20 shrink-0 text-right text-ink-mute">
              {c.failed > 0 ? `${c.failed} to fix` : c.warned > 0 ? `${c.warned} to improve` : 'all clear'}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Trend({ cv }: { cv: CvReport }) {
  if (cv.history.length < 1 || cv.trend.delta === null || !cv.trend.first) return null;
  const up = cv.trend.delta > 0;
  const flat = cv.trend.delta === 0;
  return (
    <div className="mt-5 rounded-xl border border-slate-200 p-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Progress</h3>
      <p className="mt-1 text-[11px]">
        {flat ? (
          <>Unchanged at {cv.report.score} since {shortDate(cv.trend.first.at)}.</>
        ) : (
          <>
            <span className={cx('font-bold', up ? 'text-emerald-700' : 'text-red-700')}>
              {up ? '+' : ''}
              {cv.trend.delta} points
            </span>{' '}
            since {shortDate(cv.trend.first.at)}, up from {cv.trend.first.score}.
          </>
        )}
      </p>
      {cv.history.length > 1 && (
        <ol className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-ink-mute">
          {cv.history.map((h) => (
            <li key={h.at}>
              {shortDate(h.at)} <span className="font-semibold text-ink">{h.score}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Priorities({ cv, audience }: { cv: CvReport; audience: ReportBundle['audience'] }) {
  if (!cv.priorities.length) {
    return <p className="mt-5 rounded-xl bg-emerald-50 p-3 text-[11px] text-emerald-800">Nothing is holding this CV back.</p>;
  }
  return (
    <div className="mt-5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-mute">
        What to fix, most important first
      </h3>
      <ol className="mt-2 space-y-2">
        {cv.priorities.map((c, i) => (
          <li key={c.id} className="flex gap-2 break-inside-avoid">
            <span
              className={cx(
                'mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full text-[9px] font-bold',
                c.status === 'fail' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700',
              )}
            >
              {i + 1}
            </span>
            <div>
              <div className="text-[11px] font-semibold">
                {c.label}
                <span className="ml-2 font-normal text-ink-mute">{c.status === 'fail' ? 'fix this' : 'worth improving'}</span>
                {audience === 'internal' && c.weight > 0 && (
                  <span className="ml-2 font-normal text-ink-mute">· {c.weight} pts</span>
                )}
              </div>
              <div className="text-[11px] text-ink-mute">{c.detail}</div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Keywords({ cv, bundle }: { cv: CvReport; bundle: ReportBundle }) {
  if (!bundle.keywords.length) return null;
  const k = cv.report.keywords;
  return (
    <div className="mt-5 break-inside-avoid">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-mute">
        Keywords from the job description — {k.percent}% matched
      </h3>
      <div className="mt-2 space-y-2 text-[11px]">
        <div>
          <div className="font-medium text-emerald-700">Found ({k.matched.length})</div>
          <div className="text-ink-mute">{k.matched.join(' · ') || 'None yet.'}</div>
        </div>
        <div>
          <div className="font-medium text-red-700">Missing ({k.missing.length})</div>
          <div className="text-ink-mute">{k.missing.join(' · ') || 'None — every keyword appears.'}</div>
        </div>
      </div>
    </div>
  );
}

export default function AtsReportSheet({ bundle }: { bundle: ReportBundle }) {
  const single = bundle.cvs.length === 1;
  return (
    <div className="ats-report space-y-6 print:space-y-0">
      <Sheet>
        <Header bundle={bundle} />
        <Meta bundle={bundle} />

        {single && bundle.cvs[0] ? (
          <>
            <div className="mt-6 flex items-center gap-5">
              <ScoreRing score={bundle.cvs[0].report.score} size={104} />
              <div>
                <div className={cx('text-lg font-bold', band(bundle.cvs[0].report.score).text)}>
                  {bundle.cvs[0].report.grade}
                </div>
                <p className="mt-0.5 max-w-sm text-[11px] text-ink-mute">{gradeNote(bundle.cvs[0].report.grade)}</p>
              </div>
            </div>
            <Bars cv={bundle.cvs[0]} />
            <Trend cv={bundle.cvs[0]} />
            <Priorities cv={bundle.cvs[0]} audience={bundle.audience} />
            <Keywords cv={bundle.cvs[0]} bundle={bundle} />
            {bundle.audience === 'client' && <Strengths cv={bundle.cvs[0]} />}
            {bundle.audience === 'internal' && <Internals cv={bundle.cvs[0]} />}
          </>
        ) : (
          <Comparison bundle={bundle} />
        )}
      </Sheet>

      {/* One sheet per CV when the report covers several. */}
      {!single &&
        bundle.cvs.map((cv) => (
          <Sheet key={cv.docId} fresh>
            <header className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="font-display text-base font-bold">{cv.title}</h2>
                <div className="text-[11px] text-ink-mute">
                  {cv.person}
                  {cv.role ? ` — ${cv.role}` : ''}
                </div>
              </div>
              <ScoreRing score={cv.report.score} size={56} />
            </header>
            <p className="mt-3 text-[11px] text-ink-mute">{gradeNote(cv.report.grade)}</p>
            <Bars cv={cv} />
            <Trend cv={cv} />
            <Priorities cv={cv} audience={bundle.audience} />
            <Keywords cv={cv} bundle={bundle} />
            {bundle.audience === 'client' && <Strengths cv={cv} />}
            {bundle.audience === 'internal' && <Internals cv={cv} />}
          </Sheet>
        ))}
    </div>
  );
}

/**
 * What is already working. Client copies only: an internal report is a list of
 * things to change, and the reassurance would be in the way.
 */
function Strengths({ cv }: { cv: CvReport }) {
  if (!cv.strengths.length) return null;
  return (
    <div className="mt-5 break-inside-avoid">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Already working</h3>
      <ul className="mt-2 grid grid-cols-2 gap-1 text-[11px]">
        {cv.strengths.map((c) => (
          <li key={c.id} className="flex items-start gap-1.5">
            <Icon name="check" className="mt-0.5 h-3 w-3 shrink-0 text-emerald-600" />
            <span>{c.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The parts only we read: every check, and the counts behind the content score. */
function Internals({ cv }: { cv: CvReport }) {
  const s = cv.report.stats;
  return (
    <div className="mt-6 border-t border-slate-200 pt-4 break-inside-avoid">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Internal — every check</h3>
      <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-0.5 text-[10px]">
        {cv.checks.map((c) => (
          <li key={c.id} className="flex items-baseline gap-1.5">
            <span
              className={cx(
                'w-10 shrink-0 font-semibold uppercase',
                c.status === 'pass'
                  ? 'text-emerald-700'
                  : c.status === 'warn'
                    ? 'text-amber-700'
                    : c.status === 'fail'
                      ? 'text-red-700'
                      : 'text-ink-mute',
              )}
            >
              {c.status}
            </span>
            <span className="flex-1">{c.label}</span>
            {c.weight > 0 && <span className="shrink-0 text-ink-mute">{c.weight}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[10px] text-ink-mute">
        {s.words} words · {s.bullets} bullets · {s.quantified} quantified · {s.actionVerbs} action verbs ·{' '}
        {s.estimatedPages} page{s.estimatedPages === 1 ? '' : 's'}
      </p>
    </div>
  );
}
