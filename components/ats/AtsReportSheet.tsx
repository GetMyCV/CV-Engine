'use client';
import type { ReportBundle, CvReport } from '@/lib/ats/report';
import { CATEGORY_NOTES, gradeNote } from '@/lib/ats/report';
import { CategoryBars, CvScores, Gauge, KeywordSplit, MiniRatio, ScoreHistory, StatTile, VIZ, bandOf } from './ReportCharts';
import Icon from '@/components/ui/Icon';

/**
 * The ATS report as a page.
 *
 * One component for the screen and the print window, laid out once at the
 * width of a printed page and scaled to whatever shows it, so the preview is
 * the PDF rather than a reflowed version of it. There are no viewport
 * breakpoints in here for that reason — a `sm:` class would make a phone
 * produce a different PDF from a laptop.
 *
 * It is built in bands across the full width rather than one column down the
 * middle: a column of short paragraphs on A4 leaves most of the paper empty,
 * and empty paper reads as "there was not much to say".
 *
 * Every colour is also said in a word or a number. A report printed in black
 * and white, or read by someone who cannot separate red from green, has to
 * carry the same meaning.
 */

const prettyDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function Sheet({ children, fresh = false }: { children: React.ReactNode; fresh?: boolean }) {
  return (
    <section
      className="ats-sheet mx-auto w-[794px] max-w-full bg-white px-8 py-7 text-ink shadow-sm ring-1 ring-slate-200 print:shadow-none print:ring-0"
      style={fresh ? { breakBefore: 'page' } : undefined}
    >
      {children}
    </section>
  );
}

/** A band heading: small, quiet, and never taking a line to itself for nothing. */
const Band = ({ children }: { children: React.ReactNode }) => (
  <h3 className="text-[10px] font-semibold uppercase tracking-wider text-ink-mute">{children}</h3>
);

function Header({ bundle }: { bundle: ReportBundle }) {
  const meta = [
    ['Prepared for', bundle.cvs[0]?.person || bundle.project.name],
    ['Target role', bundle.project.targetRole],
    ['Employer', bundle.project.company],
  ].filter(([, v]) => v);
  return (
    <header className="border-b border-slate-200 pb-3">
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <div className="font-display text-xl font-bold leading-tight">ATS Score Report</div>
          <div className="mt-0.5 text-[10px] text-ink-mute">
            {prettyDate(bundle.at)} · {bundle.cvs.length} CV{bundle.cvs.length === 1 ? '' : 's'} reviewed
            {bundle.audience === 'internal' && ' · internal copy'}
          </div>
        </div>
        <div className="shrink-0 text-right text-[10px] leading-tight text-ink-mute">
          <div className="text-[11px] font-semibold text-ink">CV Engine</div>
          Applicant tracking review
        </div>
      </div>
      {meta.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[10px]">
          {meta.map(([k, v]) => (
            <span key={k} className="min-w-0">
              <span className="text-ink-mute">{k}: </span>
              <span className="font-medium">{v}</span>
            </span>
          ))}
        </div>
      )}
    </header>
  );
}

/** Score, what it means, and the three counts behind it — one full-width band. */
function Headline({ cv }: { cv: CvReport }) {
  const { color, word } = bandOf(cv.report.score);
  const s = cv.report.stats;
  return (
    <div className="mt-4 flex items-center gap-6">
      <div className="shrink-0">
        <Gauge score={cv.report.score} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-base font-bold" style={{ color }}>
            {cv.report.grade}
          </span>
          {cv.report.grade !== word && <span className="text-[10px] text-ink-mute">({word} band)</span>}
        </div>
        <p className="mt-1 text-[11px] leading-snug text-ink-mute">{gradeNote(cv.report.grade)}</p>
        <div className="mt-2.5 grid grid-cols-4 gap-2">
          <StatTile value={cv.counts.passed} label="passing" tone="good" />
          <StatTile value={cv.counts.warned} label="to improve" tone="warning" />
          <StatTile value={cv.counts.failed} label="to fix" tone="critical" />
          <StatTile value={`${s.estimatedPages}p`} label={`${s.words} words`} />
        </div>
      </div>
    </div>
  );
}

