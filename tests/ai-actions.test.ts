import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXT_ACTIONS, actionById, canRun, cleanInstruction, targetWords, wordsIn } from '../lib/ai/actions';

test('the two actions that were asked for are the ones shown first', () => {
  const primary = TEXT_ACTIONS.filter((a) => a.primary).map((a) => a.id);
  assert.ok(primary.includes('shorten'), 'Summarize');
  assert.ok(primary.includes('expand'), 'Expand');
  assert.ok(TEXT_ACTIONS.every((a) => a.label && a.hint), 'every action says what it does');
  assert.equal(actionById('shorten').label, 'Summarize');
});

test('words are counted the way a person would count them', () => {
  assert.equal(wordsIn('One two three'), 3);
  assert.equal(wordsIn('  spaced   out  words '), 3);
  assert.equal(wordsIn('line one\nline two'), 4, 'a newline is a space');
  assert.equal(wordsIn(''), 0);
  assert.equal(wordsIn('   '), 0);
});

test('"shorter" and "longer" are a predictable amount, not whatever the model felt like', () => {
  assert.equal(targetWords('shorten', 100), 60);
  assert.equal(targetWords('expand', 100), 150);
  assert.equal(targetWords('rephrase', 100), null, 'the rest keep their length');
  assert.equal(targetWords('shorten', 0), null, 'and an empty field has no target');
});

test('a short field is not summarized into nothing, and a long one is not doubled off the page', () => {
  assert.equal(targetWords('shorten', 10), 20, 'the floor holds');
  assert.equal(targetWords('shorten', 40), 24);
  assert.equal(targetWords('expand', 10), 35, 'a tiny field gains real words, not 50% of nothing');
  assert.equal(targetWords('expand', 150), 160, 'and the ceiling holds');
  assert.equal(targetWords('expand', 400), 160);
});

test('a typed instruction is tidied and cannot run away', () => {
  assert.equal(cleanInstruction('  make   it  warmer  '), 'make it warmer');
  assert.equal(cleanInstruction('a\nb\tc'), 'a b c', 'newlines cannot be used to start a new instruction');
  assert.equal(cleanInstruction('x'.repeat(500)).length, 300);
  assert.equal(cleanInstruction('   '), '');
});

test('nothing runs on an empty field, and a custom action needs something said', () => {
  assert.equal(canRun('shorten', '', ''), false);
  assert.equal(canRun('shorten', 'Some text', ''), true);
  assert.equal(canRun('custom', 'Some text', ''), false, 'with no instruction there is nothing to ask');
  assert.equal(canRun('custom', 'Some text', '   '), false);
  assert.equal(canRun('custom', 'Some text', 'make it warmer'), true);
});
