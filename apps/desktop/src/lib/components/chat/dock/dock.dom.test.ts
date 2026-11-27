// The dock's one place (docs/design/redesign/chat.md 2.13, H6): a card that comes while the user types
// waits for a pause before it takes the composer's place, takes the focus only from the composer or
// from nowhere, and gives it back to the composer after the answer.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatEvent } from '$lib/chat/events';
import { cleanup, click, settle, show, trusted } from '$lib/components/ui/dom';
import { hiddenCard, permissionCard } from '$lib/dev/mocks/cards';
import { notConnected, runtime, useRuntime } from '$lib/runtime';
import type { Result, SessionEvent } from '$lib/runtime/types';
import { app, sessions } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { chat, project } from '$lib/testing';
import ChatDock from './ChatDock.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const before = runtime();
const wait = async (ms: number) => {
  await new Promise((done) => setTimeout(done, ms));
  await settle();
};
const card = () => document.querySelector<HTMLElement>('[data-decision]');
const composer = () => document.querySelector<HTMLElement>('[data-dock] textarea');

beforeEach(() => {
  useRuntime({
    ...notConnected,
    available: true,
    interactions: { open: vi.fn(async () => ok([])), answer: vi.fn(async () => ok(null)) },
  });
  app.projects = [project('p1', 'atlas')];
  app.sessions = [chat('s1', 'p1')];
});

afterEach(async () => {
  await cleanup();
  sessions.live.delete('s1');
  app.sessions = [];
  app.projects = [];
  useRuntime(before);
});

