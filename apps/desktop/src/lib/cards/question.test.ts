// A question card's model (docs/design/redesign/chat.md 2.18): the questions, the choices and the
// user's own words, which go with Answer like any choice; a skipped question is left out.

import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import {
  answerValues,
  chosen,
  digitChoice,
  emptyDraft,
  isAnswered,
  pickChoice,
  questionsOf,
  toggleOwn,
  typeOwn,
} from './question';

const own = { type: 'string', minLength: 1, maxLength: 20 };
const labels = (...l: string[]) => ({ anyOf: [{ type: 'string', enum: l }, own] });
const form: Value = {
  type: 'object',
  properties: {
    q0: {
      ...labels('Red', 'Blue'),
      title: 'Which color?',
      description: 'Color',
      'x-optionDescriptions': ['Bold', 'Calm'],
    },
    q1: { type: 'array', items: labels('S', 'M', 'L'), title: 'Which sizes?' },
    q2: { type: 'string', enum: ['Yes', 'No'], title: 'Ship it?' },
  },
  additionalProperties: false,
};
const [color, sizes, ship] = questionsOf({ form });
if (!color || !sizes || !ship) throw new Error('three questions');

describe('the questions', () => {
  it('come from the form in its order, with their header, choices and own words', () => {
    expect(questionsOf({ form }).map((q) => [q.key, q.text, q.header, q.multi, q.own])).toEqual([
      ['q0', 'Which color?', 'Color', false, true],
      ['q1', 'Which sizes?', null, true, true],
      ['q2', 'Ship it?', null, false, false],
    ]);
    expect(color.choices.map((c) => [c.label, c.description])).toEqual([
      ['Red', 'Bold'],
      ['Blue', 'Calm'],
    ]);
    expect(questionsOf({ form: null })).toEqual([]);
  });
});

describe('answers', () => {
  it('take one choice, or several, and the user’s own words like any choice', () => {
    let d = pickChoice(color, emptyDraft(), 'Red');
    expect(chosen(color, d)).toEqual(['Red']);
    // Typing chooses "Something else" and drops the single choice.
    d = typeOwn(color, d, 'Teal');
    expect(d).toMatchObject({ ownOn: true, picked: [] });
    expect(chosen(color, d)).toEqual(['Teal']);
    // Picking a label again leaves the own words but does not send them.
    d = pickChoice(color, d, 'Blue');
    expect(chosen(color, d)).toEqual(['Blue']);
    expect(d.own).toBe('Teal');
    // Several: the own words join the picked ones.
    let m = pickChoice(sizes, emptyDraft(), 'S');
    m = pickChoice(sizes, m, 'L');
    m = typeOwn(sizes, m, 'XL');
    expect(chosen(sizes, m)).toEqual(['S', 'L', 'XL']);
    m = pickChoice(sizes, m, 'S');
    expect(chosen(sizes, m)).toEqual(['L', 'XL']);
    m = toggleOwn(sizes, m);
    expect(chosen(sizes, m)).toEqual(['L']);
  });

  it('count blank or too long own words as no answer', () => {
    expect(isAnswered(color, typeOwn(color, emptyDraft(), '   '))).toBe(false);
    expect(isAnswered(color, typeOwn(color, emptyDraft(), 'x'.repeat(21)))).toBe(false);
    expect(isAnswered(color, typeOwn(color, emptyDraft(), 'x'.repeat(20)))).toBe(true);
    expect(isAnswered(ship, undefined)).toBe(false);
  });

  it('leave a skipped question out, and are none when nothing was answered', () => {
    const drafts = {
      q0: typeOwn(color, emptyDraft(), 'Teal'),
      q1: emptyDraft(),
      q2: pickChoice(ship, emptyDraft(), 'Yes'),
    };
    expect(answerValues([color, sizes, ship], drafts)).toEqual({ q0: 'Teal', q2: 'Yes' });
    expect(answerValues([color, sizes, ship], { q1: pickChoice(sizes, emptyDraft(), 'M') })).toEqual({
      q1: ['M'],
    });
    expect(answerValues([color, sizes, ship], {})).toBeNull();
  });

  it('take 1-9 for the choices, nothing else', () => {
    expect(digitChoice(color, '1')).toBe('Red');
    expect(digitChoice(color, '2')).toBe('Blue');
    expect(digitChoice(color, '3')).toBeNull();
    expect(digitChoice(color, '0')).toBeNull();
    expect(digitChoice(color, 'Enter')).toBeNull();
  });
});
