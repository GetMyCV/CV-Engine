import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { API_ORIGIN, apiUrl } from '../lib/env';

/**
 * A URL the app fetches but the Content Security Policy does not list is a
 * connection the browser refuses outright — and because every AI feature is
 * hidden until the API answers, the symptom is not an error but an empty
 * screen. That is exactly how the deployed API went unreachable once, so it
 * is worth a test rather than a comment.
 */
const layout = readFileSync(new URL('../app/layout.tsx', import.meta.url), 'utf8');

test('the policy is built from the same value the app fetches', () => {
  const connect = layout.slice(layout.indexOf('const CONNECT'), layout.indexOf('const CSP'));
  assert.match(connect, /API_ORIGIN/, 'connect-src must follow lib/env, not an environment variable of its own');
  assert.doesNotMatch(connect, /process\.env\.NEXT_PUBLIC_API_BASE/, 'reading the variable directly is what broke it before');
});

test('whatever apiUrl returns sits inside the allowed origin', () => {
  const url = apiUrl('/api/ai');
  if (!url) {
    assert.equal(API_ORIGIN, '', 'no API means no origin to allow');
    return;
  }
  assert.ok(url.startsWith(API_ORIGIN) || url.startsWith('/'), `${url} must be covered by ${API_ORIGIN || "'self'"}`);
});

test('the policy still names the pieces the app cannot work without', () => {
  for (const directive of ['default-src', 'connect-src', 'script-src', 'object-src', 'frame-src']) {
    assert.match(layout, new RegExp(directive), `${directive} is missing`);
  }
  assert.match(layout, /object-src 'none'/, 'plugins stay off');
  assert.match(layout, /frame-src 'none'/, 'framing stays off');
});
