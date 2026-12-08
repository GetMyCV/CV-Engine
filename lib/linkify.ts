/**
 * Finds the links inside a piece of text a client typed.
 *
 * Only a handful of CV fields are proper URL fields (the contact header, a
 * project's link, a certificate's verification link). Everywhere else — the
 * summary, an achievement bullet, a project description, a cover letter
 * paragraph — people simply type the address in the middle of a sentence.
 * Those addresses stayed plain text, so they were dead on screen, dead in the
 * exported PDF and dead in Word. This splits such text into plain stretches
 * and link stretches so every renderer can turn the link stretches into real
 * anchors (which is what makes a printed PDF carry a clickable annotation).
 */

/** Part of a line of text: plain when `href` is absent, a link when it is set. */
export type TextPart = { text: string; href?: string };

/**
 * Endings allowed on a bare domain that carries no path, e.g. "github.com".
 * Deliberately a list and not `[a-z]{2,}`: without one, an ordinary sentence
 * that is missing a space after a full stop ("…cut costs.Net profit rose")
 * would turn into a link.
 */
const TLDS = [
  'com', 'org', 'net', 'edu', 'gov', 'int', 'mil', 'info', 'biz', 'io', 'ai', 'app', 'dev', 'me', 'co', 'tv', 'cc',
  'xyz', 'site', 'online', 'page', 'tech', 'cloud', 'design', 'studio', 'blog', 'portfolio', 'jobs', 'work',
  'lk', 'uk', 'us', 'ca', 'au', 'nz', 'in', 'sg', 'ae', 'qa', 'sa', 'de', 'fr', 'nl', 'se', 'no', 'dk', 'fi',
  'es', 'pt', 'it', 'ch', 'at', 'be', 'ie', 'pl', 'cz', 'jp', 'cn', 'kr', 'my', 'id', 'ph', 'th', 'vn', 'za', 'ke', 'ng',
];

/**
 * One pass over the text, tried in this order at every position:
 * an email address, a full URL, a `www.` host, then a bare host.
 * Email comes first so that the host inside it is never taken on its own.
 */
const PATTERN = new RegExp(
  [
    // mailto
    '(?<email>[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\\.[A-Za-z]{2,})',
    // http(s)://…
    '(?<url>https?://[^\\s<>"\'`]+)',
    // www.…
    '(?<www>www\\.[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*(?:/[^\\s<>"\'`]*)?)',
    // host with a path (github.com/someone), or a bare host on a known ending
    `(?<host>(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\\.)+(?:${TLDS.join('|')})(?:/[^\\s<>"'\`]*)?)`,
  ].join('|'),
  'gi',
);

/** Characters that commonly sit just after a link rather than inside it. */
const TRAILING = /[.,;:!?'"“”’]+$/;

/** Trims sentence punctuation and a closing bracket with no opener in the link. */
function trimTail(match: string) {
  let text = match.replace(TRAILING, '');
  while (text) {
    const last = text[text.length - 1]!;
    const open = last === ')' ? '(' : last === ']' ? '[' : last === '}' ? '{' : '';
    if (!open) break;
    const body = text.slice(0, -1);
    if (count(body, open) > count(body, last)) break;
    text = body.replace(TRAILING, '');
  }
  return text;
}

const count = (text: string, ch: string) => text.split(ch).length - 1;

/** `true` when the host's last label is lower case, as a typed address is. */
function isLowerEnding(match: string) {
  const host = match.split('/')[0]!;
  const tld = host.slice(host.lastIndexOf('.') + 1);
  return tld === tld.toLowerCase();
}

/** `true` when the character before a match lets a link start there. */
const startsToken = (before: string) => !before || !/[A-Za-z0-9@._%+\-/]/.test(before);

/**
 * Splits `text` into plain and link parts. Plain text always round-trips:
 * joining every part's `text` gives the input back unchanged.
 */
export function linkifyParts(text: string): TextPart[] {
  if (!text) return [];
  const parts: TextPart[] = [];
  let at = 0;
  PATTERN.lastIndex = 0;
  for (let m = PATTERN.exec(text); m; m = PATTERN.exec(text)) {
    const groups = m.groups ?? {};
    const raw = trimTail(m[0]!);
    // A bare host must start a token, and its ending must be written in lower
    // case the way a real address is: that is what keeps a sentence missing a
    // space after the full stop ("…cut costs.Net profit rose") out of the links.
    const lowerEnding = !groups.host || isLowerEnding(raw);
    if (!raw || !lowerEnding || !startsToken(text[m.index - 1] ?? '')) {
      PATTERN.lastIndex = m.index + Math.max(1, m[0]!.length);
      continue;
    }
    const href = groups.email ? `mailto:${raw}` : /^https?:/i.test(raw) ? raw : `https://${raw}`;
    if (m.index > at) parts.push({ text: text.slice(at, m.index) });
    parts.push({ text: raw, href });
    at = m.index + raw.length;
    PATTERN.lastIndex = at;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/** `true` when the text holds at least one link. */
export const hasLink = (text: string) => linkifyParts(text).some((p) => p.href);
