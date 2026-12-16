# CV Engine API (Cloudflare Worker)

Claude, for the admin app — and the only place the Anthropic key exists.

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
npx wrangler login                       # or set CLOUDFLARE_API_TOKEN
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_ANON_KEY
npx wrangler deploy
```

`wrangler deploy` prints the Worker's URL. Then, in the GitHub repository:

- **Settings → Secrets and variables → Actions → Secrets**
  - `CLOUDFLARE_API_TOKEN` — lets Actions redeploy this Worker
  - `CLOUDFLARE_ACCOUNT_ID`
- **… → Variables**
  - `NEXT_PUBLIC_API_BASE` — the Worker's URL, e.g. `https://cv-engine-api.<you>.workers.dev`
  - `WORKER_ENABLED` — `1`, so the deploy workflow runs

The next Pages deploy points the app at the Worker and the AI buttons appear.
`NEXT_PUBLIC_API_BASE` is a *variable*, not a secret, because it is a public
URL that ends up in the bundle either way — unlike the keys above, which never
leave Cloudflare.

## Non-secret settings

Edit these in `wrangler.toml` and redeploy:

- `ALLOWED_ORIGINS` — the sites allowed to call this Worker.
- `ADMIN_EMAILS` — who may use the AI. Keep it in step with the app's
  `NEXT_PUBLIC_ADMIN_EMAILS`.

## Local development

```bash
npx wrangler dev --var SUPABASE_URL:... --var SUPABASE_ANON_KEY:... --var ANTHROPIC_API_KEY:...
```

`ANTHROPIC_BASE` can point the Worker at a stub instead of the real API; that
is how `tests/` exercises the refusals without spending anything.

## Cost

Cloudflare's free tier covers 100,000 requests a day, which is far more than
this will ever use. The Anthropic usage is billed by Anthropic, per rewrite.
