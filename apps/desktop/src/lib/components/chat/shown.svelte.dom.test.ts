// Another chat picked: the chat's column and the Agents and Context panels keep the chat that shows,
// as it was, while the other's stored events are read and its cards are known, and then show the
// other in one step.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { CHAT } from '$lib/dev/mocks/reference';
import type { TabRef } from '$lib/layout/strip';
import { runtime, useRuntime } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import { app, sessions } from '$lib/stores';
import AgentsOf from '../agents/AgentsPanel.svelte';
import StopAllOf from '../agents/AgentsStopAll.svelte';
import ContextOf from '../context/ContextView.svelte';
import type { PanelContext } from '../shell/registry';
import TabOf from '../shell/views/ChatTab.svelte';
import { $ as one, all, cleanup, settle, show } from '../ui/dom';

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

const loaders = () => all('[data-state-view="loading"]').length;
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
  it('leaves the chat that shows in its column until it is read, then shows it whole', async () => {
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
    await slow.open();
    expect(all('[data-chat-view]').map((v) => v.dataset.chatView)).toEqual([CHAT.sketch]);
    expect(one('[data-chat-tab]').dataset.steady).toBe('ready');
    expect(one('[data-chat-view]').inert).toBe(false);
    // A chat read before shows at once.
    props.tab = tab(CHAT.done);
    await settle();
    expect(all('[data-chat-view]').map((v) => v.dataset.chatView)).toEqual([CHAT.done]);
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
