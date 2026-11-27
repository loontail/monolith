// The centre when the chats and projects come late (docs/design/redesign/shell.md 2.17): a window whose
// lists did not load has its tabs; when "Try again" brings them, the tabs come back as they were left
// in the same update, so the view on screen stays the same one, with its focus.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { $, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { app, layout } from '$lib/stores';
import { project } from '$lib/testing';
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
