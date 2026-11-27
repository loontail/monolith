// Elicitations from the chat's own channel (docs/design/redesign/chat.md 2.18): the server's copy,
// the form in the server's order, and its confirmation of an opened page in the transcript.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { chatEvent } from '$lib/chat/events';
import { recordOf } from '$lib/chat/records';
import { cardHeadline, elicitationPayload } from '$lib/cards/model';
import { formModel } from '$lib/cards/schemaForm';
import ElicitationCard from '$lib/components/cards/ElicitationCard.svelte';
import { elicitationFormCard, elicitationUrlCard } from '$lib/dev/mocks/cards';
import { Gate } from '$lib/gate.svelte';
import type { InteractionRequest, SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { sessions } from '$lib/stores';
import { LiveSession, type CardEntry } from '$lib/stores/sessions.svelte';

describe('a server’s form (chat.md 2.18)', () => {
  const NOW = 1_800_000_000_000;
  const entry = (request: InteractionRequest, extra: Partial<CardEntry> = {}): CardEntry => ({
    request,
    status: 'open',
    answeredWith: null,
    error: null,
    ...extra,
  });
  const html = (e: CardEntry) =>
    render(SlotHarness, {
      props: { component: ElicitationCard, props: { entry: e, gate: new Gate(0) } },
    }).body.replace(/<!--[^>]*-->/g, '');

  it('shows the server’s display copy and the form in the server’s order', () => {
    const url = elicitationUrlCard('s1', NOW);
    const p = elicitationPayload(url);
    expect(p).toMatchObject({
      route: 'elicitation',
      displayTitle: 'Connect your tracker account',
      displayName: 'Issue Tracker',
      elicitationId: 'mr-elicit-url-elicitation',
    });
    expect(cardHeadline(url)).toBe('Connect your tracker account');
    const out = html(entry(url));
    expect(out).toContain('Connect your tracker account');
    expect(out).toContain('https://tracker.example.com/');
    expect(out).toContain('Open');
    expect(out).toContain('Decline');
    const form = elicitationFormCard('s1', NOW);
    expect(formModel(form.form).fields.map((f) => f.key)).toEqual(['area', 'severity', 'title']);
    expect(formModel(form.form, elicitationPayload(form).propertyOrder).fields.map((f) => f.key)).toEqual([
      'title',
      'severity',
      'area',
    ]);
    const shown = html(entry(form));
    expect(shown.indexOf('data-field="title"')).toBeLessThan(shown.indexOf('data-field="severity"'));
    expect(shown.indexOf('data-field="severity"')).toBeLessThan(shown.indexOf('data-field="area"'));
    expect(shown).toContain('Submit');
    // A hook-route card keeps its own shape.
    expect(elicitationPayload({ title: 'srv', payload: { mcpServerName: 'srv' } }).route).toBe('hook');
  });

  it('an opened page waits for its server in the transcript, then says it confirmed', () => {
    const session = new LiveSession('s-elicit');
    sessions.live.set(session.id, session);
    const url = elicitationUrlCard(session.id, NOW);
    const answered = entry(url, { status: 'answered', answeredWith: 'open-url' });
    expect(recordOf(answered, false, true)).toEqual({
      kind: 'elicitation',
      outcome: 'waiting',
      server: 'issue-tracker',
    });
    const raw: SessionEvent = {
      seq: 1,
      ts: 1,
      sessionId: session.id,
      turnId: null,
      itemId: null,
      kind: { type: 'other', value: 'elicitationCompleted' } as SessionEvent['kind'],
      payload: { mcpServerName: 'issue-tracker', elicitationId: 'mr-elicit-url-elicitation' },
      source: 'app',
      raw: null,
    };
    const ev = chatEvent(raw);
    expect(ev).toMatchObject({ type: 'elicitationCompleted', elicitationId: 'mr-elicit-url-elicitation' });
    if (ev) sessions.cards.onEvent(session, ev);
    expect(session.parts.cards.completed.has('mr-elicit-url-elicitation')).toBe(true);
    expect(recordOf(answered, true, true)).toMatchObject({ outcome: 'confirmed' });
    // After the run, an opened page that was never confirmed was answered.
    expect(recordOf(answered, false, false)).toMatchObject({ outcome: 'answered' });
    // An open card the server confirmed closes as `completed`.
    const open = elicitationUrlCard(session.id, NOW, 'mr-open');
    sessions.cards.onEvent(session, { seq: 2, ts: 2, itemId: null, type: 'cardOpened', request: open });
    sessions.cards.onEvent(session, {
      seq: 3,
      ts: 3,
      itemId: null,
      type: 'cardClosed',
      requestId: open.id,
      reason: 'completed',
    });
    expect(session.cards.find((c) => c.request.id === open.id)?.status).toBe('completed');
    sessions.live.delete(session.id);
  });
});
