// What was asked and how it was answered, as the conversation keeps it (docs/design/redesign/chat.md
// 2.19): a question with its answers, a plan approved or not, a server's form, what lapsed; a
// permission's answer stands in its step, an open card is the dock's. Old chats without records
// still read.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import RecordRow from '$lib/components/chat/rows/RecordRow.svelte';
import { elicitationCard, permissionCard, planCard, questionCard } from '$lib/dev/mocks/cards';
import type { InteractionRequest } from '$lib/runtime/types';
import type { CardEntry } from '$lib/stores/cards.svelte';
import { recordOf, type CardRecord } from './records';

const NOW = 1_800_000_000_000;
const entry = (request: InteractionRequest, extra: Partial<CardEntry> = {}): CardEntry => ({
  request,
  status: 'answered',
  answeredWith: request.options[0]?.id ?? null,
  error: null,
  ...extra,
});
const textOf = (record: CardRecord) =>
  render(RecordRow, { props: { record } })
    .body.replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<(?:"[^"]*"|[^>"])*>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

describe('records', () => {
  it('keep a question’s answers, the user’s own words and what was skipped', () => {
    const record = recordOf(
      entry(questionCard('s1', NOW), {
        record: {
          kind: 'question',
          answers: [
            { question: 'Which store?', chosen: [{ text: 'SQLite', own: false }] },
            { question: 'Anything else?', chosen: [{ text: 'Keep it small', own: true }] },
            { question: 'Tests?', chosen: [] },
          ],
          skipped: false,
          note: null,
        },
      }),
    );
    expect(record).toEqual({
      kind: 'question',
      rows: [
        { question: 'Which store?', answer: 'SQLite' },
        { question: 'Anything else?', answer: 'Keep it small' },
        { question: 'Tests?', answer: null },
      ],
    });
    if (!record) throw new Error('no record');
    expect(textOf(record)).toBe('Which store? SQLite Anything else? Keep it small Tests? Skipped');
  });

  it('say whether a plan was approved, with what to change when it was not', () => {
    const plan = planCard('s1', NOW);
    const approved = recordOf(
      entry(plan, { record: { kind: 'plan', approved: true, mode: 'acceptEdits', note: null } }),
    );
    expect(approved).toEqual({ kind: 'plan', approved: true, note: null });
    if (!approved) throw new Error('no record');
    expect(textOf(approved)).toBe('Plan approved');
    const kept = recordOf(
      entry(plan, { record: { kind: 'plan', approved: false, mode: null, note: 'Split the second step' } }),
    );
    expect(kept).toEqual({ kind: 'plan', approved: false, note: 'Split the second step' });
    if (!kept) throw new Error('no record');
    expect(textOf(kept)).toBe('Kept planning What to change Split the second step');
  });

  it('name the server of a form, whether it was answered, declined or confirmed', () => {
    const form = elicitationCard('s1', NOW);
    const server = recordOf(entry(form));
    expect(server?.kind).toBe('elicitation');
    const name = server?.kind === 'elicitation' ? server.server : '';
    expect(name).not.toBe('');
    expect(
      recordOf(entry(form, { record: { kind: 'elicitation', outcome: 'declined', server: name } })),
    ).toEqual({ kind: 'elicitation', outcome: 'declined', server: name });
    expect(recordOf(entry(form, { status: 'completed' }))).toEqual({
      kind: 'elicitation',
      outcome: 'confirmed',
      server: name,
    });
    expect(recordOf(entry(form), true)).toMatchObject({ outcome: 'confirmed' });
  });

  it('say what lapsed, and leave open cards and permissions out', () => {
    const question = questionCard('s1', NOW);
    expect(recordOf(entry(question, { status: 'expired' }))).toMatchObject({
      kind: 'lapsed',
      how: 'expired',
    });
    const withdrawn = recordOf(entry(question, { status: 'sessionEnded' }));
    expect(withdrawn).toMatchObject({ kind: 'lapsed', how: 'withdrawn' });
    if (!withdrawn) throw new Error('no record');
    expect(textOf(withdrawn)).toContain('Withdrawn');
    expect(recordOf(entry(question, { status: 'open' }))).toBeNull();
    expect(recordOf(entry(question, { status: 'sending' }))).toBeNull();
    expect(recordOf(entry(permissionCard('s1', NOW)))).toBeNull();
  });

  it('read old chats, whose answers carry no record', () => {
    expect(recordOf(entry(questionCard('s1', NOW)))).toMatchObject({ kind: 'answered' });
    const plan = planCard('s1', NOW);
    const deny = plan.options.find((o) => o.kind === 'deny')?.id ?? null;
    expect(recordOf(entry(plan))).toMatchObject({ kind: 'plan', approved: true });
    expect(recordOf(entry(plan, { answeredWith: deny }))).toMatchObject({ kind: 'plan', approved: false });
  });
});
