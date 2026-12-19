'use client';
import type { AtsScoreEntry } from '@/lib/types';
import type { CategoryScore } from '@/lib/ats/report';

/**
 * The report's charts, drawn as inline SVG.
 *
 * Inline because the report is printed: a canvas or an external library is one
 * more thing to fail inside a print window, and SVG scales to whatever the
 * page is scaled to without going soft.
 *
 * The palette is the validated default. Blue is the one series colour; orange
 * marks what is missing, and carries a visible label because it sits below 3:1
 * on white. Status colours never appear without their word beside them.
 */
export const VIZ = {
  series: '#257de0',
  missing: '#f47230',
  good: '#0aac23',
  warning: '#fbb315',
  critical: '#dc3c3d',
  grid: '#e7e7e7',
  axis: '#c2c2c2',
  text: '#191919',
  muted: '#666666',
  track: '#eef2f7',
} as const;

/** Score bands, named so the colour is never the only thing saying it. */
export const bandOf = (score: number) =>
  score >= 85
    ? { color: VIZ.good, word: 'Excellent' }
    : score >= 70
      ? { color: VIZ.series, word: 'Good' }
      : score >= 50
        ? { color: VIZ.warning, word: 'Needs work' }
        : { color: VIZ.critical, word: 'Poor' };

/* ------------------------------------------------------------- the score */

/** The headline. One number, so it is a figure rather than a chart. */
export function Gauge({ score, size = 112 }: { score: number; size?: number }) {
  const stroke = 10;
  const r = size / 2 - stroke;
  const c = 2 * Math.PI * r;
  const { color } = bandOf(score);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`ATS score ${score} out of 100`}>
      <circle cx={size / 2} cy={size / 2} r={r} stroke={VIZ.track} strokeWidth={stroke} fill="none" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke={color}
        strokeWidth={stroke}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - score / 100)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      {/* Proportional figures: tabular digits read loose at display sizes. */}
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fontSize={size * 0.3} fontWeight="700" fill={VIZ.text}>
        {score}
      </text>
      <text x="50%" y={size / 2 + size * 0.22} textAnchor="middle" fontSize={size * 0.1} fill={VIZ.muted}>
        of 100
      </text>
    </svg>
  );
}

/* -------------------------------------------------------- the categories */

/**
 * Where the score comes from. One measure across categories, so one hue — a
 * colour per bar would be colouring by rank. Every bar carries its number, and
 * the count beside it says what is wrong in words.
 */
