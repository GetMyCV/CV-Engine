/**
 * Paginates a rendered CV/letter sheet for print.
 *
 * Browsers print full-bleed sheets with @page margin 0 (so coloured sidebars
 * and header bands reach the paper edge), which means continuation pages would
 * start flush against the top edge. This pushes any block that would cross a
 * page boundary onto the next page with a top margin, keeps headings with the
 * content that follows them, and extends the sheet to a whole number of pages
 * so backgrounds fill the last page. The on-screen preview runs the same code,
 * so what you see is exactly what prints.
 *
 * Pushing one leaf at a time keeps every paragraph and every bullet whole, but
 * it still lets a page edge fall *inside* a job: the title and first bullet at
 * the foot of one page and the rest at the top of the next, which reads as two
 * half-jobs. So leaves are grouped into units — an entry, or a whole section —
 * and a unit that would be cut moves as one, as long as it could ever fit on a
 * page by itself. A unit taller than the page has to break somewhere and falls
 * back to its leaves, rather than being stranded on a blank page of its own.
 *
 * What counts as a unit is the CV's own setting, read off the sheet element so
 * the editor preview, the thumbnails and the print window all honour it
 * without it having to be passed down separately.
 */

/** Page-break settings, as `CvBreaks` in lib/types.ts serializes them. */
export type BreakRules = {
  keepEntries: boolean;
  keepSections: boolean;
  /** The fewest list items a break may strand on either side of it. */
  minLines: number;
  /** Section keys kept whole even when keepSections is off. */
  keepTogether: string[];
  /** Section keys that always start at the top of a fresh page. */
  newPage: string[];
};

export const DEFAULT_RULES: BreakRules = { keepEntries: true, keepSections: false, minLines: 2, keepTogether: [], newPage: [] };

/** Reads the rules the renderer wrote onto the sheet. A letter has none, and gets the defaults. */
export function rulesFrom(sheet: Pick<HTMLElement, 'dataset'>): BreakRules {
  const raw = sheet.dataset.breaks;
  if (!raw) return DEFAULT_RULES;
  try {
    const parsed = JSON.parse(raw) as Partial<BreakRules>;
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    return {
      keepEntries: parsed.keepEntries ?? DEFAULT_RULES.keepEntries,
      keepSections: parsed.keepSections ?? DEFAULT_RULES.keepSections,
      // A number out of range is clamped into it; anything that is not a
      // number at all falls back, rather than quietly turning the rule off.
      minLines: Number.isFinite(Number(parsed.minLines))
        ? Math.max(1, Math.min(4, Math.round(Number(parsed.minLines))))
        : DEFAULT_RULES.minLines,
      keepTogether: strings(parsed.keepTogether),
      newPage: strings(parsed.newPage),
    };
  } catch {
    return DEFAULT_RULES;
  }
}

const LEAVES = [
  '.cv-header',
  '.cv-h',
  '.cv-entry-head',
  '.cv-entry-meta',
  '.cv-entry-gdate',
  '.cv-para',
  '.cv-bullets > li',
  '.cv-simple > li',
  '.cv-skill-group-name',
  '.cv-skill-group > .cv-para',
  '.cv-tags',
  '.cv-columns',
  '.cv-ratings > li',
  '.cv-ref',
  '.cv-cefr',
  '.cv-tiny',
  '.cv-contact-v',
  '.cv-personal-list',
  '.cv-photo-side',
  '.letter-date',
  '.letter-recipient',
  '.letter-subject',
  '.letter-h',
  '.letter-p',
  '.letter-ul > li',
  '.letter-signature',
].join(',');

const KEEP_WITH_NEXT = new Set(['cv-h', 'cv-entry-head', 'cv-skill-group-name', 'letter-h']);

/**
 * Where a break lands inside a list, given which item would be moved.
 *
 * Pure so the rule can be read and tested on its own: `index` is the item that
 * crosses the page edge, `count` how many the list has, `minLines` the fewest
 * that may be left on either side.
 */
export function listBreak(index: number, count: number, minLines: number): { move: 'whole-list' } | { move: 'from'; index: number } {
  if (minLines <= 1 || index <= 0) return { move: 'from', index };
  // Too few would stay above the break, so nothing useful is left behind.
  if (index < minLines) return { move: 'whole-list' };
  // Too few would travel, so a lone item would sit at the top of the next page.
  if (count - index < minLines) return { move: 'from', index: Math.max(0, count - minLines) };
  return { move: 'from', index };
}

