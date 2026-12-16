/**
 * The CV Engine API: Claude, for the admin app.
 *
 * The admin app is a static site on GitHub Pages. A static site has nowhere to
 * keep a credential — whatever the build knows ends up in the JavaScript the
 * browser downloads, and a key published that way is found by scrapers within
 * hours. So the Anthropic key lives here, as a Worker secret, and the browser
 * only ever talks to this Worker.
 *
 * That moves the problem rather than solving it unless the Worker is closed:
 * an open endpoint holding a paid key is a bill waiting to happen. So every
 * request must carry the Supabase session of a signed-in administrator, and
 * the Worker checks that session with Supabase before it spends anything.
 *
 * Routes
 *   GET  /api/ai   is the AI configured and am I allowed to use it
 *   POST /api/ai   run one task
 */
import { SYSTEM, buildPrompt, type AiTask } from '../../lib/ai/prompts';
import { allowedOrigin, bearer, cleanInput, isAdminEmail, overLimit, type Env } from './lib';

const TASKS: AiTask[] = ['improve-bullets', 'summary', 'tailor', 'letter', 'linkedin-about', 'linkedin-headline', 'proofread', 'optimize-unit', 'rewrite-text'];
const MAX_INPUT = 40_000;
const MODEL = 'claude-opus-5-5';

/* ------------------------------------------------------------------ CORS */

const cors = (origin: string | null, env: Env): Record<string, string> => {
  const ok = allowedOrigin(origin, env);
  return ok
    ? { 'access-control-allow-origin': ok, 'access-control-allow-headers': 'content-type,authorization', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-max-age': '86400', vary: 'Origin' }
    : { vary: 'Origin' };
};

const json = (body: unknown, init: ResponseInit, origin: string | null, env: Env) =>
  new Response(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...cors(origin, env), ...(init.headers ?? {}) } });

/* ------------------------------------------------------------------ auth */

type Caller = { id: string; email: string };

/**
 * Who is calling, according to Supabase.
 *
 * The token is not trusted on its own: it is handed back to Supabase, which is
 * the only thing that can say whether it is real and still valid. A forged or
 * expired token gets nothing.
 */
async function whoIs(token: string, env: Env): Promise<Caller | null> {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return null;
  const res = await fetch(`${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: env.SUPABASE_ANON_KEY },
  });
  if (!res.ok) return null;
  const user = (await res.json().catch(() => null)) as { id?: string; email?: string } | null;
  return user?.id && user.email ? { id: user.id, email: user.email } : null;
}

/* ----------------------------------------------------------------- model */

type Body = { task?: AiTask; input?: Record<string, unknown> };

async function ask(prompt: string, maxTokens: number, env: Env): Promise<{ text: string } | { error: string; status: number }> {
  const base = (env.ANTHROPIC_BASE ?? 'https://api.anthropic.com').replace(/\/$/, '');
  const res = await fetch(`${base}/v1/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': env.ANTHROPIC_API_KEY!,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: maxTokens,
      system: SYSTEM,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  if (res.status === 429) return { error: 'The AI service is busy — try again shortly.', status: 429 };
  if (res.status === 401 || res.status === 403) return { error: 'AI is misconfigured (the API key was refused).', status: 500 };
  if (!res.ok) return { error: `AI error (${res.status})`, status: 502 };

  const data = (await res.json().catch(() => null)) as { content?: { type: string; text?: string }[]; stop_reason?: string } | null;
  if (!data) return { error: 'AI returned something unreadable', status: 502 };
  if (data.stop_reason === 'refusal') return { error: 'The assistant could not help with that text.', status: 422 };
  const text = (data.content ?? [])
    .flatMap((b) => (b.type === 'text' && b.text ? [b.text] : []))
    .join('')
    .trim();
  return text ? { text } : { error: 'AI returned nothing', status: 502 };
}

/* ---------------------------------------------------------------- routes */

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get('Origin');
    const url = new URL(req.url);

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin, env) });
    if (!url.pathname.startsWith('/api/ai')) return json({ error: 'Not found' }, { status: 404 }, origin, env);
    // A browser request must come from a site we know. Same rule as the
    // orders Worker: anything else never reaches the key.
    if (origin && !allowedOrigin(origin, env)) return json({ error: 'Origin not allowed' }, { status: 403 }, origin, env);

    const configured = Boolean(env.ANTHROPIC_API_KEY && env.SUPABASE_URL && env.SUPABASE_ANON_KEY);

    if (req.method === 'GET') {
      // The app asks this before showing any AI button. It says whether the
      // key is here, not who the caller is — there is nothing secret in that.
      return json({ enabled: configured }, {}, origin, env);
    }
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, { status: 405 }, origin, env);
    if (!configured) return json({ error: 'not-configured' }, { status: 501 }, origin, env);

    const token = bearer(req.headers.get('Authorization'));
    if (!token) return json({ error: 'Sign in to use the AI.' }, { status: 401 }, origin, env);
    const caller = await whoIs(token, env);
    if (!caller) return json({ error: 'That session is not valid any more. Sign in again.' }, { status: 401 }, origin, env);
    if (!isAdminEmail(caller.email, env)) return json({ error: 'This account may not use the AI.' }, { status: 403 }, origin, env);
    if (overLimit(caller.id)) return json({ error: 'Too many requests — try again in a few minutes.' }, { status: 429 }, origin, env);

    let body: Body;
    try {
      body = (await req.json()) as Body;
    } catch {
      return json({ error: 'Invalid JSON' }, { status: 400 }, origin, env);
    }
    if (!body.task || !TASKS.includes(body.task)) return json({ error: 'Unknown task' }, { status: 400 }, origin, env);
    const input = cleanInput(body.input);
    if (JSON.stringify(input).length > MAX_INPUT) return json({ error: 'Input too long' }, { status: 413 }, origin, env);

    const { prompt, maxTokens } = buildPrompt(body.task, input);
    try {
      const out = await ask(prompt, maxTokens, env);
      return 'text' in out ? json({ text: out.text }, {}, origin, env) : json({ error: out.error }, { status: out.status }, origin, env);
    } catch {
      return json({ error: 'AI request failed' }, { status: 500 }, origin, env);
    }
  },
};
