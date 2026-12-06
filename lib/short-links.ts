import { cloudEnabled } from './store';
import { supabase } from './store/supabase';

/**
 * Short links: getmycv.github.io/CV-Engine/<code>
 *
 * A questionnaire link carries its whole payload in the query string, which
 * runs to about 800 characters — too long to send on WhatsApp. A short link
 * keeps that path in the database against a short code.
 *
 * The code is the credential: whoever holds it is sent straight to the
 * questionnaire. So codes are 12 characters from a 58-character alphabet
 * (~70 bits) out of the browser's CSPRNG, not the 6 or 7 a public URL
 * shortener uses.
 *
 * GitHub Pages serves 404.html for any path it does not have a file for, and
 * that page resolves the code and redirects (see app/not-found.tsx).
 */

/** No 0/O/1/l/I: a client may have to read the link off a screen and type it. */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const CODE_LENGTH = 12;
export const CODE_PATTERN = /^[A-Za-z0-9]{6,32}$/;

export function makeCode(length = CODE_LENGTH): string {
  const out: string[] = [];
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const bytes = new Uint8Array(length * 2);
    crypto.getRandomValues(bytes);
    // Values at the top of the byte range are discarded, so every letter of
    // the alphabet is equally likely rather than the first few being favoured.
    const limit = Math.floor(256 / ALPHABET.length) * ALPHABET.length;
    let i = 0;
    while (out.length < length) {
      if (i >= bytes.length) {
        crypto.getRandomValues(bytes);
        i = 0;
      }
      const b = bytes[i++]!;
      if (b < limit) out.push(ALPHABET[b % ALPHABET.length]!);
    }
  } else {
    for (let i = 0; i < length; i++) out.push(ALPHABET[Math.floor(Math.random() * ALPHABET.length)]!);
  }
  return out.join('');
}

/**
 * True when a target is a path inside this app. A browser reads "//host" — and
 * in places "/\host" — as a URL on another site, so "starts with a slash" is
 * not enough on its own. The same rule is a CHECK constraint on the table.
 */
export const isInternalPath = (target: string) => /^\/[^/\\]/.test(target);

const base = () => process.env.NEXT_PUBLIC_BASE_PATH ?? '';

/** The address to send to a client, e.g. https://getmycv.github.io/CV-Engine/K7fmQ2xRn9Ts */
export const shortUrl = (code: string) => `${typeof window !== 'undefined' ? window.location.origin : ''}${base()}/${code}`;

export type ShortLinkKind = 'questionnaire' | 'templates' | 'link';

/**
 * Points a code at a path, creating it the first time. Pass the code you
 * already have to keep the same short URL working when the target changes —
 * a questionnaire's link changes whenever its greeting or the client's name
 * does, and the client must not have to be sent a new address.
 */
export async function saveShortLink(target: string, opts: { code?: string | null; kind?: ShortLinkKind; label?: string } = {}): Promise<string> {
  if (!cloudEnabled) throw new Error('Short links need the database. Send the full link instead.');
  if (!isInternalPath(target)) throw new Error('A short link may only point inside this app.');
  const code = opts.code && CODE_PATTERN.test(opts.code) ? opts.code : makeCode();
  const { error } = await supabase()
    .from('short_links')
    .upsert({ code, target, kind: opts.kind ?? 'link', label: (opts.label ?? '').slice(0, 200) }, { onConflict: 'code' });
  if (error) throw new Error(shortLinkMessage(error.message));
  return code;
}

/**
 * Follows a code. Returns the path to go to, or null when there is genuinely
 * no such link. A server that cannot be reached THROWS instead, so the page
 * can say "try again" rather than telling a client their link is dead when it
 * is not.
 */
export async function resolveShortLink(code: string): Promise<string | null> {
  if (!cloudEnabled || !CODE_PATTERN.test(code)) return null;
  const { data, error } = await supabase().rpc('short_link_resolve', { p_code: code });
  if (error) throw new Error(shortLinkMessage(error.message));
  if (typeof data !== 'string') return null;
  // The constraint already guarantees this, but a redirect is worth checking
  // twice: a bad row must never bounce someone off to another site.
  return isInternalPath(data) ? data : null;
}

function shortLinkMessage(m: string) {
  if (/could not find the table|schema cache|pgrst205/i.test(m)) return 'Short links are not set up yet — run supabase/setup.sql once, then try again.';
  if (/duplicate key/i.test(m)) return 'That short code is already taken. Try again to get a new one.';
  if (/row-level security/i.test(m)) return 'Only the administrator can create short links.';
  return m;
}
