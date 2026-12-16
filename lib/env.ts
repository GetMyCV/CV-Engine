/**
 * Where the server routes (/api/ai, /api/grammar) live.
 *
 * - Normal Node deployment (`next start`, Vercel…): same origin.
 * - Static export (GitHub Pages): there is no server, so these features are off
 *   unless NEXT_PUBLIC_API_BASE points at a separate deployment of this app
 *   (e.g. https://cv-engine.vercel.app) that does run the routes.
 */
const STATIC = process.env.NEXT_PUBLIC_STATIC_EXPORT === '1';

/**
 * Where the deployed Worker lives, committed rather than configured.
 *
 * NEXT_PUBLIC_API_BASE still wins when it is set, but setting it means a
 * repository variable, which is a trip into GitHub's settings for a value
 * that is public anyway. Putting the Worker's URL here is a one-line change
 * that goes through review like anything else.
 *
 * Empty means there is no API, and every AI feature stays off.
 */
const DEFAULT_API_BASE = 'https://cv-engine-api.inbox-ashen.workers.dev';

/**
 * The one place the API's origin is decided.
 *
 * The Content Security Policy in app/layout.tsx must allow exactly this, so
 * it reads this value rather than the environment variable: a URL the app
 * fetches but the CSP does not list is a connection the browser refuses, and
 * the feature simply does not appear.
 */
export const API_ORIGIN = (process.env.NEXT_PUBLIC_API_BASE || DEFAULT_API_BASE).replace(/\/$/, '');

const API_BASE = API_ORIGIN;

export function apiUrl(path: string): string | null {
  if (API_BASE) return `${API_BASE}${path}`;
  return STATIC ? null : path;
}