export function paginate(sheet: HTMLElement, pageHeight: number, opts: { top?: number; bottom?: number; rules?: BreakRules } = {}) {
  const TOP = opts.top ?? 44;
  const BOTTOM = opts.bottom ?? 40;
  const rules = opts.rules ?? rulesFrom(sheet);
  /** The tallest a block can be and still be worth keeping whole. */
  const usable = pageHeight - TOP - BOTTOM;
  // Reset previous pushes.
  sheet.querySelectorAll<HTMLElement>('[data-pushed]').forEach((el) => {
    el.style.borderTop = '';
    el.style.backgroundClip = '';
    el.style.marginTop = '';
    el.style.breakBefore = '';
    delete el.dataset.pushed;
  });
  sheet.style.minHeight = '';
  // Bottom padding is replaced by the BOTTOM safe zone below (see cv.css).
  sheet.dataset.paginated = '1';
  const rect0 = sheet.getBoundingClientRect();
  const scale = rect0.height / (sheet.offsetHeight || 1) || 1;
  const sheetY = () => sheet.getBoundingClientRect().top;
  /** Where an element sits down the sheet, in unscaled page pixels. */
  const box = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const t = sheetY();
    return { top: (r.top - t) / scale, bottom: (r.bottom - t) / scale };
  };
  /** True when a block sits at the top of its page already and has nowhere better to go. */
  const atPageTop = (top: number, page: number) => top <= page * pageHeight + TOP + 4;
  /**
   * Moves a block to the top of the next page, the same way on screen and on
   * paper: margin + a transparent top border place it TOP px below the page
   * line, and in print cv.css zeroes the margin while break-before starts the
   * page and the border becomes its top space.
   */
  const push = (target: HTMLElement, top: number, page: number) => {
    const amount = (page + 1) * pageHeight + TOP - top;
    const margin = parseFloat(getComputedStyle(target).marginTop) || 0;
    target.dataset.pushed = '1';
    target.style.marginTop = `${margin + amount - TOP}px`;
    target.style.borderTop = `${TOP}px solid transparent`;
    target.style.backgroundClip = 'padding-box';
    target.style.breakBefore = 'page';
    // A top margin collapses with the bottom margin of the block above rather
    // than adding to it, so the sum above can land the block short of the page
    // line — by a few pixels for a tight entry, by a whole heading's gap for a
    // section. Measure where it actually went and close the difference.
    const want = (page + 1) * pageHeight;
    const landed = box(target).top;
    if (Math.abs(landed - want) > 0.5) {
      target.style.marginTop = `${(parseFloat(target.style.marginTop) || 0) + (want - landed)}px`;
    }
  };

  const leaves = Array.from(sheet.querySelectorAll<HTMLElement>(LEAVES)).filter((el) => !el.parentElement?.closest('.cv-header') || el.matches('.cv-header'));

  /** True when this section must be kept whole: by the global switch, or by name. */
  const sectionKept = (section: HTMLElement) => rules.keepSections || rules.keepTogether.includes(section.dataset.section ?? '');

  /**
   * The block this leaf belongs to that must not be cut: the outermost one
   * that could fit on a page at all. A block taller than the page is no use as
   * a unit — it would be pushed only to be cut again — so it is passed over
   * and its own leaves decide.
   */
  const unitFor = (leaf: HTMLElement): HTMLElement => {
    const section = leaf.closest<HTMLElement>('.cv-section');
    if (section && sectionKept(section) && section.offsetHeight <= usable) return section;
    if (rules.keepEntries) {
      const entry = leaf.closest<HTMLElement>('.cv-entry');
      if (entry && entry.offsetHeight <= usable) return entry;
    }
    return leaf;
  };

  const settled = new Set<HTMLElement>();

  for (let i = 0; i < leaves.length; i++) {
    const el = leaves[i]!;
    if (el.offsetParent === null) continue;

    // A section asked to start a page is handled where it comes in the sheet,
    // not up front: pushes above it move it, so it has to be placed once
    // everything before it has settled.
    const owning = el.closest<HTMLElement>('.cv-section');
    if (owning && !owning.dataset.pushed && !settled.has(owning) && rules.newPage.includes(owning.dataset.section ?? '')) {
      const { top } = box(owning);
      const page = Math.floor(top / pageHeight);
      if (!atPageTop(top, page)) {
        push(owning, top, page);
        settled.add(owning);
        continue;
      }
    }

    const unit = unitFor(el);
    if (settled.has(unit)) continue;
    if (unit.dataset.pushed) {
      settled.add(unit);
      continue;
    }

    const measured = box(unit);
    const top = measured.top;
    let bottom = measured.bottom;
    // Keep headings and entry titles with the first line of what follows them.
    if (unit === el && [...el.classList].some((c) => KEEP_WITH_NEXT.has(c))) {
      const next = leaves.slice(i + 1).find((n) => n.offsetParent !== null && !n.matches('.cv-entry-meta, .cv-entry-gdate') && el.parentElement?.closest('.cv-main, .cv-side, .cv-body, .letter-body') === n.parentElement?.closest('.cv-main, .cv-side, .cv-body, .letter-body'));
      bottom = next ? Math.max(bottom, box(next).top + 22) : bottom + 34;
    }

    const page = Math.floor(top / pageHeight);
    if (bottom <= (page + 1) * pageHeight - BOTTOM) continue;
    if (atPageTop(top, page)) continue;

    let target: HTMLElement = unit;
    // Don't strand a lone bullet on either side of the edge.
    if (unit === el && el.matches('li')) {
      const list = el.parentElement;
      const items = list ? Array.from(list.children).filter((c): c is HTMLElement => c instanceof HTMLElement && c.offsetParent !== null) : [];
      const at = items.indexOf(el);
      if (list && at >= 0) {
        const plan = listBreak(at, items.length, rules.minLines);
        if (plan.move === 'whole-list') {
          const whole = rules.keepEntries ? (list.closest<HTMLElement>('.cv-entry') ?? list) : list;
          if (whole.offsetHeight <= usable) target = whole;
        } else {
          const earlier = items[plan.index];
          if (earlier && !earlier.dataset.pushed) target = earlier;
        }
      }
    }
    // A heading may draw its own top rule, so its section takes the push instead.
    if (target === el && el.matches('.cv-h') && el.parentElement) target = el.parentElement;

    const where = target === unit ? top : box(target).top;
    const onPage = Math.floor(where / pageHeight);
    if (atPageTop(where, onPage)) continue;
    push(target, where, onPage);
    settled.add(unit);
  }

  // Count pages from the last line of text, not the sheet's bottom padding.
  const top0 = sheetY();
  const lastBottom = leaves.reduce((m, el) => (el.offsetParent === null ? m : Math.max(m, (el.getBoundingClientRect().bottom - top0) / scale)), 0);
  const pages = Math.max(1, Math.ceil((lastBottom + 8) / pageHeight));
  // A hair under whole pages: CSS px → mm rounding must never spill onto a blank extra page.
  sheet.style.minHeight = `${pages * pageHeight - 3}px`;
  return pages;
}
