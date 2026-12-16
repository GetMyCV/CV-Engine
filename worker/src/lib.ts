/**
 * The decisions this API makes before it spends anything, kept apart from the
 * request handling so they can be read and tested on their own.
 *
 * They do not live in src/index.ts because the Workers runtime only accepts
 * the handler as an export of the entry module: a stray `export const` there
 * stops the Worker booting at all.
 */
export type Env = {
  /** Secret. The only copy outside Anthropic's dashboard. */
  ANTHROPIC_API_KEY?: string;
  /** Secrets. Used to ask Supabase who a caller is. */
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  ALLOWED_ORIGINS: string;
  ADMIN_EMAILS: string;
  /** Optional. Where the Anthropic API lives — overridden only in tests. */
  ANTHROPIC_BASE?: string;
};

/** The origin to echo back, or null when this caller is not a site we know. */
export function allowedOrigin(origin: string | null, env: Env): string | null {
  if (!origin) return null;
  const list = env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
  return list.includes(origin) ? origin : null;
}

export function isAdminEmail(email: string | undefined, env: Env): boolean {
  if (!email) return false;
  const list = env.ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return list.includes(email.trim().toLowerCase());
}

export const bearer = (header: string | null): string | null => {
  const m = /^Bearer\s+(.+)$/i.exec(header ?? '');
  return m ? m[1]!.trim() : null;
};

/**
 * Per administrator, not per IP: an IP is shared and spoofable, and the point
 * is to stop one account running up a bill, not to stop a crowd.
 *
 * Held in the instance's memory, so it is a floor rather than a guarantee —
 * Cloudflare may run several instances. It costs nothing and catches a runaway
 * loop, which is what actually happens.
 */
export const WINDOW_MS = 600_000;
export const MAX_IN_WINDOW = 120;

export function overLimit(key: string, now = Date.now(), store: Map<string, number[]> = seen): boolean {
  const recent = (store.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  store.set(key, recent);
  return recent.length > MAX_IN_WINDOW;
}
const seen = new Map<string, number[]>();

/** Keeps only the strings: the prompt builder takes nothing else. */
export function cleanInput(raw: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (typeof v === 'string') out[k] = v;
  return out;
}
