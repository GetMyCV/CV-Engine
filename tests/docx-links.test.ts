import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cvToDocx, letterToDocx } from '../lib/export/docx';
import { emptyCv, newCertification, newProject, newPublication } from '../lib/cv-model';
import type { LetterData } from '../lib/types';

/**
 * A URL on a CV is only useful if a reader can click it. Word needs real
 * hyperlink relationships for that — a run of text that looks like a URL is
 * not clickable, which is how this shipped at first.
 */
async function externalTargets(blob: Blob): Promise<string[]> {
  const { default: JSZip } = await import('jszip').catch(() => ({ default: null }) as never);
  const buf = Buffer.from(await blob.arrayBuffer());
  if (JSZip) {
    const zip = await JSZip.loadAsync(buf);
    const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
    return [...rels.matchAll(/Target="([^"]+)"[^>]*TargetMode="External"/g)].map((m) => m[1]!);
  }
  // No unzip library: read the stored rels part straight out of the archive.
  const text = buf.toString('latin1');
  return [...text.matchAll(/Target="([^"]+)"[^>]*TargetMode="External"/g)].map((m) => m[1]!);
}

const sample = () => {
  const cv = emptyCv('international');
  cv.personal = {
    ...cv.personal,
    firstName: 'Ayesha',
    lastName: 'Fernando',
    email: 'ayesha@example.com',
    phone: '+94 77 123 4567',
    linkedin: 'linkedin.com/in/ayesha-fernando',
    github: 'https://github.com/ayesha',
    website: 'ayesha.dev',
  };
  cv.certifications = [{ ...newCertification(), name: 'Power BI', issuer: 'Microsoft', url: 'https://learn.microsoft.com/verify/abc' }];
  cv.projects = [{ ...newProject(), name: 'Tracker', url: 'https://github.com/ayesha/tracker' }];
  cv.publications = [{ ...newPublication(), title: 'Churn', authors: 'A. F.', publisher: 'ICTer', url: 'https://doi.org/10.1234/xyz' }];
  cv.hiddenSections = [];
  return cv;
};

test('every URL on a Word CV is a real, clickable hyperlink', async () => {
  const targets = await externalTargets(await cvToDocx(sample()));

  assert.ok(targets.includes('mailto:ayesha@example.com'), 'the email opens a mail client');
  assert.ok(targets.includes('tel:+94771234567'), 'the phone number dials');
  // A profile typed without a scheme still has to resolve to a real address.
  assert.ok(targets.includes('https://linkedin.com/in/ayesha-fernando'), 'LinkedIn');
  assert.ok(targets.includes('https://github.com/ayesha'), 'GitHub');
  assert.ok(targets.includes('https://ayesha.dev'), 'website typed bare gets a scheme');
  assert.ok(targets.includes('https://github.com/ayesha/tracker'), 'project link');
  assert.ok(targets.includes('https://doi.org/10.1234/xyz'), 'publication link');
  // This one used to be dropped from the Word export altogether.
  assert.ok(targets.includes('https://learn.microsoft.com/verify/abc'), 'certificate verification link');
});

test('an address typed into ordinary text is a hyperlink too', async () => {
  // People write their portfolio into the summary and a repository into a
  // bullet far more often than they fill in the dedicated link fields.
  const cv = sample();
  cv.summary = 'Case studies at ayesha-portfolio.netlify.app and code at github.com/ayesha/cv.';
  cv.experience = [
    {
      id: 'x1',
      title: 'Data Analyst',
      employer: 'Lumen',
      employmentType: '',
      city: '',
      country: '',
      startDate: '2022-01',
      endDate: '',
      current: true,
      description: 'Write-up: https://lumen.example.com/report',
      bullets: ['Shipped the dashboard at dashboards.example.com/sales', 'Reached out on nimal@example.com'],
    },
  ];
  cv.references = [{ id: 'r1', name: 'Nimal Perera', position: 'Head of Data', company: 'Lumen', email: 'nimal@lumen.example.com', phone: '+94 71 222 3333', relationship: '' }];

  const targets = await externalTargets(await cvToDocx(cv));
  for (const expected of [
    'https://ayesha-portfolio.netlify.app',
    'https://github.com/ayesha/cv',
    'https://lumen.example.com/report',
    'https://dashboards.example.com/sales',
    'mailto:nimal@example.com',
    'mailto:nimal@lumen.example.com',
    'tel:+94712223333',
  ]) {
    assert.ok(targets.includes(expected), `expected ${expected} among ${JSON.stringify(targets)}`);
  }
});

test('a letter links an address written in the body', async () => {
  const letter = {
    templateId: 'classic',
    sender: { name: 'Ayesha Fernando', headline: '', email: '', phone: '', city: '', linkedin: '' },
    recipient: { name: '', title: '', organization: '', address: '' },
    date: '1 January 2026',
    subject: '',
    salutation: 'Dear Sir or Madam,',
    blocks: [{ id: 'b1', heading: '', body: 'My work is at ayesha-portfolio.netlify.app.\n- Repository: github.com/ayesha/cv' }],
    showHeadings: false,
    closing: '',
    signature: 'Ayesha Fernando',
    wordTarget: 0,
    design: { designId: 'classic', accent: '', font: '', pageSize: 'A4' as const, fontScale: 1 },
  } as unknown as LetterData;

  const targets = await externalTargets(await letterToDocx(letter));
  assert.ok(targets.includes('https://ayesha-portfolio.netlify.app'), 'a paragraph');
  assert.ok(targets.includes('https://github.com/ayesha/cv'), 'a bullet');
});

test('a CV with no links produces a Word file with none', async () => {
  const cv = emptyCv('international');
  cv.personal = { ...cv.personal, firstName: 'Nimal' };
  const targets = await externalTargets(await cvToDocx(cv));
  assert.equal(targets.length, 0, 'nothing invented when there is nothing to link');
});

test('a cover letter links its sender details too', async () => {
  const letter = {
    templateId: 'classic',
    sender: { name: 'Ayesha Fernando', headline: 'Data Analyst', email: 'ayesha@example.com', phone: '+94 77 123 4567', city: 'Colombo', linkedin: 'linkedin.com/in/ayesha-fernando' },
    recipient: { name: '', title: '', organization: '', address: '' },
    date: '1 January 2026',
    subject: 'Application',
    salutation: 'Dear Sir or Madam,',
    blocks: [{ id: 'b1', heading: '', body: 'Hello.' }],
    showHeadings: false,
    closing: 'Yours faithfully,',
    signature: 'Ayesha Fernando',
    wordTarget: 0,
    design: { designId: 'classic', accent: '', font: '', pageSize: 'A4' as const, fontScale: 1 },
  } as unknown as LetterData;

  const targets = await externalTargets(await letterToDocx(letter));
  assert.ok(targets.includes('mailto:ayesha@example.com'));
  assert.ok(targets.includes('https://linkedin.com/in/ayesha-fernando'));
});
