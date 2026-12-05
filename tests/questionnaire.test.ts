import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_FIELDS,
  ALL_GROUPS,
  ANSWERS_PREFIX,
  PARTS,
  QUESTION_COUNT,
  answersToText,
  decodeAnswers,
  decodeIntakeLink,
  emptyAnswers,
  encodeAnswers,
  encodeIntakeLink,
  entryTitle,
  makeSecret,
  missingRequired,
  newIntake,
  normalizeAnswers,
  overallProgress,
  partProgress,
  type Intake,
  type IntakeAnswers,
} from '../lib/questionnaire';
import { draftSummary, guessRegion, intakeToCv, items, lines, parseLanguage, parseRange, parseYm, projectNotes } from '../lib/intake-to-cv';

/* --------------------------------------------------------------- schema */

test('the questionnaire carries all 44 questions in 9 parts, with unique keys', () => {
  assert.equal(PARTS.length, 9);
  assert.equal(QUESTION_COUNT, 44);
  const numbers = new Set([...ALL_FIELDS, ...ALL_GROUPS.flatMap((g) => g.fields)].map((f) => f.q).filter((q): q is number => Boolean(q)));
  for (let q = 1; q <= 44; q++) assert.ok(numbers.has(q), `question ${q} is missing from the questionnaire`);

  const ids = ALL_FIELDS.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length, 'field ids must be unique: answers are stored by id');
  for (const g of ALL_GROUPS) {
    const keys = g.fields.map((f) => f.id);
    assert.equal(new Set(keys).size, keys.length, `${g.id} field ids must be unique`);
  }
  // Every part is reachable and numbered as the client knows it.
  PARTS.forEach((p, i) => assert.equal(p.number, i + 1));
});

test('each secret is unguessable and unique', () => {
  const a = makeSecret();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(new Set(Array.from({ length: 200 }, makeSecret)).size, 200);
});

/* ------------------------------------------------------------- encoding */

test('the questionnaire link round-trips, secret included', () => {
  const i = newIntake({ clientName: 'Nimal Perera', message: 'Please fill this in 🙂' });
  const link = decodeIntakeLink(encodeIntakeLink(i, 'inbox.ashen@gmail.com', '94771234567'))!;
  assert.equal(link.id, i.id);
  assert.equal(link.secret, i.secret);
  assert.equal(link.name, 'Nimal Perera');
  assert.equal(link.message, 'Please fill this in 🙂');
  assert.equal(link.admin, 'inbox.ashen@gmail.com');
  assert.equal(link.whatsapp, '94771234567');
  assert.equal(decodeIntakeLink('not-a-link'), null);
  assert.equal(decodeIntakeLink(''), null);
});

test('answers codes round-trip and survive being pasted inside a message', () => {
  const a: IntakeAnswers = { fields: { 'contact.fullName': 'Ayesha Fernando', 'skills.technical': 'Python\nSQL' }, groups: { experience: [{ id: 'e_1', values: { title: 'Intern' } }] } };
  const code = encodeAnswers('q-1', 'Ayesha Fernando', a);
  assert.ok(code.startsWith(ANSWERS_PREFIX));
  const back = decodeAnswers(`here you go: ${code} thanks!`)!;
  assert.equal(back.id, 'q-1');
  assert.equal(back.name, 'Ayesha Fernando');
  assert.equal(back.answers.fields['contact.fullName'], 'Ayesha Fernando');
  assert.equal(back.answers.groups.experience?.[0]?.values.title, 'Intern');
  assert.equal(decodeAnswers('CVQ1.rubbish'), null);
});

test('loaded answers are cleaned: unknown keys, bad shapes and over-long entries go', () => {
  const a = normalizeAnswers({
    fields: { 'contact.fullName': 'Ok', 'evil.injected': 'drop me', 'contact.email': 42 },
    groups: { experience: [{ values: { title: 'Kept', nope: 'dropped' } }], notAGroup: [{ values: { x: '1' } }] },
  });
  assert.equal(a.fields['contact.fullName'], 'Ok');
  assert.ok(!('evil.injected' in a.fields));
  assert.ok(!('contact.email' in a.fields));
  assert.equal(a.groups.experience?.[0]?.values.title, 'Kept');
  assert.ok(!('nope' in a.groups.experience![0]!.values));
  assert.ok(!('notAGroup' in a.groups));
  assert.ok(a.groups.experience![0]!.id, 'a missing entry id is replaced');
  // Groups are capped, so one client cannot post thousands of rows.
  const many = normalizeAnswers({ groups: { referees: Array.from({ length: 50 }, () => ({ id: 'x', values: { name: 'A' } })) } });
  assert.equal(many.groups.referees!.length, 4);
});

