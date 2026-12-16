/**
 * Quick rewrites of one piece of text: shorter, longer, plainer.
 *
 * Distinct from `optimize.ts`, which sweeps a whole CV and asks Claude to
 * improve each piece on its own judgement. These are the opposite: the admin
 * has read the text, knows what is wrong with it, and wants one specific
 * change — usually that the summary is three lines too long, or two too short.
 *
 * Expanding is the one that needs care. A model told to make something longer
 * will invent an employer or a number if nothing stops it, so the prompt gives
 * it the rest of the CV to draw on and forbids anything that is not already
 * there. Everything in this file is pure, so the length maths and the
 * catalogue can be read and tested without a network.
 */

export type TextActionId = 'shorten' | 'expand' | 'rephrase' | 'impact' | 'formal' | 'plain' | 'custom';

export type TextAction = {
  id: TextActionId;
  /** On the button. */
  label: string;
  /** What it will do, in the tooltip. */
  hint: string;
  /** Shown without opening "More": the two that are asked for most. */
  primary: boolean;
};

export const TEXT_ACTIONS: TextAction[] = [
  { id: 'shorten', label: 'Summarize', hint: 'Say the same thing in fewer words.', primary: true },
  { id: 'expand', label: 'Expand', hint: 'More depth, drawn only from what the CV already says.', primary: true },
  { id: 'rephrase', label: 'Rephrase', hint: 'Same length, fresher wording.', primary: true },
  { id: 'impact', label: 'Stronger impact', hint: 'Lead with outcomes, with placeholders where a number is missing.', primary: false },
  { id: 'formal', label: 'More formal', hint: 'A more conservative register, for law, finance and the public sector.', primary: false },
  { id: 'plain', label: 'Plainer', hint: 'Shorter sentences and everyday words.', primary: false },
  { id: 'custom', label: 'Tell Claude…', hint: 'Say in your own words what to change.', primary: false },
];

export const actionById = (id: TextActionId) => TEXT_ACTIONS.find((a) => a.id === id)!;

export const wordsIn = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);

/**
 * Roughly how long the answer should be, so "shorter" and "longer" are a
 * predictable amount shorter and longer rather than whatever the model felt
 * like. Only the two length actions have a target; the rest keep their length.
 *
 * The floor and ceiling stop a one-line field being summarized into nothing,
 * or a long one being doubled until it no longer fits the page.
 */
export function targetWords(action: TextActionId, current: number): number | null {
  if (current <= 0) return null;
  if (action === 'shorten') return Math.max(20, Math.round(current * 0.6));
  if (action === 'expand') return Math.min(Math.max(current + 25, Math.round(current * 1.5)), 160);
  return null;
}

/** What the admin typed, trimmed and capped so it cannot become a prompt of its own. */
export const cleanInstruction = (raw: string) => raw.trim().replace(/\s+/g, ' ').slice(0, 300);

/** True when this action is ready to run. Only a custom one needs anything typed. */
export const canRun = (action: TextActionId, text: string, instruction: string) =>
  wordsIn(text) > 0 && (action !== 'custom' || cleanInstruction(instruction).length > 0);
