'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CODE_PATTERN, resolveShortLink } from '@/lib/short-links';

/**
 * Not found — and the other half of the short-link feature.
 *
 * GitHub Pages serves this page (as 404.html) for any path it has no file
 * for, which is how getmycv.github.io/CV-Engine/<code> can work on a host
 * that only serves static files. If the path looks like a short code, this
 * page looks it up and forwards; anything else is a genuine 404.
 */
type State = 'checking' | 'missing' | 'offline';

export default function NotFound() {
  const [state, setState] = useState<State>('checking');

  useEffect(() => {
    const base = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
    const path = window.location.pathname;
    const rest = (base && path.startsWith(base) ? path.slice(base.length) : path).replace(/^\/+|\/+$/g, '');

    if (!CODE_PATTERN.test(rest)) {
      setState('missing');
      return;
    }
    let alive = true;
    resolveShortLink(rest)
      .then((target) => {
        if (!alive) return;
        if (target) {
          // replace, not assign: Back then returns where the client came from
          // rather than bouncing through the short link again.
          window.location.replace(`${base}${target}${window.location.hash}`);
        } else {
          setState('missing');
        }
      })
      .catch(() => alive && setState('offline'));
    return () => {
      alive = false;
    };
  }, []);

  if (state === 'checking')
    return (
      <div className="grid min-h-screen place-items-center p-6 text-center">
        <div>
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-brand-600" aria-hidden />
          <p className="mt-4 text-sm text-ink-mute">Opening your link…</p>
        </div>
      </div>
    );

  return (
    <div className="grid min-h-screen place-items-center p-6 text-center">
      <div className="max-w-md">
        <h1 className="font-display text-3xl font-bold">{state === 'offline' ? 'We could not open that link' : 'Page not found'}</h1>
        <p className="mt-2 text-sm text-ink-mute">
          {state === 'offline'
            ? 'Our server did not answer just now. Please check your connection and try the link again in a moment.'
            : 'This link may have expired, or part of it may be missing. Please ask us for a fresh one.'}
        </p>
        <div className="mt-5 flex justify-center gap-2">
          {state === 'offline' && (
            <button className="btn-primary" onClick={() => window.location.reload()}>
              Try again
            </button>
          )}
          <Link href="/" className={state === 'offline' ? 'btn-secondary' : 'btn-primary'}>
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}
