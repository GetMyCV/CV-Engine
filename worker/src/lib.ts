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
  const r = raw as Record<string, unknown> | null;
  if (!r) return '';

  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : '');

  // Cloudflare's documented shape, and the same thing one level down.
  const direct = str(r.response) || str((r.result as Record<string, unknown> | undefined)?.response) || str(r.output_text);
  if (direct) return direct;

  // Anthropic's content blocks. A "thinking" block is working-out, not an answer.
  if (Array.isArray(r.content)) {
    const joined = (r.content as { type?: string; text?: string }[])
      .flatMap((b) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : []))
      .join('')
      .trim();
    if (joined) return joined;
  }

  // OpenAI-compatible, which some Workers AI models answer with.
  if (Array.isArray(r.choices)) {
    const first = (r.choices as { message?: { content?: unknown }; text?: unknown }[])[0];
    const fromChoice = str(first?.message?.content) || str(first?.text);
    if (fromChoice) return fromChoice;
  }

  return '';
}

/**
 * What came back, in a few words, for an error message.
 *
 * When a model answers with nothing usable, the next question is always "what
 * did it actually send?". Guessing costs a round trip with a person waiting,
 * so the answer travels with the error — keys only, and a short preview, so
 * nothing long or sensitive is copied into a log.
 */
export function describeShape(raw: unknown): string {
  if (raw === null || raw === undefined) return 'nothing at all';
  if (typeof raw === 'string') return `a ${raw.length}-character string`;
  if (typeof raw !== 'object') return typeof raw;
  const keys = Object.keys(raw as object);
  if (!keys.length) return 'an empty object';
  const preview = JSON.stringify(raw).slice(0, 160);
  return `keys [${keys.join(', ')}] — ${preview}`;
}

/**
 * Asks Cloudflare's own model, trying the shapes these models accept.
 *
 * The catalogue documents `prompt` as the primary input while the examples
 * use `messages`, and not every model honours `chat_template_kwargs`. A model
 * that dislikes the shape it was sent answers with an empty string rather
 * than an error, which is indistinguishable from having nothing to say. So
 * the ways of asking are tried in order and the first real answer wins.
 *
 * Each attempt is one inference against the free allowance, so the list is
 * short and the common case succeeds on the first.
 */
export async function callWorkersAi(env: Env, system: string, prompt: string, maxTokens: number): Promise<{ text: string } | { empty: string[] }> {
  const model = workersAiModel(env);
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: prompt },
  ];
  const attempts: { why: string; input: Record<string, unknown> }[] = [
    { why: 'messages', input: { messages, max_tokens: maxTokens, chat_template_kwargs: { enable_thinking: false } } },
    { why: 'messages without chat_template_kwargs', input: { messages, max_tokens: maxTokens } },
    { why: 'a single prompt', input: { prompt: `${system}\n\n${prompt}`, max_tokens: maxTokens } },
  ];

  const sawNothing: string[] = [];
  for (const attempt of attempts) {
    const out = await env.AI!.run(model, attempt.input);
    const text = extractText(out);
    if (text) return { text };
    sawNothing.push(`${attempt.why}: ${describeShape(out)}`);
  }
  return { empty: sawNothing };
}

/**
 * Keeps the prompt inside what a small model can hold.
 *
 * A 40 kB prompt is nothing to Claude and too much for a 26B model, which
 * answers an over-long prompt with silence. The CV is the bulky part and the
 * least load-bearing — it is context for the rewrite, not the thing being
 * rewritten — so it is what gets shortened.
 */
export const WORKERS_AI_CONTEXT_LIMIT = 6000;

export function trimForSmallModel(input: Record<string, string>, limit = WORKERS_AI_CONTEXT_LIMIT): Record<string, string> {
  const cv = input.cv;
  if (!cv || cv.length <= limit) return input;
  return { ...input, cv: `${cv.slice(0, limit)}\n…(rest of the CV omitted for length)` };
}