export function CategoryBars({ categories, width = 348 }: { categories: CategoryScore[]; width?: number }) {
  const rowH = 26;
  const labelW = 132;
  const valueW = 34;
  const barW = width - labelW - valueW - 12;
  const height = categories.length * rowH;
  return (
    <svg width={width} height={height} role="img" aria-label="Score by category">
      {categories.map((c, i) => {
        const y = i * rowH;
        const filled = Math.max(2, (barW * c.percent) / 100);
        return (
          <g key={c.category}>
            <text x={0} y={y + 13} fontSize={10} fill={VIZ.text} dominantBaseline="middle">
              {c.category.length > 22 ? `${c.category.slice(0, 21)}…` : c.category}
            </text>
            {/* 4px rounded ends, anchored to the baseline at labelW. */}
            <rect x={labelW} y={y + 6} width={barW} height={9} rx={4.5} fill={VIZ.track} />
            <rect x={labelW} y={y + 6} width={filled} height={9} rx={4.5} fill={VIZ.series} />
            <text
              x={labelW + barW + 8}
              y={y + 13}
              fontSize={10}
              fontWeight="600"
              fill={VIZ.text}
              dominantBaseline="middle"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {c.percent}%
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/* ----------------------------------------------------------- the keywords */

/**
 * Matched against missing: part-to-whole of one list, so a single segmented
 * bar. Both segments are labelled, which is also the relief the orange needs
 * on a white page.
 */
export function KeywordSplit({ matched, missing, width = 348 }: { matched: number; missing: number; width?: number }) {
  const total = matched + missing;
  if (!total) return null;
  const h = 22;
  const gap = 2;
  const left = Math.max(0, (width * matched) / total - (matched && missing ? gap / 2 : 0));
  const right = Math.max(0, width - left - (matched && missing ? gap : 0));
  const fits = (w: number, text: string) => w > text.length * 6 + 14;
  return (
    <svg width={width} height={h + 18} role="img" aria-label={`${matched} of ${total} keywords found`}>
      {matched > 0 && <rect x={0} y={0} width={left} height={h} rx={4} fill={VIZ.series} />}
      {missing > 0 && <rect x={left + (matched ? gap : 0)} y={0} width={right} height={h} rx={4} fill={VIZ.missing} />}
      {/* A label only goes inside a segment that can hold it; otherwise below. */}
      {matched > 0 && fits(left, `${matched} found`) && (
        <text x={10} y={h / 2} fontSize={11} fontWeight="600" fill="#ffffff" dominantBaseline="central">
          {matched} found
        </text>
      )}
      {missing > 0 && fits(right, `${missing} missing`) && (
        <text x={left + gap + 10} y={h / 2} fontSize={11} fontWeight="600" fill="#ffffff" dominantBaseline="central">
          {missing} missing
        </text>
      )}
      <text x={0} y={h + 13} fontSize={10} fill={VIZ.muted}>
        {matched} of {total} keywords from the advert appear in this CV
      </text>
    </svg>
  );
}

/* ------------------------------------------------------------ the history */

/**
 * The climb. Change over time, so a line — with only the first and last points
 * labelled, because a number on every dot goes unread.
 */
export function ScoreHistory({ history, width = 348, height = 96 }: { history: AtsScoreEntry[]; width?: number; height?: number }) {
  if (history.length < 2) return null;
  const padL = 24;
  const padR = 28;
  const padT = 12;
  const padB = 18;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const xs = (i: number) => padL + (plotW * i) / (history.length - 1);
  const ys = (v: number) => padT + plotH * (1 - v / 100);
  const line = history.map((h, i) => `${i === 0 ? 'M' : 'L'}${xs(i).toFixed(1)},${ys(h.score).toFixed(1)}`).join(' ');
  const first = history[0];
  const last = history[history.length - 1];
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

  return (
    <svg width={width} height={height} role="img" aria-label={`Score from ${first.score} to ${last.score}`}>
      {/* Solid hairline grid, one shade off the surface. */}
      {[0, 50, 100].map((v) => (
        <g key={v}>
          <line x1={padL} x2={padL + plotW} y1={ys(v)} y2={ys(v)} stroke={VIZ.grid} strokeWidth={1} />
          <text x={padL - 6} y={ys(v)} fontSize={9} fill={VIZ.muted} textAnchor="end" dominantBaseline="central" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {v}
          </text>
        </g>
      ))}
      <path d={line} fill="none" stroke={VIZ.series} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {history.map((h, i) => (
        <circle key={h.at} cx={xs(i)} cy={ys(h.score)} r={i === 0 || i === history.length - 1 ? 4.5 : 3} fill={VIZ.series} stroke="#ffffff" strokeWidth={2} />
      ))}
      <text x={xs(0)} y={ys(first.score) - 9} fontSize={10} fontWeight="600" fill={VIZ.muted} textAnchor="start">
        {first.score}
      </text>
      <text x={xs(history.length - 1)} y={ys(last.score) - 9} fontSize={10} fontWeight="700" fill={VIZ.text} textAnchor="end">
        {last.score}
      </text>
      <text x={padL} y={height - 4} fontSize={9} fill={VIZ.muted}>
        {day(first.at)}
      </text>
      <text x={padL + plotW} y={height - 4} fontSize={9} fill={VIZ.muted} textAnchor="end">
        {day(last.at)}
      </text>
    </svg>
  );
}

/* --------------------------------------------------------- the comparison */

/** Several CVs ranked. One measure, one hue, every bar labelled. */
export function CvScores({ rows, width = 730 }: { rows: { label: string; score: number }[]; width?: number }) {
  const rowH = 28;
  const labelW = 300;
  const valueW = 32;
  const barW = width - labelW - valueW - 12;
  return (
    <svg width={width} height={rows.length * rowH} role="img" aria-label="Score by CV">
      {rows.map((r, i) => {
        const y = i * rowH;
        const filled = Math.max(2, (barW * r.score) / 100);
        return (
          <g key={r.label}>
            <text x={0} y={y + 14} fontSize={10.5} fill={VIZ.text} dominantBaseline="middle">
              {r.label.length > 46 ? `${r.label.slice(0, 45)}…` : r.label}
            </text>
            <rect x={labelW} y={y + 7} width={barW} height={11} rx={5.5} fill={VIZ.track} />
            <rect x={labelW} y={y + 7} width={filled} height={11} rx={5.5} fill={VIZ.series} />
            <text x={labelW + barW + 8} y={y + 14} fontSize={11} fontWeight="700" fill={VIZ.text} dominantBaseline="middle" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {r.score}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/* ------------------------------------------------------------ stat tiles */

/**
 * A count with its meaning. Status colour plus the word, never the colour on
 * its own: on a white page warning sits below 3:1 and a printed report may be
 * read in black and white.
 */
export function StatTile({ value, label, tone }: { value: string | number; label: string; tone?: 'good' | 'warning' | 'critical' }) {
  const color = tone === 'good' ? VIZ.good : tone === 'warning' ? VIZ.warning : tone === 'critical' ? VIZ.critical : VIZ.text;
  return (
    <div className="rounded-lg border border-slate-200 px-3 py-2">
      <div className="flex items-baseline gap-1.5">
        <span className="text-lg font-bold leading-none" style={{ color }}>
          {value}
        </span>
        <span className="text-[10px] font-medium text-ink-mute">{label}</span>
      </div>
    </div>
  );
}

/** A proportion stated as a bar and a sentence, for the content stats. */
export function MiniRatio({ value, of, label, width = 150 }: { value: number; of: number; label: string; width?: number }) {
  const pct = of ? Math.round((value / of) * 100) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between text-[10px]">
        <span className="text-ink-mute">{label}</span>
        <span className="font-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {value}/{of}
        </span>
      </div>
      <svg width={width} height={7} className="mt-1 block" role="img" aria-label={`${value} of ${of} — ${pct}%`}>
        <rect x={0} y={0} width={width} height={7} rx={3.5} fill={VIZ.track} />
        <rect x={0} y={0} width={Math.max(2, (width * pct) / 100)} height={7} rx={3.5} fill={VIZ.series} />
      </svg>
    </div>
  );
}
