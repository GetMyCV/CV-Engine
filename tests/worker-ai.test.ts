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
  describeShape,
  trimForSmallModel,
  WORKERS_AI_CONTEXT_LIMIT,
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

test('the first way of asking that produces an answer is the one used', async () => {
  const seen: Record<string, unknown>[] = [];
  const e = { ...env, AI: { run: async (_m: string, input: unknown) => (seen.push(input as Record<string, unknown>), { response: 'rewritten' }) } };

  const out = await callWorkersAi(e, 'SYSTEM RULES', 'Rewrite this.', 900);

  assert.deepEqual(out, { text: 'rewritten' });
  assert.equal(seen.length, 1, 'a working first attempt costs exactly one inference');
  assert.deepEqual(seen[0]!.messages, [
    { role: 'system', content: 'SYSTEM RULES' },
    { role: 'user', content: 'Rewrite this.' },
  ]);
  assert.equal(seen[0]!.max_tokens, 900);
  assert.deepEqual(seen[0]!.chat_template_kwargs, { enable_thinking: false }, 'a CV must not contain the model’s working out');
});

test('a model that dislikes one shape is asked another way', async () => {
  const seen: Record<string, unknown>[] = [];
  // Empty for anything with chat_template_kwargs — the failure actually seen.
  const e = {
    ...env,
    AI: {
      run: async (_m: string, input: unknown) => {
        const i = input as Record<string, unknown>;
        seen.push(i);
        return i.chat_template_kwargs ? { response: '' } : { response: 'second time lucky' };
      },
    },
  };

  const out = await callWorkersAi(e, 'SYS', 'Rewrite.', 500);

  assert.deepEqual(out, { text: 'second time lucky' });
  assert.equal(seen.length, 2, 'it stopped as soon as it had an answer');
  assert.equal(seen[1]!.chat_template_kwargs, undefined);
});

test('a model that answers nothing to everything says what it did send', async () => {
  const e = { ...env, AI: { run: async () => ({ response: '', usage: { tokens: 0 } }) } };
  const out = await callWorkersAi(e, 'SYS', 'Rewrite.', 500);
  assert.ok('empty' in out, 'no text was found');
  if ('empty' in out) {
    assert.equal(out.empty.length, 3, 'all three ways were tried');
    assert.match(out.empty[0]!, /messages/);
    assert.match(out.empty[2]!, /single prompt/);
    assert.match(out.empty[0]!, /response, usage/, 'and each says what came back');
  }
});

test('an answer is found whatever shape it arrives in', () => {
  assert.equal(extractText({ choices: [{ message: { content: 'OpenAI style' } }] }), 'OpenAI style');
  assert.equal(extractText({ choices: [{ text: 'older style' }] }), 'older style');
  assert.equal(extractText({ output_text: 'another name' }), 'another name');
  assert.equal(extractText({ response: '   ' }), '', 'whitespace is not an answer');
});

test('what came back is described without copying it all out', () => {
  assert.match(describeShape({ response: '', usage: { tokens: 3 } }), /keys \[response, usage\]/);
  assert.equal(describeShape(null), 'nothing at all');
  assert.equal(describeShape({}), 'an empty object');
  assert.ok(describeShape({ response: 'x'.repeat(5000) }).length < 250, 'the preview stays short');
});

test('a CV too long for a small model is shortened, not dropped', () => {
  const long = 'word '.repeat(4000);
  const out = trimForSmallModel({ cv: long, text: 'keep me' });
  assert.ok(out.cv.length < long.length, 'it was shortened');
  assert.ok(out.cv.length <= WORKERS_AI_CONTEXT_LIMIT + 60, 'to about the limit');
  assert.match(out.cv, /omitted for length/, 'and says so, rather than cutting mid-sentence silently');
  assert.equal(out.text, 'keep me', 'the text being rewritten is never touched');
});

test('a CV that already fits is passed through untouched', () => {
  const input = { cv: 'short cv', text: 'rewrite me' };
  assert.equal(trimForSmallModel(input), input);
  assert.deepEqual(trimForSmallModel({ text: 'no cv at all' }), { text: 'no cv at all' });
});

function fakeAi() {
  return { run: async () => ({ response: '' }) };
}