/** Categories on the left, keywords and the climb on the right. */
function Middle({ cv, bundle }: { cv: CvReport; bundle: ReportBundle }) {
  const s = cv.report.stats;
  const hasKeywords = bundle.keywords.length > 0;
  // The line needs two points, but the sentence only needs one earlier run —
  // "+26 since 3 Dec" is the whole reason the history is kept, and gating the
  // band on the chart hid it after the very first report.
  const hasTrend = cv.trend.delta !== null && cv.trend.first !== null;
  const hasChart = cv.history.length >= 2;
  return (
    <div className="mt-5 grid grid-cols-2 gap-6">
      <div>
        <Band>Where the score comes from</Band>
        <div className="mt-2">
          <CategoryBars categories={cv.categories} />
        </div>
      </div>
      <div className="space-y-4">
        {hasKeywords && (
          <div>
            <Band>Keywords from the advert</Band>
            <div className="mt-2">
              <KeywordSplit matched={cv.report.keywords.matched.length} missing={cv.report.keywords.missing.length} />
            </div>
          </div>
        )}
        {hasTrend && (
          <div>
            <Band>Progress</Band>
            {hasChart && (
              <div className="mt-1">
                <ScoreHistory history={cv.history} />
              </div>
            )}
            {cv.trend.delta !== null && cv.trend.first && (
              <p className="text-[10px] text-ink-mute">
                {cv.trend.delta === 0 ? (
                  <>Unchanged since {shortDate(cv.trend.first.at)}.</>
                ) : (
                  <>
                    <span className="font-bold" style={{ color: cv.trend.delta > 0 ? VIZ.good : VIZ.critical }}>
                      {cv.trend.delta > 0 ? '+' : ''}
                      {cv.trend.delta} points
                    </span>{' '}
                    since {shortDate(cv.trend.first.at)}.
                  </>
                )}
              </p>
            )}
          </div>
        )}
        {/* Always shown: it is the part a client can act on without us. */}
        {
          <div>
            <Band>How the writing reads</Band>
            <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
              <MiniRatio value={s.quantified} of={s.bullets} label="Bullets with a number" width={140} />
              <MiniRatio value={s.actionVerbs} of={s.bullets} label="Bullets opening on a verb" width={140} />
            </div>
            <p className="mt-2 text-[10px] leading-snug text-ink-mute">
              A bullet carrying a figure — a percentage, a count, a sum — is the one a recruiter stops on.
            </p>
          </div>
        }
      </div>
    </div>
  );
}

