import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isInternalPath } from '../lib/utils';

/**
 * One rule guards both places that take a path out of a URL: the sign-in
 * redirect (?next=) and short-link targets. "Starts with a slash" let
 * "//evil.com" through, which a browser follows to another site.
 */
test('a path that leaves the site is never treated as internal', () => {
  for (const bad of [
    '//evil.example.com',          // protocol-relative
    '///evil.example.com',
    '/\\evil.example.com',         // backslash form, followed by some browsers
    '/\\\\evil.example.com',
    'https://evil.example.com',
    'http://evil.example.com',
    '//evil.example.com/login',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '',
    '/',
    'dashboard',
    ' /dashboard',
  ]) {
    assert.equal(isInternalPath(bad), false, `${JSON.stringify(bad)} must not be treated as internal`);
  }
});

test('ordinary in-app paths still work', () => {
  for (const good of ['/dashboard', '/project?id=abc', '/questionnaire/?q=token', '/choose/?r=token', '/edit/cv?doc=1', '/a']) {
    assert.equal(isInternalPath(good), true, `${good} should be allowed`);
  }
});
