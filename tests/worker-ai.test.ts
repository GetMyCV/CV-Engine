import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_IN_WINDOW, WINDOW_MS, allowedOrigin, bearer, cleanInput, isAdminEmail, overLimit, type Env } from '../worker/src/lib';

const env: Env = {
  ALLOWED_ORIGINS: 'https://getmycv.github.io,http://localhost:3000',
  ADMIN_EMAILS: 'inbox.ashen@gmail.com, Second.Admin@Example.com',
};

test('only the sites we named may call the API', () => {
  assert.equal(allowedOrigin('https://getmycv.github.io', env), 'https://getmycv.github.io');
  assert.equal(allowedOrigin('http://localhost:3000', env), 'http://localhost:3000');
  assert.equal(allowedOrigin('https://getmycv.github.io.evil.test', env), null, 'a lookalike is not a match');
  assert.equal(allowedOrigin('https://evil.test', env), null);
  assert.equal(allowedOrigin(null, env), null, 'no origin is not a free pass');
});

test('who counts as an administrator is not case- or space-sensitive', () => {
  assert.equal(isAdminEmail('inbox.ashen@gmail.com', env), true);
  assert.equal(isAdminEmail('  Second.Admin@example.COM ', env), true);
  assert.equal(isAdminEmail('someone@else.test', env), false);
  assert.equal(isAdminEmail(undefined, env), false);
  assert.equal(isAdminEmail('', env), false);
  assert.equal(isAdminEmail('inbox.ashen@gmail.com', { ...env, ADMIN_EMAILS: '' }), false, 'an empty list admits nobody');
});

test('the session token is read only from a real Bearer header', () => {
  assert.equal(bearer('Bearer abc.def'), 'abc.def');
  assert.equal(bearer('bearer abc.def'), 'abc.def', 'browsers vary on case');
  assert.equal(bearer('Basic abc'), null);
  assert.equal(bearer(null), null);
  assert.equal(bearer('Bearer'), null, 'a header with no token is no token');
});

test('only strings are passed to the prompt builder', () => {
  assert.deepEqual(cleanInput({ text: 'hi', n: 3, obj: { a: 1 }, nope: null, ok: 'yes' }), { text: 'hi', ok: 'yes' });
  assert.deepEqual(cleanInput(undefined), {});
});

test('one account cannot run up a bill in a loop', () => {
  const store = new Map<string, number[]>();
  const now = Date.now();
  for (let i = 0; i < MAX_IN_WINDOW; i++) assert.equal(overLimit('u1', now, store), false, `call ${i + 1} is allowed`);
  assert.equal(overLimit('u1', now, store), true, 'the one after the limit is refused');
  assert.equal(overLimit('u2', now, store), false, 'another administrator is unaffected');
  assert.equal(overLimit('u1', now + WINDOW_MS + 1, store), false, 'and the window eventually clears');
});
