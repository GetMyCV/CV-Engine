import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WORKERS_AI_MODEL,
  MAX_IN_WINDOW,
  WINDOW_MS,
  allowedOrigin,
  bearer,
  callWorkersAi,
  chooseProvider,
  cleanInput,
  extractText,
  isAdminEmail,
  overLimit,
  providerLabel,
  workersAiModel,
  type Env,
} from '../worker/src/lib';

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

/* -------------------------------------------------------------- provider */

test('Claude is used when a key is there, Cloudflare when it is not', () => {
  assert.equal(chooseProvider({ ...env, ANTHROPIC_API_KEY: 'sk-ant-x', AI: fakeAi() }), 'anthropic', 'a paid key wins');
  assert.equal(chooseProvider({ ...env, AI: fakeAi() }), 'workers-ai', 'no key, but Cloudflare needs none');
  assert.equal(chooseProvider(env), 'none', 'neither, so the app shows nothing');
});

test('the model is named honestly, whichever it is', () => {
  assert.equal(providerLabel('anthropic'), 'Claude');
  assert.equal(providerLabel('workers-ai'), 'Workers AI', 'Cloudflare’s work is not credited to Claude');
  assert.equal(providerLabel('none'), 'AI');
});

test('the Cloudflare model can be swapped without a code change', () => {
  assert.equal(workersAiModel(env), DEFAULT_WORKERS_AI_MODEL);
  assert.equal(workersAiModel({ ...env, WORKERS_AI_MODEL: '  @cf/other/model ' }), '@cf/other/model');
  assert.equal(workersAiModel({ ...env, WORKERS_AI_MODEL: '   ' }), DEFAULT_WORKERS_AI_MODEL, 'a blank falls back');
});

test('the text is found whatever shape the model answered in', () => {
  assert.equal(extractText({ response: ' Cloudflare answers like this ' }), 'Cloudflare answers like this');
  assert.equal(extractText({ result: { response: 'nested' } }), 'nested');
  assert.equal(extractText({ content: [{ type: 'text', text: 'Anthropic ' }, { type: 'text', text: 'answers like this' }] }), 'Anthropic answers like this');
  assert.equal(extractText({ content: [{ type: 'thinking', text: 'working out' }] }), '', 'only the answer, not the working out');
  assert.equal(extractText(null), '', 'and nothing unusable reaches the CV');
  assert.equal(extractText({ unexpected: true }), '');
});

test('Cloudflare is asked with the system prompt, the text and thinking turned off', async () => {
  const calls: { model: string; input: Record<string, unknown> }[] = [];
  const e = { ...env, AI: { run: async (model: string, input: unknown) => (calls.push({ model, input: input as Record<string, unknown> }), { response: 'rewritten' }) } };

  const out = await callWorkersAi(e, 'SYSTEM RULES', 'Rewrite this.', 900);

  assert.equal(out, 'rewritten');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.model, DEFAULT_WORKERS_AI_MODEL);
  assert.deepEqual(calls[0]!.input.messages, [
    { role: 'system', content: 'SYSTEM RULES' },
    { role: 'user', content: 'Rewrite this.' },
  ]);
  assert.equal(calls[0]!.input.max_tokens, 900);
  assert.deepEqual(calls[0]!.input.chat_template_kwargs, { enable_thinking: false }, 'a CV must not contain the model’s working out');
});

function fakeAi() {
  return { run: async () => ({ response: '' }) };
}