/* ------------------------------------------------------------- progress */

test('progress counts answers, ignores “No” and knows what is still required', () => {
  const a = emptyAnswers();
  assert.equal(overallProgress(a).percent, 0);
  assert.ok(!overallProgress(a).ready);
  assert.equal(missingRequired(a).length, 6, 'target role, name, phone, email, city and technical skills');

  a.fields['target.titles'] = 'Software Engineer';
  a.fields['contact.fullName'] = 'Nimal Perera';
  a.fields['contact.phone'] = '+94 77 123 4567';
  a.fields['contact.email'] = 'nimal@example.com';
  a.fields['contact.city'] = 'Kandy';
  a.fields['skills.technical'] = 'n/a';
  assert.equal(missingRequired(a).length, 1, '“n/a” does not count as an answer');
  a.fields['skills.technical'] = 'Python, SQL';
  assert.equal(missingRequired(a).length, 0);
  assert.ok(overallProgress(a).ready);
  assert.ok(overallProgress(a).percent > 0 && overallProgress(a).percent < 100);

  // A group counts once it has one non-empty entry.
  const exp = PARTS.find((p) => p.id === 'experience')!;
  const before = partProgress(exp, a).answered;
  a.groups.experience = [{ id: 'e_1', values: { current: 'yes' } }];
  assert.equal(partProgress(exp, a).answered, before, 'a tick alone is not an answer');
  a.groups.experience = [{ id: 'e_1', values: { title: 'Intern' } }];
  assert.equal(partProgress(exp, a).answered, before + 1);
});

test('entries are labelled by what the client typed', () => {
  const exp = ALL_GROUPS.find((g) => g.id === 'experience')!;
  assert.equal(entryTitle({ id: 'e', values: { title: 'QA Engineer', employer: 'Acme' } }, exp, 0), 'QA Engineer — Acme');
  assert.equal(entryTitle({ id: 'e', values: {} }, exp, 2), 'Job 3');
});

/* -------------------------------------------------------------- parsing */

test('free text is split into lines and lists', () => {
  assert.deepEqual(lines('• Led the team\n- Wrote reports\n\nNo'), ['Led the team', 'Wrote reports']);
  assert.deepEqual(items('Python, SQL , python\nExcel'), ['Python', 'SQL', 'Excel']);
  assert.deepEqual(items('No'), []);
});

test('dates in any of the shapes clients use become YYYY-MM', () => {
  assert.equal(parseYm('2024-5'), '2024-05');
  assert.equal(parseYm('May 2024'), '2024-05');
  assert.equal(parseYm('05/2024'), '2024-05');
  assert.equal(parseYm('September, 2021'), '2021-09');
  assert.equal(parseYm('2019'), '2019');
  assert.equal(parseYm('Present'), '');
  assert.equal(parseYm(''), '');

  assert.deepEqual(parseRange('Jan 2024 – Jun 2024'), { start: '2024-01', end: '2024-06', current: false });
  assert.deepEqual(parseRange('2022 - present'), { start: '2022', end: '', current: true });
});

test('languages are read with their level', () => {
  assert.deepEqual({ ...parseLanguage('English — Fluent') }.proficiency, 'Fluent');
  assert.equal(parseLanguage('English — Fluent').name, 'English');
  assert.ok(parseLanguage('Sinhala (Native)').native);
  assert.equal(parseLanguage('Tamil: Basic').proficiency, 'Basic');
});

test('the CV region is guessed from where the client wants to work', () => {
  const at = (mobility: string) => guessRegion({ fields: { 'contact.mobility': mobility }, groups: {} });
  assert.equal(at('Happy to relocate to Toronto'), 'canada');
  assert.equal(at('Looking for jobs in Dubai'), 'gulf');
  assert.equal(at('Colombo only'), 'international');
});

/* ------------------------------------------------------- CV generation */

