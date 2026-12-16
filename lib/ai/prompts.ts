/**
 * Prompts for the AI writing assistant. Each task returns plain text so the
 * editor can drop it straight into a field.
 */
export type AiTask = 'improve-bullets' | 'summary' | 'tailor' | 'letter' | 'linkedin-about' | 'linkedin-headline' | 'proofread' | 'optimize-unit' | 'rewrite-text';

export const SYSTEM = `You are an expert CV writer, recruiter and career coach who writes for applicant tracking systems (ATS) and human recruiters.
Rules you always follow:
- Never invent employers, dates, degrees, numbers or achievements. When a metric would help but is not given, insert a bracketed placeholder such as [X%] or [number] for the user to fill in.
- CV text uses the implied first person (no "I", "my"), starts bullets with strong past-tense action verbs (present tense for a current role), and stays concise: bullets of 1–2 lines.
- Use the exact wording of skills and job titles from the job description when the candidate genuinely has them.
- Avoid clichés ("team player", "results-driven", "hard-working") and filler.
- Match the requested English variant (US, UK or Canadian spelling).
- Output only the requested text, with no preamble, headings, quotes or markdown unless asked.`;

type Input = Record<string, string>;

export function buildPrompt(task: AiTask, i: Input): { prompt: string; maxTokens: number } {
  const ctx = [
    i.targetRole && `Target role: ${i.targetRole}`,
    i.company && `Company: ${i.company}`,
    i.region && `Region / CV standard: ${i.region}`,
    i.locale && `English variant: ${i.locale}`,
    i.jobDescription && `<job_description>\n${i.jobDescription}\n</job_description>`,
    i.cv && `<candidate_cv>\n${i.cv}\n</candidate_cv>`,
  ]
    .filter(Boolean)
    .join('\n');
  switch (task) {
    case 'improve-bullets':
      return {
        maxTokens: 2000,
        prompt: `${ctx}\n\nRole being described: ${i.roleTitle ?? ''}${i.current === 'true' ? ' (current role — use present tense)' : ' (past role — use past tense)'}\n\n<bullets>\n${i.text}\n</bullets>\n\nRewrite these CV bullet points to be achievement-focused, quantified (placeholders where numbers are missing) and keyword-aligned. Keep the same facts and roughly the same number of bullets. Return one bullet per line, with no bullet symbols.`,
      };
    case 'summary':
      return {
        maxTokens: 1000,
        prompt: `${ctx}\n\n${i.text ? `Current summary:\n${i.text}\n\n` : ''}Write a professional summary for the top of this CV: 3–4 sentences, 45–90 words. Include the target job title, years of experience if known, 2–3 core specialisms using job-ad keywords, and one headline achievement from the CV. Return only the summary paragraph.`,
      };
    case 'tailor':
      return {
        maxTokens: 2500,
        prompt: `${ctx}\n\nCompare the CV with the job description and give the candidate a concise tailoring plan in plain text with these sections, each a short list starting with "- ":\nMISSING KEYWORDS (only ones the CV suggests they could honestly claim)\nSUMMARY REWRITE (one rewritten summary)\nBULLETS TO STRENGTHEN (quote the original, then the improved version)\nSECTIONS TO ADD OR REORDER\nKeep it under 350 words.`,
      };
    case 'letter':
      return {
        maxTokens: 3000,
        prompt: `${ctx}\n\nDocument type: ${i.kind}\nStructure to follow (one paragraph per item):\n${i.structure}\n\n${i.text ? `Current draft:\n${i.text}\n\n` : ''}Write the ${i.kind === 'sop' ? 'statement of purpose' : i.kind === 'motivation' ? 'motivation letter' : 'cover letter'} body only (no address block, salutation or sign-off), ${i.words ? `about ${i.words} words` : 'under 380 words'}, in the candidate's voice (first person is fine for letters). Be specific to the company/programme, use concrete evidence from the CV, and keep [bracketed placeholders] where facts are unknown. Separate paragraphs with a blank line${i.headings === 'true' ? ' and start each paragraph with its heading on its own line followed by a colon' : ''}.`,
      };
    case 'linkedin-about':
      return {
        maxTokens: 1500,
        prompt: `${ctx}\n\nWrite a LinkedIn "About" section (200–300 words, first person, warm but professional): a hook line, what the candidate does and for whom, 3 proof points as lines starting with "▸ ", a "Skills:" line of keywords separated by " · ", and a short call to action.`,
      };
    case 'linkedin-headline':
      return {
        maxTokens: 600,
        prompt: `${ctx}\n\nWrite 5 alternative LinkedIn headlines (each under 220 characters) that are keyword-rich for recruiter search. Use formats like "Role | Specialism | Proof". One per line, no numbering.`,
      };
    case 'rewrite-text': {
      // One named change to one field, asked for by someone who has read it.
      // Expanding is the dangerous one: told to make something longer, a model
      // will invent an employer or a number unless it is given the rest of the
      // CV to draw on and told plainly that it may use nothing else.
      const how: Record<string, string> = {
        shorten: 'Say the same thing in fewer words. Cut repetition, filler and anything the rest of the CV already says. Drop no fact that matters.',
        expand: 'Give it more depth, using ONLY what the CV above already contains — other roles, skills, results. Invent nothing: no employer, date, title, technology or number that is not already there. Where a number would make it land and none is given, write a placeholder such as [X%].',
        rephrase: 'Say it differently, at about the same length. Keep every fact and the same emphasis.',
        impact: 'Lead with outcomes rather than duties: what changed, for whom, by how much. Keep every fact, and use a placeholder such as [X%] where a number is missing.',
        formal: 'Raise the register: measured, conservative wording for law, finance or the public sector. No contractions, no slang, no exclamation.',
        plain: 'Make it plainer: shorter sentences, everyday words, no jargon a non-specialist would miss. Keep every fact.',
        custom: i.instruction ?? '',
      };
      const target = i.targetWords && Number(i.targetWords) > 0 ? `\nAim for about ${i.targetWords} words.` : '';
      return {
        maxTokens: 1500,
        prompt: `${ctx}\n\n${i.field ? `This is the ${i.field} of a CV.\n` : ''}<text>\n${i.text}\n</text>\n\n${how[i.action ?? 'rephrase'] ?? how.rephrase}${target}\n\nRules that hold whatever was asked:\n- Keep every fact. Never change or add an employer, institution, date, title, number or technology.\n- Keep the implied first person of a CV (no "I", no "my").\n${i.shape === 'bullets' ? '- Return one bullet per line, with no bullet characters.' : '- Return prose, with no heading and no bullet points.'}\n\nReturn only the rewritten text.`,
      };
    }
    case 'optimize-unit':
      // One piece of writing from anywhere in the CV. The facts around it are
      // given as context and marked as not to be changed, because a model that
      // improves a date or an employer has broken the CV, not improved it.
      return {
        maxTokens: 1500,
        prompt: `${ctx}\n\nSection: ${i.section ?? ''}\n${i.context ? `This writing belongs to: ${i.context}${i.current === 'true' ? ' (current — present tense)' : i.current === 'false' ? ' (finished — past tense)' : ''}\n` : ''}\n<text>\n${i.text}\n</text>\n\nRewrite this so it reads as strongly as the rest of a professional CV: concrete, specific, free of clichés and filler, and aligned with the target role's language where the candidate honestly matches it.\n\nHard rules:\n- Keep every fact. Do not change or add an employer, institution, date, title, number or technology.\n- Where a number would make it land and none is given, leave a placeholder such as [X%] for the candidate to fill in.\n- Keep roughly the same length; never pad.\n- If it is already strong, return it unchanged rather than rewriting for the sake of it.\n${i.shape === 'bullets' ? '- Return one bullet per line, with no bullet characters, keeping roughly the same number of bullets.' : '- Return a single paragraph with no heading.'}\n\nReturn only the rewritten text.`,
      };
    case 'proofread':
      return {
        maxTokens: 3000,
        prompt: `${i.locale ? `English variant: ${i.locale}\n` : ''}<text>\n${i.text}\n</text>\n\nCorrect spelling, grammar and punctuation, and lightly improve clarity, without changing the meaning, facts or line structure. Return only the corrected text.`,
      };
  }
}
