import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OFFLINE_MARKER, backendStatus, guardedFetch, resetBackendStatus } from '../lib/store/health';

/**
 * Reproduces the live failure: Cloudflare answers for a paused Supabase
 * project with 521 and no CORS headers. The guard must notice, go quiet, and
 * stop firing background refreshes.
 */

test('a 521 origin-down response twice puts the backend in the down state', async () => {
  resetBackendStatus();
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response('error code: 521', { status: 521 })) as typeof fetch;
  try {
    assert.equal(backendStatus(), 'ok');
    await guardedFetch('https://example.supabase.co/auth/v1/token?grant_type=password');
    await guardedFetch('https://example.supabase.co/auth/v1/token?grant_type=password');
    assert.equal(backendStatus(), 'down', 'two 52x responses should mark the backend down');
  } finally {
    globalThis.fetch = original;
  }
});

test('while down, background token refreshes are refused without hitting the network', async () => {
  resetBackendStatus();
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response('error code: 521', { status: 521 });
  }) as typeof fetch;
  try {
    await guardedFetch('https://example.supabase.co/auth/v1/token?grant_type=refresh_token');
    await guardedFetch('https://example.supabase.co/auth/v1/token?grant_type=refresh_token');
    assert.equal(backendStatus(), 'down');
    const before = calls;
    // This is the storm the user saw: six identical refreshes in the console.
    for (let i = 0; i < 6; i++) {
      await assert.rejects(
        () => guardedFetch('https://example.supabase.co/auth/v1/token?grant_type=refresh_token'),
        (e: Error) => e.message.includes(OFFLINE_MARKER),
      );
    }
    assert.equal(calls, before, 'no further network calls should be made while down');
  } finally {
    globalThis.fetch = original;
  }
});

test('a network-level failure also marks it down', async () => {
  resetBackendStatus();
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
  try {
    await assert.rejects(() => guardedFetch('https://example.supabase.co/rest/v1/projects'));
    await assert.rejects(() => guardedFetch('https://example.supabase.co/rest/v1/projects'));
    assert.equal(backendStatus(), 'down');
  } finally {
    globalThis.fetch = original;
  }
});

test('recovery: a success clears the down state', async () => {
  resetBackendStatus();
  const original = globalThis.fetch;
  let fail = true;
  globalThis.fetch = (async () =>
    fail ? new Response('error code: 521', { status: 521 }) : new Response('{}', { status: 200 })) as typeof fetch;
  try {
    await guardedFetch('https://example.supabase.co/rest/v1/projects');
    await guardedFetch('https://example.supabase.co/rest/v1/projects');
    assert.equal(backendStatus(), 'down');
    fail = false;
    await guardedFetch('https://example.supabase.co/rest/v1/projects');
    assert.equal(backendStatus(), 'ok', 'a successful call should bring it back');
  } finally {
    globalThis.fetch = original;
  }
});
