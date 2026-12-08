import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { linkifyParts, hasLink } from '../lib/linkify';

/**
 * Addresses typed into ordinary CV text — a portfolio URL in the summary, a
 * repository in an achievement bullet, an email in a reference — must come out
 * as real links, because only a real link survives into the exported PDF as a
 * clickable annotation.
 */

const one = (text: string) => {
  const links = linkifyParts(text).filter((p) => p.href);
  assert.equal(links.length, 1, `expected exactly one link in ${JSON.stringify(text)}, got ${JSON.stringify(links)}`);
  return links[0]!;
};

test('a full URL is linked as typed', () => {
  assert.deepEqual(one('See https://github.com/me/repo for the code.'), { text: 'https://github.com/me/repo', href: 'https://github.com/me/repo' });
});

test('a host without a scheme gets https', () => {
  assert.deepEqual(one('Portfolio: ayesha-portfolio.netlify.app'), { text: 'ayesha-portfolio.netlify.app', href: 'https://ayesha-portfolio.netlify.app' });
  assert.deepEqual(one('Visit www.getmycv.lk today'), { text: 'www.getmycv.lk', href: 'https://www.getmycv.lk' });
});

test('an email address becomes a mailto link', () => {
  assert.deepEqual(one('Mail me at ayesha@example.com or call.'), { text: 'ayesha@example.com', href: 'mailto:ayesha@example.com' });
});

test('the host inside an email is not linked on its own', () => {
  const parts = linkifyParts('reach ayesha@example.com now');
  assert.equal(parts.filter((p) => p.href).length, 1);
});

test('several links in one line are all found', () => {
  const parts = linkifyParts('Profile linkedin.com/in/ayesha and github.com/Ayesha.');
  assert.deepEqual(
    parts.filter((p) => p.href).map((p) => p.href),
    ['https://linkedin.com/in/ayesha', 'https://github.com/Ayesha'],
  );
});

test('sentence punctuation and brackets stay outside the link', () => {
  assert.deepEqual(one('Docs at https://example.com/a?b=1#frag.'), { text: 'https://example.com/a?b=1#frag', href: 'https://example.com/a?b=1#frag' });
  assert.deepEqual(one('Dashboard (https://example.com/dash) is live.'), { text: 'https://example.com/dash', href: 'https://example.com/dash' });
  // A bracket that belongs to the address is kept.
  assert.deepEqual(one('See https://en.wikipedia.org/wiki/Foo_(bar) first'), { text: 'https://en.wikipedia.org/wiki/Foo_(bar)', href: 'https://en.wikipedia.org/wiki/Foo_(bar)' });
});

test('ordinary prose is left alone', () => {
  for (const text of [
    'Built with Node.js 20.11 and .NET 8 for U.S. clients',
    'Python 3.10, version 1.2.3, ratio 4.5',
    'Cut costs.Net profit rose 12%',
    'Served 8k users per month',
  ]) {
    assert.equal(hasLink(text), false, `should not find a link in ${JSON.stringify(text)}`);
  }
});

test('the text always round-trips unchanged', () => {
  for (const text of [
    'See https://github.com/me/repo for the code.',
    'a@b.com, www.x.lk and github.com/y/z.',
    'no links here at all',
    '',
  ]) {
    assert.equal(linkifyParts(text).map((p) => p.text).join(''), text);
  }
});

test('every renderer of free text uses it', () => {
  // Added so a new section cannot quietly go back to dead text.
  const cv = readFileSync(new URL('../components/cv/CvRenderer.tsx', import.meta.url), 'utf8');
  const letter = readFileSync(new URL('../components/letters/LetterRenderer.tsx', import.meta.url), 'utf8');
  const docx = readFileSync(new URL('../lib/export/docx.ts', import.meta.url), 'utf8');
  for (const [name, src] of [['CvRenderer', cv], ['LetterRenderer', letter], ['docx export', docx]] as const) {
    assert.match(src, /linkifyParts/, `${name} links the text it renders`);
  }
  // Paragraphs and bullets are where people type addresses, so both must go
  // through the linking component rather than printing the string directly.
  assert.match(cv, /<p key=\{i\} className="cv-para">\s*<Text ctx=\{ctx\} text=\{t\} \/>/, 'CV paragraphs are linked');
  assert.match(cv, /<li key=\{i\}>\s*<Text ctx=\{ctx\} text=\{b\} \/>/, 'CV bullets are linked');
  assert.match(letter, /<Text links=\{links\} text=\{line\} \/>/, 'letter paragraphs are linked');
});

test('a referee can be contacted from the document', () => {
  const cv = readFileSync(new URL('../components/cv/CvRenderer.tsx', import.meta.url), 'utf8');
  assert.match(cv, /<RefContact ctx=\{ctx\} email=\{r\.email\} phone=\{r\.phone\} \/>/);
  const docx = readFileSync(new URL('../lib/export/docx.ts', import.meta.url), 'utf8');
  assert.match(docx, /mailto:\$\{r\.email\}/, 'the Word export links a referee email too');
});

test('the letter header is clickable', () => {
  const letter = readFileSync(new URL('../components/letters/LetterRenderer.tsx', import.meta.url), 'utf8');
  assert.match(letter, /mailto:\$\{s\.email\}/, 'the sender email is a mailto link');
  assert.match(letter, /tel:\$\{s\.phone/, 'the sender phone is a tel link');
  assert.match(letter, /toHref\(s\.linkedin\)/, 'the sender LinkedIn is a web link');
  assert.match(letter, /target: '_blank'/, 'and a website opens in a new tab');
});
