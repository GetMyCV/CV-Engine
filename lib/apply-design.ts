/**
 * Putting one template on every document in a project that wears one.
 *
 * A client picks a template once, but a project grows several documents — a
 * CV, a copy tailored to another advert, a cover letter — and each keeps its
 * own design. Changing them one by one in the editor is where a pack ends up
 * half in the design the client chose and half in whatever the last edit left.
 *
 * Nothing here writes until it is asked to, and nothing is lost when it does:
 * every document keeps a version of itself from just before the change, so a
 * template applied by mistake is one Restore away in the editor's history.
 */
import { DESIGNS, designById } from './designs';
import { withVersion } from './projects';
import type { CvData, DocKind, DocumentRecord, Region } from './types';
import type { Repo } from './store';
import { nowIso } from './utils';

/** Document kinds that carry a CV design of their own. LinkedIn does not. */
export const STYLED_KINDS: DocKind[] = ['cv', 'cover', 'motivation', 'sop'];

export const isStyled = (doc: DocumentRecord) => STYLED_KINDS.includes(doc.kind);

/** Letters hold a smaller design than CVs, but the three fields that matter here are the same. */
type StyleFields = { designId?: string; accent?: string; font?: string };
const styleOf = (doc: DocumentRecord): StyleFields => ((doc.data as { design?: StyleFields } | null)?.design ?? {});

export const designIdOf = (doc: DocumentRecord) => styleOf(doc).designId ?? '';

/** Whether this document's colour or font has been set by hand, away from its template's own. */
export const hasOverride = (doc: DocumentRecord) => {
  const s = styleOf(doc);
  return Boolean(s.accent || s.font);
};

export const designExists = (id: string) => DESIGNS.some((d) => d.id === id);

export type ApplyOptions = {
  /**
   * Clear a hand-picked colour or font so the template's own shows through.
   * Without this a CV whose accent was set by hand keeps that colour, and the
   * template looks like it did not apply.
   */
  resetOverrides: boolean;
};

/** What applying a template would do to one document — worked out before anything is written. */
export type Change = {
  doc: DocumentRecord;
  /** The design it has now; '' when it has none, which older documents can be. */
  from: string;
  to: string;
  /** The template itself would change. */
  design: boolean;
  /** A hand-picked colour or font would be cleared. */
  overrides: boolean;
  /** Worth a second look before applying, but never a reason to refuse. */
  warning: string | null;
};

export const changes = (c: Change) => c.design || c.overrides;

/**
 * Reasons to look twice. A template is a presentation choice, so none of these
 * blocks the change — they only say what the admin would otherwise find out
 * after sending the CV.
 */
function warningFor(from: string, to: string, region: Region): string | null {
  const wasEuropass = from.startsWith('europass');
  const isEuropass = to.startsWith('europass');
  if (wasEuropass && !isEuropass) return 'Leaves the Europass format, which some EU employers ask for by name.';
  if (!wasEuropass && isEuropass) return 'Europass restructures the page — worth reading through afterwards.';
  if (region === 'canada' && !designById(to).family.categories.includes('canadian')) {
    return 'Not one of the Canadian-standard designs this project is set to.';
  }
  if (from && designExists(from) && designById(from).ats === 'optimized' && designById(to).ats === 'friendly') {
    return 'A little less ATS-safe than the design it has now: columns rather than one.';
  }
  return null;
}

export function changeFor(doc: DocumentRecord, to: string, opts: ApplyOptions, region: Region = 'international'): Change {
  const from = designIdOf(doc);
  const design = from !== to;
  return {
    doc,
    from,
    to,
    design,
    overrides: opts.resetOverrides && hasOverride(doc),
    warning: design ? warningFor(from, to, region) : null,
  };
}

/** The document as it would be saved: the new template, and a version of the old one kept. */
export function applied(doc: DocumentRecord, to: string, opts: ApplyOptions): DocumentRecord {
  const design = styleOf(doc);
  const next: StyleFields = { ...design, designId: to };
  if (opts.resetOverrides) {
    next.accent = '';
    next.font = '';
  }
  // The version is taken from the document as it stands, before the new design
  // goes on, so Restore in the editor brings back exactly what was there.
  const kept = withVersion(doc, `Before “${designById(to).name}”`);
  return { ...kept, data: { ...(doc.data as object), design: next } as DocumentRecord['data'], updatedAt: nowIso() };
}

/** Writes the ones that would actually change, and says how many were written. */
export async function applyDesign(repo: Repo, list: Change[], opts: ApplyOptions): Promise<number> {
  const real = list.filter(changes);
  for (const c of real) await repo.saveDocument(applied(c.doc, c.to, opts));
  return real.length;
}

/**
 * The template to offer first: the one the client chose, if it is a real
 * design, else whatever most of the project's CVs already wear, else the
 * design of any document that has one.
 */
export function suggestedDesign(docs: DocumentRecord[], chosen?: string | null): string {
  if (chosen && designExists(chosen)) return chosen;
  const count = new Map<string, number>();
  for (const d of docs.filter((d) => d.kind === 'cv')) {
    const id = designIdOf(d);
    if (designExists(id)) count.set(id, (count.get(id) ?? 0) + 1);
  }
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top) return top[0];
  const any = docs.map(designIdOf).find(designExists);
  return any ?? '';
}

/** A CV from this project to draw the preview thumbnails with, so they show the real client. */
export const previewCv = (docs: DocumentRecord[]): CvData | null =>
  (docs.find((d) => d.kind === 'cv') as DocumentRecord<CvData> | undefined)?.data ?? null;
