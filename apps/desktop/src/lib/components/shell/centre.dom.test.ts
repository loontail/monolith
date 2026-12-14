// The centre when the chats and projects come late: a window whose
// lists did not load has its tabs; when "Try again" brings them, the tabs come back as they were left
// in the same update, so the view on screen stays the same one, with its focus. A tab a press chose
// shows its view after the frame of the press, the one that showed staying through it, on its way out.

import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
import { app, layout, sessions, ui } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat, project } from '$lib/testing';
import shellSource from './AppShell.svelte?raw';
import Centre from './fixtures/Centre.svelte';

afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
  app.sessions = [];
  app.projects = [];
  app.loading = false;
  app.loaded = app.chatsRead = app.projectsRead = false;
  layout.forget();
});

describe('lists that come after Try again', () => {
  it('leave the view on screen and its focus where they were', async () => {
    let done = () => {};
    vi.spyOn(app, 'load').mockImplementation(() => {
      app.loading = true;
      return new Promise<void>((resolve) => (done = resolve));
    });
    layout.forget();
    app.loaded = true;
    layout.showInbox();
    show(Centre, {});
    await settle();
    const view = $('[data-inbox]');
    const retry = $('[data-inbox-group="needsYou"] button');
    retry.focus();
    await click(retry);
    // The read ends with both lists.
    app.projects = [project('p1', 'atlas')];
    app.chatsRead = app.projectsRead = true;
    app.loading = false;
    done();
    await settle();
    expect(layout.restored).toBe(true);
    expect(layout.active.kind).toBe('inbox');
    expect($('[data-inbox]')).toBe(view);
    expect(view.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.textContent).toContain('No chat needs you');
  });

  it('are followed by the window before it updates, as by the fixture', () => {
    expect(shellSource).toContain('$effect.pre(followLists)');
  });
});

describe('a tab chosen', () => {
  it('shows its view after the frame of the press, the view that showed staying through it', async () => {
    app.projects = [project('p1', 'atlas')];
    app.sessions = [chat('a', 'p1', {}, 1)];
    app.loaded = app.chatsRead = app.projectsRead = true;
    sessions.live.set('a', new LiveSession('a'));
    ui.openChat('a', 'p1');
    show(Centre, {});
    await settle();
    const view = $('[data-tab-view="chat"]');
    expect(view.hasAttribute('inert')).toBe(false);
    layout.showInbox();
    flushSync();
    // The frame of the press: the chat still shows as it was, on its way out (the keys leave it), and
    // the Inbox is not made yet.
    expect(layout.active.kind).toBe('inbox');
    expect([view.hasAttribute('inert'), view.hasAttribute('data-tab-leaving')]).toEqual([false, true]);
    expect(all('[data-inbox]')).toHaveLength(0);
    await settle();
    expect($('[data-tab-view="inbox"]').hasAttribute('inert')).toBe(false);
    expect(all('[data-inbox]')).toHaveLength(1);
    expect([view.hasAttribute('inert'), all('[data-tab-leaving]')]).toEqual([true, []]);
    // A chat's view comes at once: what costs in it comes after its own frame.
    ui.openChat('a', 'p1');
    flushSync();
    expect([view.hasAttribute('inert'), all('[data-tab-leaving]')]).toEqual([false, []]);
    await cleanup();
    sessions.live.delete('a');
  });
});
