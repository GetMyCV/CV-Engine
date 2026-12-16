# CV Engine API (Cloudflare Worker)

The AI for the admin app. **It runs with no API key at all.**

## Two ways to run it

| | Model | Key needed | Cost |
|---|---|---|---|
| **Default** | Cloudflare's own, via the `[ai]` binding | **none** | 10,000 Neurons/day free on the Workers Free plan, then $0.011 per 1,000 |
| Optional | Claude | `ANTHROPIC_API_KEY` secret | billed by Anthropic |

With no Anthropic key the Worker uses **Workers AI** — Cloudflare's models, called
through the binding, with no key to create, store or leak. Set
`ANTHROPIC_API_KEY` later and it switches to Claude on the next request; nothing
else changes. The app asks which one answered and labels its buttons accordingly,
so Cloudflare's work is never credited to Claude.

`WORKERS_AI_MODEL` in `wrangler.toml` chooses the model. The default
(`@cf/google/gemma-4-26b-a4b-it`) is on the free plan. Some models need the
Workers Paid plan; pick one of those and the Worker says so rather than failing
blankly.

Be realistic about quality: a small open model summarizes and rephrases well,
but Claude writes a better CV. Start free, upgrade when it is worth it.

## Why this exists

The admin app is a static site on GitHub Pages. A static site has nowhere to
keep a credential: anything the build knows is inlined into the JavaScript the
browser downloads, so an API key put in a GitHub secret and read at build time
is a **published** API key. Scrapers find those within hours.

This Worker holds the key instead. The browser never sees it.

## Why it is locked down

A public endpoint holding a paid key is a bill waiting to happen, so a request
has to get past all of this before anything is spent:

| Check | Refused with |
|---|---|
| Called from a site in `ALLOWED_ORIGINS` | 403 |
| Carries a `Bearer` session token | 401 |
| Supabase says that token is real and current | 401 |
| That user's email is in `ADMIN_EMAILS` | 403 |
| Under 120 requests / 10 minutes **for that user** | 429 |
| A known task, input under 40 kB | 400 / 413 |

The token is never trusted on its own — it is handed back to Supabase, which
is the only thing that can say whether it is genuine.

## Setting it up, once

```bash
cd worker
npx wrangler login     # opens your browser; or set CLOUDFLARE_API_TOKEN
npx wrangler deploy
```

That is the whole deployment. There is no API key to create: the AI runs on
Cloudflare's own models, and the two Supabase values are the public ones in
`wrangler.toml` that the browser already downloads.

`wrangler deploy` prints the Worker's URL. Put it in `DEFAULT_API_BASE` in
`lib/env.ts` — a one-line commit — and the next Pages build points the app at
it. (A `NEXT_PUBLIC_API_BASE` repository variable still overrides it if you
prefer settings to commits.)

### Letting GitHub deploy it instead

Add **one** repository secret, `CLOUDFLARE_API_TOKEN` (Cloudflare → My Profile
→ API Tokens → *Create Token* → **Edit Cloudflare Workers**), plus
`CLOUDFLARE_ACCOUNT_ID`. The deploy workflow runs itself whenever `worker/`
changes, and skips silently while the token is absent.

### Using Claude instead of Cloudflare's models

```bash
npx wrangler secret put ANTHROPIC_API_KEY
```

The next request uses Claude, and the app relabels its buttons to match.

## Non-secret settings

Edit these in `wrangler.toml` and redeploy:

- `ALLOWED_ORIGINS` — the sites allowed to call this Worker.
- `ADMIN_EMAILS` — who may use the AI. Keep it in step with the app's
  `NEXT_PUBLIC_ADMIN_EMAILS`.

## Local development

```bash
npx wrangler dev --remote --var SUPABASE_URL:... --var SUPABASE_ANON_KEY:...
```

`--remote` is needed for the `[ai]` binding: Cloudflare's models do not run on
your machine, and `wrangler dev` without it answers *"Binding AI needs to be run
remotely"*.

`ANTHROPIC_BASE` can point the Worker at a stub instead of the real API; that
is how `tests/` exercises the refusals without spending anything.

## Cost

Cloudflare's free tier covers 100,000 Worker requests a day, and Workers AI adds
10,000 free Neurons a day, both far more than this will use. Only an Anthropic
key introduces a bill you have not already got.