describe('a card and the composer', { timeout: 20_000 }, () => {
  it('waits for a pause in typing, takes the focus from the composer, and gives it back', async () => {
    const session = new LiveSession('s1');
    sessions.live.set('s1', session);
    const item = app.chat('s1');
    if (!item) throw new Error('no chat');
    show(SlotHarness, { component: ChatDock, props: { chat: item, session } });
    await settle();
    composer()?.focus();
    // The user types, and the card comes.
    sessions.editDraft('s1', 'half a sent');
    session.cards = [
      { request: permissionCard('s1', Date.now()), status: 'open', answeredWith: null, error: null },
    ];
    await wait(200);
    expect(card()).toBeNull();
    sessions.editDraft('s1', 'half a sentence');
    await wait(200);
    expect(card()).toBeNull();
    // A pause: the card takes the composer's place and the focus.
    await wait(1000);
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(card());
    await wait(750);
    await trusted('[data-card-allow]');
    // The answer went; the card leaves and the composer has the focus again, with the text.
    session.cards = session.cards.map((c) => ({ ...c, status: 'answered' as const }));
    await wait(50);
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(composer());
    expect(session.draft).toBe('half a sentence');
  });

  it('puts the focus on Deny of a card no key may approve', async () => {
    const session = new LiveSession('s1');
    sessions.live.set('s1', session);
    const item = app.chat('s1');
    if (!item) throw new Error('no chat');
    show(SlotHarness, { component: ChatDock, props: { chat: item, session } });
    await settle();
    (document.activeElement as HTMLElement | null)?.blur();
    session.cards = [
      { request: hiddenCard('s1', Date.now()), status: 'open', answeredWith: null, error: null },
    ];
    await wait(100);
    // The frame first; Deny once it takes a press.
    expect(document.activeElement).toBe(card());
    await wait(750);
    expect(document.activeElement?.hasAttribute('data-card-deny')).toBe(true);
  });

  it('leaves the focus where it was outside the dock', async () => {
    const session = new LiveSession('s1');
    sessions.live.set('s1', session);
    const item = app.chat('s1');
    if (!item) throw new Error('no chat');
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    show(SlotHarness, { component: ChatDock, props: { chat: item, session } });
    await settle();
    elsewhere.focus();
    session.cards = [
      { request: permissionCard('s1', Date.now()), status: 'open', answeredWith: null, error: null },
    ];
    await wait(100);
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it('gives the composer the focus after a card that was clicked, wherever the focus was when it came', async () => {
    const session = new LiveSession('s1');
    sessions.live.set('s1', session);
    const item = app.chat('s1');
    if (!item) throw new Error('no chat');
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    show(SlotHarness, { component: ChatDock, props: { chat: item, session } });
    await settle();
    elsewhere.focus();
    session.cards = [
      { request: permissionCard('s1', Date.now()), status: 'open', answeredWith: null, error: null },
    ];
    await wait(100);
    expect(document.activeElement).toBe(elsewhere);
    // The mouse presses Allow once (its press takes the focus); the answer goes, the card leaves.
    await wait(750);
    await click('[data-card-allow]');
    expect(document.activeElement?.hasAttribute('data-card-allow')).toBe(true);
    session.cards = session.cards.map((c) => ({ ...c, status: 'answered' as const }));
    await wait(50);
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(composer());
    elsewhere.remove();
  });

  it('leaves the focus where the user put it while the card was there', async () => {
    const session = new LiveSession('s1');
    sessions.live.set('s1', session);
    const item = app.chat('s1');
    if (!item) throw new Error('no chat');
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    show(SlotHarness, { component: ChatDock, props: { chat: item, session } });
    await settle();
    (document.activeElement as HTMLElement | null)?.blur();
    session.cards = [
      { request: permissionCard('s1', Date.now()), status: 'open', answeredWith: null, error: null },
    ];
    await wait(100);
    expect(document.activeElement).toBe(card());
    // The user goes on elsewhere; the card is answered from another place (the Inbox's chat).
    elsewhere.focus();
    session.cards = session.cards.map((c) => ({ ...c, status: 'answered' as const }));
    await wait(50);
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });
});

/**
 * The webview (Chromium) fires `blur` and `focusout` on the focused element while it is taken out of
 * the page, still connected; happy-dom fires none. Until `restore()`, removals here do it too.
 */
function blurOnRemove(): { restore: () => void } {
  const remove = Element.prototype.remove;
  Element.prototype.remove = function (this: Element) {
    const at = document.activeElement;
    if (at instanceof HTMLElement && at !== document.body && this.contains(at)) {
      at.dispatchEvent(new FocusEvent('blur'));
      at.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    }
    remove.call(this);
  };
  return { restore: () => (Element.prototype.remove = remove) };
}

describe('Stop', () => {
  it.each([
    ['without a blur', false],
    ['with the blur the webview fires', true],
  ])('gives its focus to the box when it goes with the turn it stopped (%s)', async (_, blurs) => {
    const removal = blurs ? blurOnRemove() : null;
    try {
      const session = new LiveSession('s1', (run) => run());
      sessions.live.set('s1', session);
      session.running = true;
      session.state = 'working';
      const item = app.chat('s1');
      if (!item) throw new Error('no chat');
      show(SlotHarness, { component: ChatDock, props: { chat: item, session } });
      await settle();
      const stop = document.querySelector<HTMLElement>('[data-stop]');
      if (!stop) throw new Error('no Stop');
      stop.focus();
      // The turn ended: Stop leaves, and the keys do not fall to the page.
      session.state = 'idle';
      await wait(50);
      expect(document.querySelector('[data-stop]')).toBeNull();
      expect(document.activeElement).toBe(composer());
    } finally {
      removal?.restore();
    }
  });
});

describe('the queue (2.11)', () => {
  const prompt = (seq: number, text: string, itemId: string, queued: boolean) =>
    chatEvent({
      seq,
      ts: seq * 1000,
      sessionId: 's1',
      turnId: null,
      itemId,
      kind: { type: 'other', value: 'userPrompt' } as SessionEvent['kind'],
      payload: { text, attachments: [], queued },
      source: 'app',
      raw: null,
    });

  it('gives a queued message its buttons once the runtime confirmed it', async () => {
    const session = new LiveSession('s1', (run) => run());
    sessions.live.set('s1', session);
    session.running = true;
    session.state = 'working';
    const item = app.chat('s1');
    if (!item) throw new Error('no chat');
    const first = prompt(1, 'go on', 'u1', false);
    if (first) session.timeline.apply([first]);
    show(SlotHarness, { component: ChatDock, props: { chat: item, session } });
    // Sent while the turn runs: the row shows at once and waits for the runtime.
    session.timeline.addLocal('and then this', [], Date.now(), true);
    await settle();
    const row = () => document.querySelector('[data-queue-row]');
    expect(row()?.textContent).toContain('and then this');
    expect(row()?.querySelector('[data-queue-edit]')).toBeNull();
    // Its `userPrompt` came: Send now, Edit and Remove act on it.
    const confirmed = prompt(2, 'and then this', 'u2', true);
    if (confirmed) session.timeline.apply([confirmed]);
    await settle();
    expect(row()?.querySelector('[data-queue-send]')).not.toBeNull();
    expect(row()?.querySelector('[data-queue-edit]')).not.toBeNull();
    expect(row()?.querySelector('[data-queue-remove]')).not.toBeNull();
  });
});
