// Another chat picked: the chat's column and the Agents and Context panels keep the chat that shows,
// as it was, while the other's stored events are read and its cards are known, and then show the
// other in one step, all in the same frame, a frame after the click at the soonest. The head names
// the other at once; the chat that stands in for it stays as it was, only inert; a chat kept off
// screen stands in for none.

import { flushSync, type Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { permissionCard } from '$lib/dev/mocks/cards';
import { CHAT } from '$lib/dev/mocks/reference';
import type { Value } from '$lib/ipc/client';
import type { TabRef } from '$lib/layout/strip';
import { runtime, useRuntime } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { InteractionRequest, SessionEvent } from '$lib/runtime/types';
import { app, sessions } from '$lib/stores';
import { ANSWER_WAIT_MS } from '$lib/stores/cards.svelte';
import AgentsOf from '../agents/AgentsPanel.svelte';
import StopAllOf from '../agents/AgentsStopAll.svelte';
import ContextOf from '../context/ContextView.svelte';
import type { PanelContext } from '../shell/registry';
import TabOf from '../shell/views/ChatTab.svelte';
import { $ as one, all, cleanup, settle, show } from '@monolith/design-system/dom';
import { CARD_FIRST_MS } from './shown.svelte';

type View = Component<Record<string, unknown>>;
const ChatTab = TabOf as unknown as View;
const AgentsPanel = AgentsOf as unknown as View;
const ContextView = ContextOf as unknown as View;
const AgentsStopAll = StopAllOf as unknown as View;

/** A chat's stored events wait until `open` lets them through, as from a busy disk. */
function gate() {
  const now = runtime();
  const waiting: (() => void)[] = [];
  let shut = true;
  const attachEvents: Runtime['sessions']['attachEvents'] = async (...args) => {
    if (shut) await new Promise<void>((done) => waiting.push(done));
    return now.sessions.attachEvents(...args);
  };
  useRuntime({ ...now, sessions: { ...now.sessions, attachEvents } });
  return {
    get waiting() {
      return waiting.length;
    },
    async open() {
      shut = false;
      for (const done of waiting.splice(0)) done();
      await settle();
    },
  };
}

/**
 * Chat `id`'s stored events come in two parts, as a long chat's do: the first opens `card`, the second
 * (once `more` lets it through) closes it and ends the read.
 */
function twoParts(id: string, card: InteractionRequest) {
  const now = runtime();
  let more = () => {};
  const later = new Promise<void>((done) => (more = done));
  const event = (seq: number, kind: string, payload: Record<string, Value>): SessionEvent => ({
    seq,
    ts: Date.now(),
    sessionId: id,
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  });
  const attachEvents: Runtime['sessions']['attachEvents'] = async (sessionId, after, onEvents) => {
    if (sessionId !== id) return now.sessions.attachEvents(sessionId, after, onEvents);
    const parts: SessionEvent[][] = [];
    let through = false;
    const result = await now.sessions.attachEvents(sessionId, after, (batch) =>
      through ? onEvents(batch) : void parts.push(batch),
    );
    const [stored = [], ...rest] = parts;
    const last = stored.at(-1)?.seq ?? after;
    onEvents([...stored, event(last + 1, 'interactionOpened', { request: card as unknown as Value })]);
    await later;
    onEvents([event(last + 2, 'interactionClosed', { requestId: card.id, reason: 'completed' })]);
    for (const batch of rest) onEvents(batch);
    through = true;
    return result;
  };
  useRuntime({ ...now, sessions: { ...now.sessions, attachEvents } });
  return { more };
}

/** The views' own waits: not the spinner in place of what showed past the moment. */
const loaders = () => all('[data-state-view="loading"]:not([data-steady-late])').length;
const tab = (chatId: string): TabRef => ({ id: 'chat', kind: 'chat', title: '', projectId: null, chatId });

/** The chats of the window, by id. */
function item(id: string) {
  const found = app.chat(id);
  if (!found) throw new Error(`no chat ${id}`);
  return found;
}

/** Shows `id` and waits until its events were read. */
async function read(id: string): Promise<void> {
  await sessions.open(id);
  await settle();
}

beforeEach(async () => {
  await installDevMocks('ref');
  await app.load();
  // Each test reads its chats itself.
  for (const id of [...sessions.live.keys()]) sessions.forget(id);
});
afterEach(cleanup);

describe('another chat', () => {
  it('leaves the chat that shows in its column for a moment, then a spinner, until it is read', async () => {
    await read(CHAT.done);
    const props = $state({ tab: tab(CHAT.done), visible: true });
    show(ChatTab, props);
    await settle();
    expect(all('[data-chat-view]').map((v) => v.dataset.chatView)).toEqual([CHAT.done]);
    const view = one('[data-chat-view]');
    const slow = gate();
    props.tab = tab(CHAT.sketch);
    await settle();
    expect(slow.waiting).toBe(1);
    expect([all('[data-chat-view]').map((v) => v.dataset.chatView), loaders()]).toEqual([[CHAT.done], 0]);
    expect(one('[data-chat-view]')).toBe(view);
    expect(one('[data-chat-tab]').dataset.steady).toBe('pending');
    // Nothing typed or clicked goes to the chat the user has left.
    expect(view.inert).toBe(true);
    // Past the moment it gives way, laid out still where it stands, unseen, to a spinner.
    await vi.waitFor(() => expect(all('[data-chat-tab] > [data-steady-late]')).toHaveLength(1));
    expect([one('[data-chat-view]'), one('[data-chat-tab]').classList.contains('give-way')]).toEqual([
      view,
      true,
    ]);
    await slow.open();
    expect(all('[data-chat-view]').map((v) => v.dataset.chatView)).toEqual([CHAT.sketch]);
    expect(one('[data-chat-tab]').dataset.steady).toBe('ready');
    expect([one('[data-chat-view]').inert, one('[data-chat-tab]').classList.contains('give-way')]).toEqual([
      false,
      false,
    ]);
    // A chat read before shows at once.
    props.tab = tab(CHAT.done);
    await settle();
    expect(all('[data-chat-view]').map((v) => v.dataset.chatView)).toEqual([CHAT.done]);
  });

  it('names the asked chat in its head at once, and leaves the one that stands in for it as it was', async () => {
    await read(CHAT.done);
    const props = $state({ tab: tab(CHAT.done), visible: true });
    show(ChatTab, props);
    await settle();
    const view = one('[data-chat-view]');
    const look = view.getAttribute('class');
    const slow = gate();
    props.tab = tab(CHAT.sketch);
    flushSync();
    // The head is the tab's chat at once; the column stays.
    expect([one('[data-chat-head]').dataset.chatHead, one('[data-chat-view]').dataset.chatView]).toEqual([
      CHAT.sketch,
      CHAT.done,
    ]);
    // However long the other takes, the chat that stays looks as it did: held, not dimmed.
    await new Promise((done) => setTimeout(done, 300));
    await settle();
    expect([one('[data-chat-held]'), view.getAttribute('class'), view.style.opacity]).toEqual([
      view,
      look,
      '',
    ]);
    await slow.open();
    expect([one('[data-chat-view]').dataset.chatView, all('[data-chat-held]').length]).toEqual([
      CHAT.sketch,
      0,
    ]);
  });

  it('paints the click first: a chat read before comes a frame after it', async () => {
    await read(CHAT.done);
    await read(CHAT.sketch);
    const props = $state({ tab: tab(CHAT.done), visible: true });
    show(ChatTab, props);
    await settle();
    props.tab = tab(CHAT.sketch);
    flushSync();
    expect(one('[data-chat-view]').dataset.chatView).toBe(CHAT.done);
    await settle();
    expect(one('[data-chat-view]').dataset.chatView).toBe(CHAT.sketch);
  });

  it('shows nothing of the chat kept behind New chat for another: its wait, then the other whole', async () => {
    await read(CHAT.done);
    const props = $state({ tab: tab(CHAT.done), visible: false });
    show(ChatTab, props);
    await settle();
    const slow = gate();
    props.tab = tab(CHAT.sketch);
    props.visible = true;
    await settle();
    expect([all('[data-chat-view]').length, one('[data-chat-head]').dataset.chatHead, loaders()]).toEqual([
      0,
      CHAT.sketch,
      1,
    ]);
    await slow.open();
    expect([one('[data-chat-view]').dataset.chatView, loaders()]).toEqual([CHAT.sketch, 0]);
    // Back to New chat and to the chat it kept: that one, at once.
    props.visible = false;
    await settle();
    props.visible = true;
    flushSync();
    expect(one('[data-chat-view]').dataset.chatView).toBe(CHAT.sketch);
  });

  it('opens a chat that waits for the user straight onto its card, never its composer first', async () => {
    await read(CHAT.done);
    const props = $state({ tab: tab(CHAT.done), visible: true });
    show(ChatTab, props);
    await settle();
    // The runtime says which cards are open only when let through.
    const now = runtime();
    let answer = () => {};
    const open: Runtime['interactions']['open'] = async (...args) => {
      await new Promise<void>((done) => (answer = done));
      return now.interactions.open(...args);
    };
    useRuntime({ ...now, interactions: { ...now.interactions, open } });
    const seen: string[] = [];
    const watch = new MutationObserver(() => {
      const view = document.querySelector(`[data-chat-view="${CHAT.decide}"]`);
      const has = view?.querySelector('[data-dock] [data-decision]')
        ? 'card'
        : view?.querySelector('[data-composer]')
          ? 'composer'
          : null;
      if (has && seen.at(-1) !== has) seen.push(has);
    });
    watch.observe(document.body, { childList: true, subtree: true });
    try {
      props.tab = tab(CHAT.decide);
      await settle();
      // Its events are read; its cards are not known yet: the chat that showed stays.
      expect([sessions.get(CHAT.decide)?.loaded, one('[data-chat-view]').dataset.chatView]).toEqual([
        true,
        CHAT.done,
      ]);
      answer();
      await settle();
      expect(one('[data-chat-view]').dataset.chatView).toBe(CHAT.decide);
      expect(seen).toEqual(['card']);
    } finally {
      watch.disconnect();
      useRuntime(now);
    }
  });

  it('shows a chat that waits for the user on its card once the runtime is late to say which are open', async () => {
    await read(CHAT.done);
    const props = $state({ tab: tab(CHAT.done), visible: true });
    show(ChatTab, props);
    await settle();
    const now = runtime();
    let answer = () => {};
    const open: Runtime['interactions']['open'] = async (...args) => {
      await new Promise<void>((done) => (answer = done));
      return now.interactions.open(...args);
    };
    useRuntime({ ...now, interactions: { ...now.interactions, open } });
    const seen: string[] = [];
    const watch = new MutationObserver(() => {
      const view = document.querySelector(`[data-chat-view="${CHAT.decide}"]`);
      const has = view?.querySelector('[data-dock] [data-decision]')
        ? 'card'
        : view?.querySelector('[data-composer]')
          ? 'composer'
          : null;
      if (has && seen.at(-1) !== has) seen.push(has);
    });
    watch.observe(document.body, { childList: true, subtree: true });
    try {
      props.tab = tab(CHAT.decide);
      await settle();
      expect(one('[data-chat-view]').dataset.chatView).toBe(CHAT.done);
      // Past its moment the chat comes with its card as its events left it; the answer keeps it.
      await new Promise((done) => setTimeout(done, ANSWER_WAIT_MS));
      await settle();
      expect([one('[data-chat-view]').dataset.chatView, sessions.get(CHAT.decide)?.cardsKnown]).toEqual([
        CHAT.decide,
        true,
      ]);
      answer();
      await settle();
      expect(seen).toEqual(['card']);
    } finally {
      watch.disconnect();
      useRuntime(now);
    }
  });

  it('shows a chat that waits on a card the window knows with its card, before its events are read', async () => {
    const seen: string[] = [];
    const watch = new MutationObserver(() => {
      const view = document.querySelector(`[data-chat-view="${CHAT.decide}"]`);
      const has = view?.querySelector('[data-dock] [data-decision]')
        ? 'card'
        : view?.querySelector('[data-composer]')
          ? 'composer'
          : null;
      if (has && seen.at(-1) !== has) seen.push(has);
    });
    // New chat on screen, the chat kept behind it (nothing held); then a chat on screen, held.
    for (const visible of [false, true]) {
      for (const id of [...sessions.live.keys()]) sessions.forget(id);
      seen.length = 0;
      await read(CHAT.done);
      // The window read which cards are open when it started.
      await sessions.refreshCards(null);
      expect(sessions.get(CHAT.decide)?.openCards.length).toBeGreaterThan(0);
      const props = $state({ tab: tab(CHAT.done), visible });
      show(ChatTab, props);
      await settle();
      const slow = gate();
      watch.observe(document.body, { childList: true, subtree: true });
      try {
        props.tab = tab(CHAT.decide);
        props.visible = true;
        // Not before it was asked `CARD_FIRST_MS` ago: looked at before any time passes, which a
        // loaded machine's settling would let pass.
        await Promise.resolve();
        flushSync();
        expect(all(`[data-chat-view="${CHAT.decide}"]`)).toHaveLength(0);
        await new Promise((done) => setTimeout(done, CARD_FIRST_MS));
        await settle();
        // Its card, its conversation still on its way.
        expect([one('[data-chat-view]').dataset.chatView, sessions.get(CHAT.decide)?.loaded]).toEqual([
          CHAT.decide,
          false,
        ]);
        expect([slow.waiting, all('[data-chat-held]').length, seen]).toEqual([1, 0, ['card']]);
        await slow.open();
        expect([sessions.get(CHAT.decide)?.loaded, seen]).toEqual([true, ['card']]);
      } finally {
        watch.disconnect();
        await cleanup();
      }
    }
  });

  it('waits for the whole read of a chat whose card only its read opened, which a later part closes', async () => {
    await read(CHAT.done);
    // The window read which cards are open when it started: none of this chat's.
    await sessions.refreshCards(null);
    expect(sessions.get(CHAT.sketch)?.openCards ?? []).toEqual([]);
    const props = $state({ tab: tab(CHAT.done), visible: true });
    show(ChatTab, props);
    await settle();
    const now = runtime();
    const read2 = twoParts(CHAT.sketch, { ...permissionCard(CHAT.sketch, Date.now()), id: 'replayed' });
    const seen: string[] = [];
    const watch = new MutationObserver(() => {
      const view = document.querySelector(`[data-chat-view="${CHAT.sketch}"]`);
      const has = view?.querySelector('[data-dock] [data-decision]')
        ? 'card'
        : view?.querySelector('[data-composer]')
          ? 'composer'
          : null;
      if (has && seen.at(-1) !== has) seen.push(has);
    });
    watch.observe(document.body, { childList: true, subtree: true });
    try {
      props.tab = tab(CHAT.sketch);
      await settle();
      // The first part of the read opened a card; past `CARD_FIRST_MS` the chat that showed stays.
      expect(sessions.get(CHAT.sketch)?.openCards.map((c) => c.request.id)).toEqual(['replayed']);
      await new Promise((done) => setTimeout(done, CARD_FIRST_MS));
      await settle();
      expect([one('[data-chat-view]').dataset.chatView, seen]).toEqual([CHAT.done, []]);
      // The rest of the read closes it: the chat comes whole, with its composer, never the card.
      read2.more();
      await settle();
      expect([one('[data-chat-view]').dataset.chatView, seen]).toEqual([CHAT.sketch, ['composer']]);
    } finally {
      watch.disconnect();
      useRuntime(now);
    }
  });

  it('turns the chat’s column and its Agents panel to another chat in the same frame', async () => {
    await read(CHAT.done);
    await read(CHAT.sketch);
    const props = $state({ tab: tab(CHAT.done), visible: true });
    const context = $state<PanelContext>({
      projectId: null,
      chat: item(CHAT.done),
      session: sessions.get(CHAT.done) ?? null,
    });
    show(ChatTab, props);
    show(AgentsPanel, { context });
    await settle();
    const now = () => [
      document.querySelector<HTMLElement>('[data-chat-view]')?.dataset.chatView,
      document.querySelector<HTMLElement>('[data-agents]')?.dataset.agents,
    ];
    expect(now()).toEqual([CHAT.done, CHAT.done]);
    // What each change of the page leaves on it.
    const seen: (string | undefined)[][] = [];
    const watch = new MutationObserver(() => seen.push(now()));
    watch.observe(document.body, { childList: true, subtree: true, attributes: true });
    try {
      for (const id of [CHAT.sketch, CHAT.done, CHAT.sketch]) {
        props.tab = tab(id);
        context.chat = item(id);
        context.session = sessions.get(id) ?? null;
        await settle();
        expect(now()).toEqual([id, id]);
      }
      expect(seen.filter(([chat, agents]) => chat !== agents)).toEqual([]);
    } finally {
      watch.disconnect();
    }
  });

  it('leaves the Agents and Context panels of the chat that shows until it is read', async () => {
    await read(CHAT.decide);
    const context = $state<PanelContext>({
      projectId: null,
      chat: item(CHAT.decide),
      session: sessions.get(CHAT.decide) ?? null,
    });
    show(AgentsPanel, { context });
    show(ContextView, { context });
    // What the home reads of the chat it shows first.
    await vi.waitFor(() => expect(loaders()).toBe(0));
    const before = [one('[data-agents]'), one('[data-context-page]')];
    expect(one('[data-agents]').dataset.agents).toBe(CHAT.decide);
    const slow = gate();
    context.chat = item(CHAT.limit);
    context.session = sessions.get(CHAT.limit) ?? null;
    await settle();
    expect(slow.waiting).toBeGreaterThan(0);
    expect([one('[data-agents]').dataset.agents, loaders()]).toEqual([CHAT.decide, 0]);
    expect([one('[data-agents]'), one('[data-context-page]')]).toEqual(before);
    expect(all('[data-steady="pending"]')).toHaveLength(2);
    await slow.open();
    context.session = sessions.get(CHAT.limit) ?? null;
    await settle();
    expect(one('[data-agents]').dataset.agents).toBe(CHAT.limit);
    expect(all('[data-steady="pending"]')).toHaveLength(0);
    // No chat: at once.
    context.chat = null;
    context.session = null;
    await settle();
    expect(all('[data-agents], [data-context-page]')).toHaveLength(0);
  });

  it('shows the first chat at once with its own wait where no chat showed before', async () => {
    const context = $state<PanelContext>({ projectId: null, chat: null, session: null });
    show(AgentsPanel, { context });
    await settle();
    expect(one('[data-state-view="empty"]').textContent).toContain('No chat is open.');
    const slow = gate();
    context.chat = item(CHAT.invoice);
    await settle();
    expect(slow.waiting).toBeGreaterThan(0);
    // "No chat" is not held over a chat being read.
    expect(all('[data-state-view="empty"]')).toHaveLength(0);
    expect([one('[data-agents]').dataset.agents, all('[data-steady="pending"]').length]).toEqual([
      CHAT.invoice,
      0,
    ]);
    expect(all('[data-agents-state="loading"]')).toHaveLength(1);
    await slow.open();
    context.session = sessions.get(CHAT.invoice) ?? null;
    await settle();
    expect(all('[data-agents-state="loading"]')).toHaveLength(0);
  });

  it('leaves the Agents panel’s “Stop all” of the chat whose list stays until the other is read', async () => {
    await read(CHAT.working);
    const context = $state<PanelContext>({
      projectId: null,
      chat: item(CHAT.working),
      session: sessions.get(CHAT.working) ?? null,
    });
    show(AgentsPanel, { context });
    show(AgentsStopAll, { context });
    await settle();
    expect([one('[data-agents]').dataset.agents, all('[data-agents-stop-all]').length]).toEqual([
      CHAT.working,
      1,
    ]);
    const slow = gate();
    context.chat = item(CHAT.tray);
    context.session = sessions.get(CHAT.tray) ?? null;
    await settle();
    expect(slow.waiting).toBeGreaterThan(0);
    // The list and its "Stop all" stay together, and go together.
    expect([one('[data-agents]').dataset.agents, all('[data-agents-stop-all]').length]).toEqual([
      CHAT.working,
      1,
    ]);
    await slow.open();
    context.session = sessions.get(CHAT.tray) ?? null;
    await settle();
    expect([one('[data-agents]').dataset.agents, all('[data-agents-stop-all]').length]).toEqual([
      CHAT.tray,
      0,
    ]);
  });
});
