'use client';
import { useEffect, useState } from 'react';
import { cloudEnabled } from '@/lib/store';
import { backendHost, backendReason, backendStatus, onBackendStatus, probeBackend } from '@/lib/store/health';

/**
 * Tells the user when sign-in cannot possibly work because the backend is not
 * answering, instead of leaving them to guess from a failing password box.
 *
 * It also offers a way to drop a stale stored session: if the saved refresh
 * token belongs to a project that no longer exists, nothing in the normal UI
 * can clear it and every page load retries it.
 */
export function BackendNotice() {
  const [down, setDown] = useState(false);
  const [checking, setChecking] = useState(false);
  const [cleared, setCleared] = useState(false);

  useEffect(() => {
    if (!cloudEnabled) return;
    let alive = true;
    setChecking(true);
    probeBackend()
      .then((s) => alive && setDown(s === 'down'))
      .finally(() => alive && setChecking(false));
    const off = onBackendStatus((s) => alive && setDown(s === 'down'));
    return () => {
      alive = false;
      off();
    };
  }, []);

  const retry = async () => {
    setChecking(true);
    const s = await probeBackend();
    setDown(s === 'down');
    setChecking(false);
  };

  const clearSession = () => {
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith('sb-') || k.includes('supabase.auth'))
        .forEach((k) => localStorage.removeItem(k));
      setCleared(true);
    } catch {
      setCleared(false);
    }
  };

  if (!cloudEnabled || !down) return null;

  return (
    <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-3 text-sm text-amber-900" role="status">
      <p className="font-semibold">Cannot reach the accounts service</p>
      <p className="mt-1">
        {backendHost() ? <code className="text-xs">{backendHost()}</code> : 'The backend'} is not responding
        {backendReason() ? ` — ${backendReason()}` : ''}. Signing in will not work until it is back.
        A Supabase project that is paused, still starting, or deleted looks exactly like this.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" onClick={retry} disabled={checking} className="font-semibold underline disabled:opacity-60">
          {checking ? 'Checking…' : 'Check again'}
        </button>
        <button type="button" onClick={clearSession} className="font-semibold underline">
          Clear saved session
        </button>
        {cleared && <span className="text-xs">Saved session cleared — reload the page.</span>}
      </div>
    </div>
  );
}