const filled = (): Intake =>
  newIntake({
    clientName: 'Ayesha Fernando',
    answers: {
      fields: {
        'target.titles': 'Data Analyst, Business Analyst',
        'target.level': 'Entry level',
        'target.industries': 'Fintech, Banking',
        'target.adverts': 'https://example.com/job/data-analyst',
        'contact.fullName': 'Ayesha Fernando',
        'contact.phone': '+94 77 123 4567',
        'contact.email': 'ayesha@example.com',
        'contact.city': 'Colombo',
        'contact.district': 'Colombo',
        'contact.mobility': 'Open to Colombo and to relocating abroad',
        'contact.linkedin': 'linkedin.com/in/ayesha',
        'contact.portfolio': 'https://github.com/ayesha',
        'contact.availability': 'Immediately, no notice period',
        'experience.gaps': 'No',
        'education.postgrad': 'CIMA Operational level, in progress',
        'education.school': 'Visakha Vidyalaya, 2012–2019, Commerce stream: 2A 1B',
        'projects.research': 'Churn prediction for Sri Lankan telcos — supervisor Dr Silva — 87% accuracy',
        'skills.technical': 'Python, SQL, Power BI, Excel',
        'skills.soft': 'Presentations, teamwork',
        'skills.remove': 'Microsoft Word',
        'skills.courses': 'Google Data Analytics — Coursera, 2024',
        'skills.languages': 'English — Fluent\nSinhala — Native',
        'skills.englishTest': 'IELTS 7.5',
        'activities.volunteering': 'Treasurer — AIESEC Colombo (2023)',
        'activities.awards': 'Dean’s List, 2023',
        'activities.memberships': 'CSSL student member',
        'activities.publications': 'No',
        'finish.currentCv': 'I will send it on WhatsApp',
        'finish.notes': 'Need it before Friday',
      },
      groups: {
        experience: [
          {
            id: 'e_1',
            values: {
              title: 'Data Analytics Intern',
              employer: 'Acme (Pvt) Ltd',
              city: 'Colombo',
              type: 'Internship',
              start: '2024-01',
              end: '2024-07',
              responsibilities: 'Built weekly sales dashboards\nCleaned the customer database',
              achievements: 'Cut report preparation time by about 60%\nHandled data for 20+ branches',
              tools: 'Power BI, SQL Server',
              recognition: 'Trained 3 new interns',
            },
          },
        ],
        education: [
          { id: 'd_1', values: { degree: 'BSc (Hons) in Statistics', institution: 'University of Colombo', faculty: 'Faculty of Science', city: 'Colombo', start: '2020-09', end: '2024-06', grade: 'Second Upper', modules: 'Data Mining\nEconometrics' } },
        ],
        projects: [{ id: 'p_1', values: { name: 'Retail price tracker', dates: 'Feb 2024 – May 2024', team: '4 members', role: 'Data lead', contribution: 'Wrote the scraper and the dashboard', tech: 'Python, Streamlit', result: '1,200 products tracked daily', link: 'https://github.com/ayesha/tracker' } }],
        certifications: [{ id: 'c_1', values: { name: 'Microsoft Power BI Data Analyst', issuer: 'Microsoft', date: '2024-08', link: 'https://learn.microsoft.com/x' } }],
        referees: [
          { id: 'r_1', values: { name: 'Dr A. Silva', position: 'Senior Lecturer', organization: 'University of Colombo', phone: '+94 11 222 3333', email: 'silva@cmb.ac.lk', relationship: 'Final-year project supervisor' } },
          { id: 'r_2', values: { name: 'Mr B. Perera', position: 'Analytics Manager', organization: 'Acme (Pvt) Ltd', phone: '+94 77 999 8888', email: 'perera@acme.lk' } },
        ],
      },
    },
  });

