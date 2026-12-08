import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * The CV header and the links inside sections must be clickable, and a real
 * website must open in a new tab so that clicking one never navigates the
 * editor — or a reader — away from the page they were on.
 *
 * These assert the rule in the renderer rather than a rendered page, so they
 * stay true for every one of the designs.
 */
const renderer = readFileSync(new URL('../components/cv/CvRenderer.tsx', import.meta.url), 'utf8');

test('a website link opens in a new tab, and safely', () => {
  assert.match(renderer, /target: '_blank'/, 'external links open in a new tab');
  assert.match(renderer, /rel: 'noopener noreferrer'/, 'the opened page cannot reach back through window.opener');
});

test('mailto and tel are left in the same tab', () => {
  // Asking for a new tab on a mail or phone link leaves an empty window behind.
  assert.match(renderer, /\/\^https\?:\/i\.test\(href\)/, 'the new-tab rule is limited to http(s)');
});

test('both the contact header and section links use the rule', () => {
  const uses = renderer.match(/\{\.\.\.linkAttrs\(/g) ?? [];
  assert.ok(uses.length >= 2, `expected the contact header and the section Link to use it, found ${uses.length}`);
});

test('the editor preview shows live links', () => {
  const editor = readFileSync(new URL('../components/editor/CvEditor.tsx', import.meta.url), 'utf8');
  const preview = editor.split('\n').find((l) => l.includes('<CvRenderer') && !l.includes('print('));
  assert.ok(preview, 'the editor renders a preview');
  assert.ok(!preview!.includes('links={false}'), 'the preview no longer switches links off');
});

test('thumbnails and sample galleries keep links off', () => {
  // A thumbnail is a click target for choosing a design: a nested anchor would
  // swallow that click. The galleries show sample data, not a real CV.
  for (const file of ['../components/cv/DesignThumb.tsx', '../app/templates/page.tsx', '../app/choose/page.tsx']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(src, /links=\{false\}/, `${file} should keep links off`);
  }
});