function Priorities({ cv, audience }: { cv: CvReport; audience: ReportBundle['audience'] }) {
  if (!cv.priorities.length) {
    return (
      <p className="mt-4 rounded-lg px-3 py-2 text-[11px]" style={{ background: '#ecfdf3', color: '#065f2b' }}>
        Nothing is holding this CV back — every check either passes or is a note.
      </p>
    );
  }
  return (
    <div className="mt-5">
      <Band>What to fix, most important first</Band>
      <ol className="mt-2 grid grid-cols-2 gap-x-6 gap-y-2">
        {cv.priorities.map((c, i) => (
          <li key={c.id} className="flex gap-2 break-inside-avoid">
            <span
              className="mt-px grid h-4 w-4 shrink-0 place-items-center rounded-full text-[9px] font-bold text-white"
              style={{ background: c.status === 'fail' ? VIZ.critical : VIZ.warning, color: c.status === 'fail' ? '#ffffff' : '#0b0b0b' }}
            >
              {i + 1}
            </span>
            <div className="min-w-0">
              <div className="text-[10.5px] font-semibold leading-snug">
                {c.label}
                <span className="ml-1.5 font-normal text-ink-mute">
                  {c.status === 'fail' ? 'fix' : 'improve'}
                  {audience === 'internal' && c.weight > 0 ? ` · ${c.weight} pts` : ''}
                </span>
              </div>
              <div className="text-[10px] leading-snug text-ink-mute">{c.detail}</div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function MissingWords({ cv }: { cv: CvReport }) {
  const missing = cv.report.keywords.missing;
  if (!missing.length) return null;
  return (
    <div className="mt-4 break-inside-avoid">
      <Band>Words the advert uses that this CV does not</Band>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {missing.map((k) => (
          <span key={k} className="rounded border px-1.5 py-0.5 text-[10px]" style={{ borderColor: VIZ.missing, color: '#9a3d10' }}>
            {k}
          </span>
        ))}
      </div>
      <p className="mt-1.5 text-[10px] text-ink-mute">
        Work the true ones into a bullet where they already describe what was done. Added anywhere else, a screener sees
        the word and a reader sees padding.
      </p>
    </div>
  );
}

function Strengths({ cv }: { cv: CvReport }) {
  if (!cv.strengths.length) return null;
  return (
    <div className="mt-4 break-inside-avoid">
      <Band>Already working</Band>
      <ul className="mt-1.5 grid grid-cols-3 gap-x-4 gap-y-1 text-[10px]">
        {cv.strengths.map((c) => (
          <li key={c.id} className="flex items-start gap-1">
            <span className="mt-0.5 shrink-0" style={{ color: VIZ.good }}>
              <Icon name="check" className="h-2.5 w-2.5" />
            </span>
            <span className="leading-snug">{c.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * What the six categories mean. A client handed a number asks what was
 * measured, and it closes a page that would otherwise end halfway down.
 */
function WhatWasChecked({ cv }: { cv: CvReport }) {
  return (
    <div className="mt-5 break-inside-avoid border-t border-slate-200 pt-3">
      <Band>What was checked</Band>
      <dl className="mt-1.5 grid grid-cols-2 gap-x-6 gap-y-1.5">
        {cv.categories.map((c) => (
          <div key={c.category} className="text-[10px] leading-snug">
            <dt className="inline font-semibold">{c.category}</dt>
            <dd className="inline text-ink-mute"> — {CATEGORY_NOTES[c.category]}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[10px] text-ink-mute">
        Each check carries a weight, and the score is the weight earned out of the weight available. A warning counts
        half. The checks are the ones applicant tracking systems and recruiters apply in practice, not a guess at any
        one employer&rsquo;s settings.
      </p>
    </div>
  );
}

function Internals({ cv }: { cv: CvReport }) {
  const s = cv.report.stats;
  return (
    <div className="mt-5 break-inside-avoid border-t border-slate-200 pt-3">
      <Band>Internal — every check</Band>
      <ul className="mt-1.5 grid grid-cols-3 gap-x-5 gap-y-0.5 text-[9.5px]">
        {cv.checks.map((c) => (
          <li key={c.id} className="flex items-baseline gap-1">
            <span
              className="w-8 shrink-0 font-semibold uppercase"
              style={{
                color:
                  c.status === 'pass' ? VIZ.good : c.status === 'warn' ? '#8a6100' : c.status === 'fail' ? VIZ.critical : VIZ.muted,
              }}
            >
              {c.status}
            </span>
            <span className="min-w-0 flex-1 leading-snug">{c.label}</span>
            {c.weight > 0 && <span className="shrink-0 text-ink-mute">{c.weight}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[9.5px] text-ink-mute">
        {s.words} words · {s.bullets} bullets · {s.quantified} quantified · {s.actionVerbs} action verbs ·{' '}
        {s.estimatedPages} page{s.estimatedPages === 1 ? '' : 's'} · keyword match {cv.report.keywords.percent}%
      </p>
    </div>
  );
}

/** Everything one CV gets, whether it is the only one or one of six. */
function CvBody({ cv, bundle }: { cv: CvReport; bundle: ReportBundle }) {
  return (
    <>
      <Headline cv={cv} />
      <Middle cv={cv} bundle={bundle} />
      <Priorities cv={cv} audience={bundle.audience} />
      <MissingWords cv={cv} />
      {bundle.audience === 'client' && <Strengths cv={cv} />}
      {bundle.audience === 'client' && <WhatWasChecked cv={cv} />}
      {bundle.audience === 'internal' && <Internals cv={cv} />}
    </>
  );
}

export default function AtsReportSheet({ bundle }: { bundle: ReportBundle }) {
  const single = bundle.cvs.length === 1;
  const ranked = [...bundle.cvs].sort((a, b) => b.report.score - a.report.score);

  return (
    <div className="ats-report space-y-6 print:space-y-0" style={{ printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' }}>
      <Sheet>
        <Header bundle={bundle} />
        {single && bundle.cvs[0] ? (
          <CvBody cv={bundle.cvs[0]} bundle={bundle} />
        ) : (
          <>
            <div className="mt-4 flex items-center gap-6">
              <div className="shrink-0">
                <Gauge score={bundle.average} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-base font-bold">Average across {bundle.cvs.length} CVs</div>
                <p className="mt-1 text-[11px] leading-snug text-ink-mute">
                  {bundle.best && bundle.worst && bundle.best.report.score !== bundle.worst.report.score ? (
                    <>
                      Strongest is <span className="font-semibold text-ink">{bundle.best.title}</span> at{' '}
                      {bundle.best.report.score}; weakest is <span className="font-semibold text-ink">{bundle.worst.title}</span> at{' '}
                      {bundle.worst.report.score}, {bundle.best.report.score - bundle.worst.report.score} points behind.
                    </>
                  ) : (
                    <>Every CV in this report scores the same.</>
                  )}
                </p>
                <div className="mt-2.5 grid grid-cols-3 gap-2">
                  <StatTile value={bundle.cvs.reduce((n, c) => n + c.counts.passed, 0)} label="checks passing" tone="good" />
                  <StatTile value={bundle.cvs.reduce((n, c) => n + c.counts.warned, 0)} label="to improve" tone="warning" />
                  <StatTile value={bundle.cvs.reduce((n, c) => n + c.counts.failed, 0)} label="to fix" tone="critical" />
                </div>
              </div>
            </div>
            <div className="mt-5">
              <Band>Score by CV</Band>
              <div className="mt-2">
                <CvScores rows={ranked.map((c) => ({ label: c.title, score: c.report.score }))} />
              </div>
            </div>
          </>
        )}
      </Sheet>

      {!single &&
        bundle.cvs.map((cv) => (
          <Sheet key={cv.docId} fresh>
            <header className="flex items-start justify-between gap-6 border-b border-slate-200 pb-2">
              <div className="min-w-0">
                <h2 className="font-display text-base font-bold leading-tight">{cv.title}</h2>
                <div className="text-[10px] text-ink-mute">
                  {cv.person}
                  {cv.role ? ` — ${cv.role}` : ''}
                </div>
              </div>
              <div className="shrink-0 text-right text-[10px] text-ink-mute">{prettyDate(bundle.at)}</div>
            </header>
            <CvBody cv={cv} bundle={bundle} />
          </Sheet>
        ))}
    </div>
  );
}
