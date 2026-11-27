// A question card (docs/design/redesign/chat.md 2.18): the questions of a request one at a time, the
// choices the CLI offered and the user's own words, which go with Answer like any choice. A question
// left without an answer is skipped: the CLI gets only the answered ones, and when none is answered
// the card is declined. Pure: QuestionCard draws it; the answer leaves only on the user's click.

import type { Value } from '$lib/ipc/client';
import type { InteractionRequest } from '$lib/runtime/types';
import { formModel, type Choice } from './schemaForm';

export interface Question {
  /** The form's field (`q0`, `q1`, …). */
  key: string;
  /** The question itself. */
  text: string;
  /** Its short header ("Auth method"). */
  header: string | null;
  choices: readonly Choice[];
  /** Several may be chosen. */
  multi: boolean;
  /** It takes the user's own words beside the choices. */
  own: boolean;
  /** The longest own answer, in characters. */
  ownMax: number | null;
}

/** The questions of a question card, in its order; none for a form this build cannot show. */
export function questionsOf(request: Pick<InteractionRequest, 'form'>): Question[] {
  return formModel(request.form).fields.flatMap((f): Question[] => {
    if (f.kind !== 'choice' && f.kind !== 'multiChoice') return [];
    return [
      {
        key: f.key,
        text: f.title,
        header: f.description,
        choices: f.choices,
        multi: f.kind === 'multiChoice',
        own: f.freeText !== null,
        ownMax: f.freeText?.maxLength ?? null,
      },
    ];
  });
}

/** What the user chose for one question so far. */
export interface QuestionDraft {
  /** The chosen labels, in the order they were chosen (one at most for a single choice). */
  picked: string[];
  /** The own words, as typed. */
  own: string;
  /** "Something else" is the choice (single) or one of them (several). */
  ownOn: boolean;
}

export const emptyDraft = (): QuestionDraft => ({ picked: [], own: '', ownOn: false });

/** The own words count: they are chosen and not blank. */
function ownWords(q: Question, d: QuestionDraft): string | null {
  if (!q.own || !d.ownOn) return null;
  const text = d.own.trim();
  if (text === '') return null;
  return q.ownMax !== null && [...text].length > q.ownMax ? null : text;
}

/** The answers of one question: the chosen labels and the own words. */
export function chosen(q: Question, d: QuestionDraft | undefined): string[] {
  if (!d) return [];
  const labels = d.picked.filter((p) => q.choices.some((c) => c.value === p));
  const own = ownWords(q, d);
  if (!q.multi) return own !== null ? [own] : labels.slice(0, 1);
  return own !== null ? [...labels.filter((l) => l !== own), own] : labels;
}

export function isAnswered(q: Question, d: QuestionDraft | undefined): boolean {
  return chosen(q, d).length > 0;
}

/** Picks a choice: it replaces a single choice (and the own words), it toggles one of several. */
export function pickChoice(q: Question, d: QuestionDraft, value: string): QuestionDraft {
  if (!q.multi) return { ...d, picked: [value], ownOn: false };
  const on = d.picked.includes(value);
  return { ...d, picked: on ? d.picked.filter((p) => p !== value) : [...d.picked, value] };
}

/** Types into "Something else": typing chooses it (and drops a single choice). */
export function typeOwn(q: Question, d: QuestionDraft, text: string): QuestionDraft {
  const on = text.trim() !== '' || d.ownOn;
  return q.multi
    ? { ...d, own: text, ownOn: on }
    : { ...d, own: text, ownOn: on, picked: on ? [] : d.picked };
}

/** Turns "Something else" on or off by its own control. */
export function toggleOwn(q: Question, d: QuestionDraft): QuestionDraft {
  const ownOn = !d.ownOn;
  return q.multi ? { ...d, ownOn } : { ...d, ownOn, picked: ownOn ? [] : d.picked };
}

/**
 * The form values Answer sends: one value per answered question (a label or the own words; a
 * list where several may be chosen); a skipped question is left out. Null when none is answered:
 * then the card is declined.
 */
export function answerValues(
  questions: readonly Question[],
  drafts: Readonly<Record<string, QuestionDraft>>,
): Record<string, Value> | null {
  const out: Record<string, Value> = {};
  for (const q of questions) {
    const answers = chosen(q, drafts[q.key]);
    if (answers.length === 0) continue;
    out[q.key] = q.multi ? answers : (answers[0] ?? '');
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** The choice a digit key picks (1-9), or null. */
export function digitChoice(q: Question, key: string): string | null {
  if (!/^[1-9]$/u.test(key)) return null;
  return q.choices[Number(key) - 1]?.value ?? null;
}
