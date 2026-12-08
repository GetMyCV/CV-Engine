/**
 * Reads a saved PDF back and says whether it is a real document or a picture
 * of one.
 *
 * "Download PDF" prints with the browser, and the destination chosen in the
 * print window decides what comes out. The browser's own "Save as PDF" writes
 * glyphs as text and every <a> as a link annotation. A system PDF printer —
 * "Microsoft Print to PDF" on Windows, and the same kind of driver elsewhere —
 * goes through the printer pipeline instead: it draws each letter as a filled
 * outline and throws every link away. The file looks identical on screen while
 * being unreadable to an applicant tracking system and dead to the touch.
 *
 * Nothing in a web page can choose the destination for the user, so the app
 * asks them to pick the right one and then lets them check the result here.
 */

/** Producers known to rasterise or outline text and drop link annotations. */
const DRIVER_PRODUCERS = [/microsoft.*print to pdf/i, /\bgdi\b/i, /pdfcreator/i, /cutepdf/i, /bullzip/i, /dopdf/i, /clawpdf/i, /win2pdf/i, /pdf24/i, /foxit reader printer/i];

export type PdfReport = {
  pages: number;
  /** Characters of real text, whitespace excluded. */
  characters: number;
  /** Every address behind a link annotation, in page order. */
  links: string[];
  producer: string;
  /** The file was printed through a system PDF driver. */
  printedByDriver: boolean;
  /** Text can be selected, searched and read by an ATS. */
  hasText: boolean;
  verdict: 'good' | 'no-links' | 'dead';
};

/** A short line saying what is wrong and what to do about it. */
export function reportAdvice(r: PdfReport): string {
  if (r.verdict === 'good') return `${r.characters.toLocaleString()} characters of real text and ${r.links.length} clickable link${r.links.length === 1 ? '' : 's'} across ${r.pages} page${r.pages === 1 ? '' : 's'}. This file is ready to send.`;
  const cause = r.printedByDriver
    ? `This file was made by ${r.producer || 'a system PDF printer'}, which prints to paper and then wraps it up as a PDF.`
    : 'The print destination that made this file does not write text or links.';
  if (r.verdict === 'dead') return `${cause} It has no selectable text at all — every letter is a drawing, so an applicant tracking system reads a blank CV, nothing can be searched or copied, and no link works. Export it again and set the destination to "Save as PDF".`;
  return `${cause} The text is fine, but the links did not survive${r.links.length ? ` — only ${r.links.length} of them are in the file` : ''}. Export it again and set the destination to "Save as PDF".`;
}

/**
 * Inspects a PDF in the browser (or in a test) with pdf.js. Nothing is
 * uploaded anywhere — the file is read in memory.
 */
export async function inspectPdf(data: ArrayBuffer, expectedLinks?: number): Promise<PdfReport> {
  const pdfjs = await import('pdfjs-dist');
  // Left alone when something has already pointed pdf.js at a worker (tests).
  if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;

  let characters = 0;
  const links: string[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    for (const item of content.items) if ('str' in item) characters += item.str.replace(/\s/g, '').length;
    for (const a of await page.getAnnotations()) {
      const url = (a as { subtype?: string; url?: string }).url;
      if ((a as { subtype?: string }).subtype === 'Link' && url && !links.includes(url)) links.push(url);
    }
  }

  const meta = await pdf.getMetadata().catch(() => null);
  const producer = String((meta?.info as { Producer?: string } | undefined)?.Producer ?? '').trim();
  const printedByDriver = DRIVER_PRODUCERS.some((re) => re.test(producer));
  // A page of a CV holds well over 300 characters; below that there is no
  // usable text layer whatever the page count says.
  const hasText = characters / Math.max(1, pdf.numPages) > 300;

  return {
    pages: pdf.numPages,
    characters,
    links,
    producer,
    printedByDriver,
    hasText,
    // A document with no addresses on it is expected to have no links, so the
    // count only counts as a failure against what the document actually holds.
    verdict: !hasText ? 'dead' : links.length < (expectedLinks ?? 1) ? 'no-links' : 'good',
  };
}
