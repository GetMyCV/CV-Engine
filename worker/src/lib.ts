/**
 * The decisions this API makes before it spends anything, kept apart from the
 * request handling so they can be read and tested on their own.
 *
 * They do not live in src/index.ts because the Workers runtime only accepts
 * the handler as an export of the entry module: a stray `export const` there
 * stops the Worker booting at all.
 */
export type Env = {
  /**
   * Cloudflare's own models, bound with `[ai]` in wrangler.toml. No API key
   * exists for this and none is needed: the account is the credential. The
   * Workers Free plan includes 10,000 Neurons a day, which is far more than
   * an admin rewriting CVs will use.
   */
  AI?: { run: (model: string, input: unknown) => Promise<unknown> };
  /** Which of Cloudflare's models to use. A var, not a secret. */
  WORKERS_AI_MODEL?: string;
  /** Optional secret. When present, Claude is used instead: better writing, billed by Anthropic. */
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

/* -------------------------------------------------------------- provider */

export type Provider = 'anthropic' | 'workers-ai' | 'none';

/** Cloudflare's default. Named on the free plan in the Workers AI docs. */
export const DEFAULT_WORKERS_AI_MODEL = '@cf/google/gemma-4-26b-a4b-it';

/**
 * Which model answers.
 *
 * Claude wins when a key is there, because it writes better and someone has
 * chosen to pay for it. Otherwise Cloudflare's own models, which need no key
 * and no second account — the reason this works at all for someone who has
 * not got an Anthropic key.
 */
export function chooseProvider(env: Env): Provider {
  if (env.ANTHROPIC_API_KEY) return 'anthropic';
  if (env.AI) return 'workers-ai';
  return 'none';
}

export const workersAiModel = (env: Env) => env.WORKERS_AI_MODEL?.trim() || DEFAULT_WORKERS_AI_MODEL;

/** What the app shows next to the buttons, so it never credits the wrong model. */
export const providerLabel = (p: Provider) => (p === 'anthropic' ? 'Claude' : p === 'workers-ai' ? 'Workers AI' : 'AI');

/**
 * The text out of whatever shape came back.
 *
 * Cloudflare returns `{ response }`, Anthropic a list of content blocks, and
 * a model behind either can return something unexpected. An empty string says
 * "nothing usable" rather than letting `undefined` reach the CV.
 */
export function extractText(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  const r = raw as { response?: unknown; result?: { response?: unknown }; content?: { type?: string; text?: string }[] } | null;
  if (!r) return '';
  if (typeof r.response === 'string') return r.response.trim();
  if (typeof r.result?.response === 'string') return r.result.response.trim();
  if (Array.isArray(r.content)) {
    return r.content
      .flatMap((b) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : []))
      .join('')
      .trim();
  }
  return '';
}

/** Asks Cloudflare's own model. No key, no second account, no egress. */
export async function callWorkersAi(env: Env, system: string, prompt: string, maxTokens: number): Promise<string> {
  const out = await env.AI!.run(workersAiModel(env), {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    max_tokens: maxTokens,
    // These models can emit their working-out, which is not wanted in a CV.
    chat_template_kwargs: { enable_thinking: false },
  });
  return extractText(out);
}
