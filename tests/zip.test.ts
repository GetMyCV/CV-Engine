import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, makeZip } from '../lib/export/zip';

/**
 * The archive has to open in whatever the client uses, so these do not test
 * the bytes this module wrote against the bytes it meant to write: they hand
 * the file to a real unzip implementation (Python's zipfile, the same format
 * reader Windows Explorer and macOS use) and check what comes back out.
 */

const bytes = async (blob: Blob) => Buffer.from(await blob.arrayBuffer());

/** Unzips with Python and returns { name: contents } for the text entries. */
function unzip(buffer: Buffer): Record<string, string> {
  const dir = mkdtempSync(join(tmpdir(), 'zip-test-'));
  const path = join(dir, 'out.zip');
  writeFileSync(path, buffer);
  // testzip() returns the first corrupt entry, or None: it verifies every CRC.
  const script = [
    'import json,sys,zipfile',
    'z = zipfile.ZipFile(sys.argv[1])',
    'bad = z.testzip()',
    'assert bad is None, "corrupt entry: " + str(bad)',
    'print(json.dumps({n: z.read(n).decode("utf-8", "replace") for n in z.namelist()}))',
  ].join('\n');
  return JSON.parse(execFileSync('python3', ['-I', '-c', script, path], { encoding: 'utf8' }));
}

test('crc32 matches the known check value', () => {
  // The standard check: CRC-32 of "123456789" is 0xCBF43926.
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test('a real unzip reads every file back unchanged', async () => {
  const files = [
    { name: 'Ayesha-Senevirathne-Data-Analyst.txt', data: 'Plain text CV\nSecond line' },
    { name: 'notes.json', data: JSON.stringify({ hello: 'world', n: 1 }) },
    { name: 'Letters/Cover-Letter.txt', data: 'Dear Sir or Madam,' },
  ];
  const out = unzip(await bytes(makeZip(files)));
  assert.deepEqual(Object.keys(out).sort(), ['Ayesha-Senevirathne-Data-Analyst.txt', 'Letters/Cover-Letter.txt', 'notes.json']);
  for (const f of files) assert.equal(out[f.name], f.data, f.name);
});

test('binary data survives byte for byte', async () => {
  // Every byte value, which is what catches an encoding slip on binary files.
  const data = new Uint8Array(256).map((_, i) => i);
  const buffer = await bytes(makeZip([{ name: 'all-bytes.bin', data }]));
  const dir = mkdtempSync(join(tmpdir(), 'zip-bin-'));
  writeFileSync(join(dir, 'a.zip'), buffer);
  execFileSync('python3', ['-I', '-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', join(dir, 'a.zip'), dir]);
  assert.deepEqual(new Uint8Array(readFileSync(join(dir, 'all-bytes.bin'))), data);
});

test('a non-ASCII name comes back as it went in', async () => {
  const name = 'Ayesha-Senevirathné-Analyste-Données.txt';
  const out = unzip(await bytes(makeZip([{ name, data: 'bonjour' }])));
  assert.deepEqual(Object.keys(out), [name]);
});

test('a repeated name is numbered rather than overwritten', async () => {
  const out = unzip(
    await bytes(
      makeZip([
        { name: 'CV.docx', data: 'first' },
        { name: 'CV.docx', data: 'second' },
        { name: 'CV.docx', data: 'third' },
        { name: 'README', data: 'a' },
        { name: 'README', data: 'b' },
      ]),
    ),
  );
  assert.equal(out['CV.docx'], 'first');
  assert.equal(out['CV (2).docx'], 'second');
  assert.equal(out['CV (3).docx'], 'third');
  assert.equal(out['README'], 'a');
  assert.equal(out['README (2)'], 'b');
});

test('an empty archive is still a valid zip', async () => {
  const buffer = await bytes(makeZip([]));
  assert.deepEqual(unzip(buffer), {});
  assert.equal(buffer.length, 22, 'just the end-of-central-directory record');
});

test('the unzip tool on this machine agrees too', async () => {
  // A second reader, in case Python is forgiving where another tool is not.
  let available = true;
  try {
    execFileSync('unzip', ['-v'], { stdio: 'ignore' });
  } catch {
    available = false;
  }
  if (!available) return;
  const dir = mkdtempSync(join(tmpdir(), 'zip-unzip-'));
  writeFileSync(join(dir, 'a.zip'), await bytes(makeZip([{ name: 'one.txt', data: 'hello' }, { name: 'two.txt', data: 'world' }])));
  execFileSync('unzip', ['-q', join(dir, 'a.zip'), '-d', join(dir, 'x')]);
  assert.deepEqual(readdirSync(join(dir, 'x')).sort(), ['one.txt', 'two.txt']);
  assert.equal(readFileSync(join(dir, 'x', 'one.txt'), 'utf8'), 'hello');
});
