/**
 * Watches whether the Supabase backend is actually answering.
 *
 * Why this exists: when the project is paused, deleted or still starting up,
 * Cloudflare answers for it with a 52x error page. That page carries no CORS
 * headers, so the browser reports "blocked by CORS policy" and the real cause
 * (the backend is down) never reaches the user. Worse, supabase-js keeps
 * retrying the token refresh in the background, which floods the console and
 * hammers a host that cannot answer.
 *
 * So: every request goes through `guardedFetch`, consecutive network-level
 * failures flip the status to "down", and while it is down background token
 * refreshes are refused locally instead of being sent.
 */
import { SUPABASE_URL } from './config';

export type BackendStatus = 'ok' | 'down';

/** Cloudflare's "origin is not answering" range — a paused or starting project. */
const ORIGIN_DOWN = (s: number) => s >= 520 && s <= 530;

const REQUEST_TIMEOUT_MS = 12_000;
/** How long to stop sending background refreshes once the backend looks down. */
const QUIET_MS = 30_000;
/** One blip should not trip it; two in a row is a real outage. */
const FAILURES_BEFORE_QUIET = 2;

let failures = 0;
let quietUntil = 0;
let lastReason = '';
const listeners = new Set<(s: BackendStatus) => void>();

export const backendStatus = (): BackendStatus => (Date.now() < quietUntil ? 'down' : 'ok');
export const backendReason = () => lastReason;

export function onBackendStatus(cb: (s: BackendStatus) => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const announce = () => listeners.forEach((cb) => cb(backendStatus()));

function markDown(reason: string) {
  lastReason = reason;
  failures += 1;
  if (failures >= FAILURES_BEFORE_QUIET && Date.now() >= quietUntil) {
    quietUntil = Date.now() + QUIET_MS;
    announce();
  }
}

function markUp() {
  const wasDown = backendStatus() === 'down';
  failures = 0;
  quietUntil = 0;
  lastReason = '';
  if (wasDown) announce();
}

/** Thrown locally instead of firing a request we already know will fail. */
export const OFFLINE_MARKER = 'cv-engine/backend-unreachable';

export async function guardedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const isBackgroundRefresh = url.includes('grant_type=refresh_token');

  // Refusing these locally is what stops the console filling with failures.
  if (isBackgroundRefresh && backendStatus() === 'down') {
    throw new Error(OFFLINE_MARKER);
  }

  // Give every request a deadline; a hung socket otherwise leaves the UI stuck.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const signal = init?.signal ?? controller.signal;

  try {
    const res = await fetch(input, { ...init, signal });
    if (ORIGIN_DOWN(res.status)) markDown(`the server returned ${res.status}`);
    else markUp();
    return res;
  } catch (err) {
    markDown(err instanceof Error && err.name === 'AbortError' ? 'the request timed out' : 'the server could not be reached');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask the auth service whether it is alive. Used by the login page so the
 * outage is visible before the user types a password and waits.
 */
export async function probeBackend(): Promise<BackendStatus> {
  if (!SUPABASE_URL) return 'ok';
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(8_000),
    });
    if (ORIGIN_DOWN(res.status)) {
      markDown(`the server returned ${res.status}`);
      return 'down';
    }
    markUp();
    return 'ok';
  } catch {
    // A CORS rejection and a dead host look identical here, and both mean
    // "the browser could not get an answer", which is what we report.
    markDown('the server could not be reached');
    return 'down';
  }
}

/** Clears the tracked state. Used by the tests to isolate each case. */
export function resetBackendStatus() {
  failures = 0;
  quietUntil = 0;
  lastReason = '';
}

/** Host shown in diagnostics, e.g. "abcd.supabase.co". */
export const backendHost = () => {
  try {
    return SUPABASE_URL ? new URL(SUPABASE_URL).host : '';
  } catch {
    return SUPABASE_URL;
  }
};
