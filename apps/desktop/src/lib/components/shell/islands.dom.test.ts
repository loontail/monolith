// The window's row of islands: a view of one island is that island, the main one, whose content
// ends over the terminal's room; the terminal stands in the foot of the main island wherever the
// view says it is, under a line, its corners round with the island's; a problem's strip is an island
// of its own over the row.

import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, settle, show } from '@monolith/design-system/dom';
import { islands } from '@monolith/design-system/islands';
import { app, layout, settings, ui } from '$lib/stores';
import { shellPort, useShellPort } from '$lib/terminal/shells';
import { chat, project } from '$lib/testing';
import Centre from './fixtures/Centre.svelte';
import ProblemStrip from './ProblemStrip.svelte';
import TerminalPlace from './TerminalPlace.svelte';

afterEach(async () => {
  await cleanup();
  layout.setTerminal(false);
  layout.forceClose(layout.tabs.map((t) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
  layout.forget();
  app.projects = [];
  app.sessions = [];
  app.loaded = app.chatsRead = app.projectsRead = false;
});

describe('a view of one island', () => {
  it('is that island, the main one, the terminal’s room at its foot', async () => {
    app.projects = [project('p1', 'atlas')];
    app.sessions = [chat('c1', 'p1', { title: 'Map the runtime' })];
    app.loaded = app.chatsRead = app.projectsRead = true;
    layout.restore({ sessions: app.sessions, projects: app.projects });
    ui.openChat('c1', 'p1');
    show(Centre, {});
    await settle();
    const view = $('[data-center-view="chat"]');
    expect(view.getAttribute('role')).toBe('tabpanel');
    expect(view.hasAttribute('data-island')).toBe(true);
    expect(view.hasAttribute('data-island-main')).toBe(true);
    expect(view.className).toContain('surface-sheet');
    // What it holds ends over the room the shell gives the terminal.
    expect($('[data-center-view="chat"] [data-island-body]').className).toContain('mb-(--terminal-room,0px)');
    // Nobody claimed a place of their own: the main island is the whole row.
    expect(islands.main).toEqual({ left: 0, right: 0 });
  });
});

describe('the terminal', () => {
  const before = shellPort();
  afterEach(() => useShellPort(before));

  it('stands in the main island’s foot where the view says, under a line, round with it', async () => {
    // A machine with no shell: the panel says so, without the core.
    useShellPort({
      available: true,
      detect: async () => ({ status: 'ok', data: { shells: [], default: null } }),
      list: async () => ({ status: 'ok', data: [] }),
      open: () => new Promise(() => {}),
      attach: () => new Promise(() => {}),
      start: () => new Promise(() => {}),
    });
    show(TerminalPlace, { centre: 700, span: { left: 236, right: 372 } });
    layout.setTerminal(true);
    await settle();
    const place = $('[data-terminal-place]');
    expect(place.className).toContain('absolute');
    expect(place.className).toContain('bottom-0');
    expect(place.className).toContain('border-t');
    expect(place.className).toContain('rounded-b-lg');
    expect(place.style.left).toBe('236px');
    expect(place.style.right).toBe('372px');
  });
});

describe('a problem', () => {
  it('stands in an island of its own over the row, none while there is no problem', async () => {
    show(ProblemStrip, {});
    await settle();
    expect(document.querySelector('[data-problems]')).toBeNull();
    settings.failed.set('ui.theme', 'disk full');
    await settle();
    const island = $('[data-problems]');
    expect(island.hasAttribute('data-island')).toBe(true);
    expect(island.className).toContain('mb-frame-gap');
    expect(island.querySelector('[data-problem]')).not.toBeNull();
    settings.failed.clear();
  });
});
