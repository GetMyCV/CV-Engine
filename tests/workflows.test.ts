import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

/**
 * GitHub does not give the `secrets` context to a job-level `if:`. A condition
 * that reads one there does not evaluate to false — it fails the whole run
 * before a single job starts, so the workflow reports red while looking, in
 * the file, like a deliberate skip. The API Worker's deploy did that on every
 * push for days, which is long enough to be worth a test.
 *
 * Secrets may be read in `env:` and in `run:`; only `if:` is the trap.
 */
const dir = new URL('../.github/workflows/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));

test('there are workflows to check', () => {
  assert.ok(files.length > 0, 'no workflow files found — the test would pass by accident');
});

for (const file of files) {
  const text = readFileSync(new URL(file, dir), 'utf8');

  test(`${file} does not gate a job on a secret`, () => {
    const offenders = text
      .split('\n')
      .map((line, i) => ({ line, no: i + 1 }))
      // A step's `if:` is nested inside a list item, so it is indented further
      // than a job's own keys (four spaces under `jobs:` → `  job:` → `    if:`).
      .filter(({ line }) => /^ {0,6}if:/.test(line) && line.includes('secrets.'));

    assert.deepEqual(
      offenders.map(({ no, line }) => `line ${no}: ${line.trim()}`),
      [],
      'move the secret into `env:` and test it in a step instead',
    );
  });
}

test('the API Worker deploy skips without a token rather than failing', () => {
  const text = readFileSync(new URL('deploy-worker.yml', dir), 'utf8');
  assert.match(text, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/, 'the token still comes from a repository secret');
  assert.match(text, /if \[ -n "\$CLOUDFLARE_API_TOKEN" \]/, 'the token is tested in a step, where a secret is readable');
  for (const step of ['actions/checkout', 'actions/setup-node', 'wrangler@4 deploy']) {
    const at = text.indexOf(step);
    assert.ok(at > 0, `${step} is missing`);
    assert.match(
      text.slice(Math.max(0, at - 200), at + 200),
      /steps\.gate\.outputs\.token == 'yes'/,
      `${step} must only run once the token is known to exist`,
    );
  }
});