test('a filled questionnaire becomes a complete CV draft', () => {
  const cv = intakeToCv(filled(), 'aurora-ocean');

  assert.equal(cv.design.designId, 'aurora-ocean', 'the template the client chose is kept');
  assert.equal(cv.personal.firstName, 'Ayesha');
  assert.equal(cv.personal.lastName, 'Fernando');
  assert.equal(cv.personal.headline, 'Data Analyst');
  assert.equal(cv.personal.email, 'ayesha@example.com');
  assert.equal(cv.personal.city, 'Colombo');
  assert.equal(cv.personal.github, 'https://github.com/ayesha');
  assert.equal(cv.personal.website, '', 'a GitHub link is not also filed as a website');

  const job = cv.experience[0]!;
  assert.equal(job.title, 'Data Analytics Intern');
  assert.equal(job.employer, 'Acme (Pvt) Ltd');
  assert.equal(job.startDate, '2024-01');
  assert.equal(job.endDate, '2024-07');
  assert.ok(!job.current);
  assert.ok(job.bullets.includes('Built weekly sales dashboards'));
  assert.ok(job.bullets.includes('Cut report preparation time by about 60%'), 'achievements become bullets too');
  assert.ok(job.bullets.some((b) => b.includes('Power BI')), 'tools are mentioned');

  const degree = cv.education[0]!;
  assert.equal(degree.degree, 'BSc (Hons) in Statistics');
  assert.equal(degree.institution, 'University of Colombo');
  assert.equal(degree.grade, 'Second Upper');
  assert.ok(degree.bullets[0]!.includes('Data Mining'));
  assert.ok(cv.education.length >= 3, 'postgraduate study and school are kept as entries');

  assert.deepEqual(cv.skills.find((g) => g.name === 'Technical Skills')!.items.map((i) => i.name), ['Python', 'SQL', 'Power BI', 'Excel']);
  assert.ok(cv.skills.some((g) => g.name === 'Tools & Software'), 'tools named in a job become their own group');

  assert.equal(cv.languages.length, 2);
  assert.equal(cv.languages.find((l) => l.name === 'English')!.certificate, 'IELTS 7.5');
  assert.ok(cv.languages.find((l) => l.name === 'Sinhala')!.native);

  assert.equal(cv.certifications[0]!.name, 'Microsoft Power BI Data Analyst');
  assert.equal(cv.certifications[0]!.date, '2024-08');
  assert.equal(cv.courses[0]!.name, 'Google Data Analytics');

  assert.equal(cv.projects[0]!.name, 'Retail price tracker');
  assert.equal(cv.projects[0]!.startDate, '2024-02');
  assert.equal(cv.projects[0]!.endDate, '2024-05');
  assert.equal(cv.projects[0]!.tech, 'Python, Streamlit');
  assert.ok(cv.projects.some((p) => /Churn prediction/.test(p.name)), 'the research is kept');

  assert.equal(cv.awards[0]!.title, 'Dean’s List, 2023');
  assert.equal(cv.volunteering[0]!.role, 'Treasurer');
  assert.equal(cv.memberships[0]!.name, 'CSSL student member');
  assert.equal(cv.publications.length, 0, '“No” adds nothing');

  assert.equal(cv.references.length, 2);
  assert.equal(cv.references[0]!.company, 'University of Colombo');
  assert.ok(!cv.referencesOnRequest);

  assert.ok(cv.summary.length > 60);
  assert.ok(!cv.hiddenSections.includes('experience'));
  assert.ok(cv.hiddenSections.includes('publications'), 'empty sections are hidden, not deleted');
});

test('an almost empty questionnaire still produces a usable CV', () => {
  const cv = intakeToCv(newIntake({ clientName: 'Sunil', answers: { fields: { 'contact.fullName': 'Sunil Jayasuriya' }, groups: {} } }));
  assert.equal(cv.personal.firstName, 'Sunil');
  assert.equal(cv.experience.length, 1, 'one blank role is left to type into');
  assert.equal(cv.education.length, 1);
  assert.ok(cv.hiddenSections.includes('experience'));
  assert.ok(cv.referencesOnRequest);
  assert.ok(draftSummary({ fields: {}, groups: {} }).length > 0, 'a summary draft is offered even with nothing to go on');
});

test('notes keep what belongs off the CV', () => {
  const notes = projectNotes(filled());
  assert.match(notes, /Target roles: Data Analyst/);
  assert.match(notes, /Remove these skills: Microsoft Word/);
  assert.match(notes, /Need it before Friday/);
  assert.match(notes, /example\.com\/job\/data-analyst/);
  assert.ok(!/Employment gaps/.test(notes), '“No” is not worth a note');
});

test('the text copy lists every answered question under its part', () => {
  const text = answersToText(filled().answers, ['CV questionnaire — Ayesha Fernando']);
  assert.match(text, /PART 1: YOUR TARGET JOB/);
  assert.match(text, /PART 8: REFEREES/);
  assert.match(text, /1\. Which job title\(s\)/);
  assert.match(text, /Dr A\. Silva/);
  assert.match(text, /Publications or conference papers: No/, 'an explicit “No” is still worth telling the admin');
  assert.ok(!/no work experience yet/.test(text), 'questions the client never touched are left out');
});
