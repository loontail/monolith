// Elicitations from the chat's own channel (docs/design/permissions.md "The elicitation route"): the
// server's copy, the form in the server's order, and its confirmation of a URL request.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { chatEvent } from '$lib/chat/events';
import { cardHeadline, elicitationPayload } from '$lib/cards/model';
import { formModel } from '$lib/cards/schemaForm';
import InteractionCard from '$lib/components/cards/InteractionCard.svelte';
import { elicitationFormCard, elicitationUrlCard } from '$lib/dev/mocks/cards';
import type { InteractionRequest, SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { sessions } from '$lib/stores';
import { LiveSession, type CardEntry } from '$lib/stores/sessions.svelte';

describe('elicitation cards', () => {
  const NOW = 1_800_000_000_000;
  const entry = (request: InteractionRequest, extra: Partial<CardEntry> = {}): CardEntry => ({
    request,
    status: 'open',
    answeredWith: null,
    error: null,
    ...extra,
  });
  const html = (e: CardEntry) =>
    render(SlotHarness, { props: { component: InteractionCard, props: { entry: e } } }).body.replace(
      /<!--[^>]*-->/g,
      '',
    );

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
    expect(out).toContain('data-elicitation-description');
    const form = elicitationFormCard('s1', NOW);
    expect(formModel(form.form).fields.map((f) => f.key)).toEqual(['area', 'severity', 'title']);
    expect(formModel(form.form, elicitationPayload(form).propertyOrder).fields.map((f) => f.key)).toEqual([
      'title',
      'severity',
      'area',
    ]);
    const shown = html(entry(form));
    expect(shown.indexOf('Title')).toBeLessThan(shown.indexOf('Severity'));
    expect(shown.indexOf('Severity')).toBeLessThan(shown.indexOf('Area'));
    // A hook-route card keeps its own shape.
    expect(elicitationPayload({ title: 'srv', payload: { mcpServerName: 'srv' } }).route).toBe('hook');
  });

  it('an answered URL request waits for its server, then says it confirmed; completed closes', () => {
    const session = new LiveSession('s-elicit');
    sessions.live.set(session.id, session);
    const url = elicitationUrlCard(session.id, NOW);
    const answered = entry(url, { status: 'answered', answeredWith: 'open-url' });
    expect(html(answered)).toContain('Waiting for Issue Tracker to confirm');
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
    expect(html(answered)).toContain('Issue Tracker confirmed');
    expect(html(entry(url, { status: 'completed' }))).toContain('Completed in your browser');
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
