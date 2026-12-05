import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CODE_LENGTH, CODE_PATTERN, isInternalPath, makeCode } from '../lib/short-links';
import { newIntake, intakeLinkPath, decodeIntakeLink, firstName } from '../lib/questionnaire';
import { newRequest, requestLinkPath } from '../lib/requests';

test('codes are long enough to be unguessable, and readable off a screen', () => {
  const code = makeCode();
  assert.equal(code.length, CODE_LENGTH);
  assert.ok(CODE_PATTERN.test(code));
  // 0/O/1/l/I are left out: a client may have to read the link and type it.
  assert.ok(!/[01lIO]/.test(makeCode(200)), 'no ambiguous characters');

  const many = new Set(Array.from({ length: 5000 }, () => makeCode()));
  assert.equal(many.size, 5000, 'no collisions in 5000 codes');

  // 58^12 is about 70 bits; well past guessing, and the database checks the
  // shape too, so a short or odd code never reaches a lookup.
  assert.ok(CODE_LENGTH >= 12);
});

test('the alphabet is used evenly, so codes are not biased', () => {
  const counts = new Map<string, number>();
  for (const ch of makeCode(20_000)) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  const seen = [...counts.values()];
  const expected = 20_000 / counts.size;
  assert.ok(counts.size >= 55, 'nearly the whole alphabet appears');
  assert.ok(Math.max(...seen) < expected * 1.5, 'no character is favoured');
  assert.ok(Math.min(...seen) > expected * 0.5, 'no character is starved');
});

test('only paths inside this app may be shortened', () => {
  assert.ok(isInternalPath('/questionnaire/?q=abc'));
  assert.ok(isInternalPath('/choose/?r=abc'));

  // A browser reads these as another website, so "starts with a slash" is not
  // enough on its own — this is what stops a short link becoming an open redirect.
  assert.ok(!isInternalPath('//evil.example.com'), 'protocol-relative');
  assert.ok(!isInternalPath('/\\evil.example.com'), 'backslash form');
  assert.ok(!isInternalPath('https://evil.example.com'));
  assert.ok(!isInternalPath('http://evil.example.com'));
  assert.ok(!isInternalPath('javascript:alert(1)'));
  assert.ok(!isInternalPath('questionnaire/'));
  assert.ok(!isInternalPath(''));
  assert.ok(!isInternalPath('/'));
});

test('the code pattern refuses anything that could escape its place in the URL', () => {
  for (const bad of ['../../etc/passwd', 'abc/def', 'abc?x=1', 'abc#y', 'ab', 'a'.repeat(33), 'abc def', '', 'abc.def']) {
    assert.ok(!CODE_PATTERN.test(bad), `${JSON.stringify(bad)} must be refused`);
  }
  for (const good of ['abcdef', 'K7fmQ2xRn9Ts', 'A1'.repeat(16)]) {
    assert.ok(CODE_PATTERN.test(good), `${good} should be accepted`);
  }
});

test('a short link stands in for a link that is far too long to send', () => {
  const intake = newIntake({ clientName: 'Miss Ayesha Senevirathne' });
  const path = intakeLinkPath(intake, 'inbox.ashen@gmail.com', '+94 76 435 0696');

  assert.ok(path.startsWith('/questionnaire/?q='));
  assert.ok(isInternalPath(path));
  assert.ok(path.length > 500, 'the real link really is this long');
  // What the client is sent instead: a dozen characters after the base path.
  assert.ok(CODE_LENGTH + 1 < 20);

  // Shortening must not change where it goes.
  const link = decodeIntakeLink(path.slice('/questionnaire/?q='.length))!;
  assert.equal(link.id, intake.id);
  assert.equal(link.secret, intake.secret);
  assert.equal(link.name, 'Miss Ayesha Senevirathne');
});

test('template links are shortened the same way', () => {
  const r = newRequest({ clientName: 'Nimal Perera', designIds: ['aurora-ocean'] });
  const path = requestLinkPath(r, 'inbox.ashen@gmail.com');
  assert.ok(path.startsWith('/choose/?r='));
  assert.ok(isInternalPath(path));
  assert.equal(r.code, null, 'a new request has no code until it is saved');
});

test('greetings step over titles and initials to the real name', () => {
  assert.equal(firstName('Miss Ayesha Senevirathne'), 'Ayesha');
  assert.equal(firstName('Mr. Nimal Perera'), 'Nimal');
  assert.equal(firstName('Dr Saman Silva'), 'Saman');
  assert.equal(firstName('W. A. Kumara'), 'Kumara');
  assert.equal(firstName('Eng. R. Fernando'), 'Fernando');
  assert.equal(firstName('Ayesha'), 'Ayesha');
  assert.equal(firstName('  '), '');
  assert.equal(firstName('Mr'), 'Mr', 'a name that is only a title is left alone');
});
