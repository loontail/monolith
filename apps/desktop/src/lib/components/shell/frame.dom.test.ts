// The frame row on Windows and on macOS (the tests answer as Windows unless they say `useOs`): the
// title bar with the side bar's toggle at its head and no brand (the project's switcher has its own
// row under it), the tabs right after it, the free room that drags the window, the layout group in
// one place for every tab, and the window's own controls only where the system draws none.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { $, all, cleanup, settle, show } from '@monolith/design-system/dom';
import { useOs } from '$lib/platform';
import { app, layout, ui, win } from '$lib/stores';
import { chat, project } from '$lib/testing';
import SideBar from './SideBar.svelte';
import TitleBar from './TitleBar.svelte';

/** It takes no props: its type is a legacy component's. */
const Bar = TitleBar as unknown as Component<Record<string, never>, Record<string, unknown>, ''>;

const group = () => $('[data-layout-group]');
const controls = () => all('[data-measure="window-control"]');

beforeEach(() => {
  app.projects = [project('p1', 'atlas')];
  app.sessions = [chat('c1', 'p1', { title: 'Map the runtime' })];
  app.loaded = app.chatsRead = app.projectsRead = true;
  layout.restore({ sessions: app.sessions, projects: app.projects });
  ui.openChat('c1', 'p1');
});
afterEach(async () => {
  useOs(null);
  win.fullscreen = false;
  await cleanup();
  layout.setSideBar(true);
  layout.forceClose(layout.tabs.map((t) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
  layout.forget();
  app.projects = [];
  app.sessions = [];
  app.loaded = app.chatsRead = app.projectsRead = false;
});

describe('the frame row', () => {
  it('on Windows: the toggle in the corner, the tabs after it, the switcher under it, the caption buttons', async () => {
    // As AppShell has them: the title bar over the side bar.
    show(Bar, {});
    show(SideBar, {});
    await settle();
    // The toggle heads the title bar, open or folded, the tabs right after it.
    const band = $('header [data-measure="title-left"]');
    expect(band.className).toContain('pl-title-x');
    expect([...band.children].map((el) => (el as HTMLElement).dataset.sideToggle)).toEqual(['true']);
    expect(band.nextElementSibling?.querySelector('[data-tab-strip]')).not.toBeNull();
    expect(document.querySelector('[data-brand]')).toBeNull();
    // The switcher's own row, right under the band and over New chat.
    const switcher = $('[data-side-bar] [data-side-row="project"]');
    expect(switcher.textContent).toContain('atlas');
    expect(band.compareDocumentPosition(switcher) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      switcher.compareDocumentPosition($('[data-side-row="new"]')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // On the frame, with no line beside the islands and no ground of their own: the window's shows
    // through, and in Fog each island's ring with it along its edges.
    const ground = /\b(?:surface-[a-z]+|bg-[a-z-]+)\b/u;
    expect($('[data-side-bar]').className).not.toMatch(/\bborder-r\b/u);
    expect($('[data-side-bar]').className).not.toMatch(ground);
    const header = $('header[data-header]');
    expect(header.className).not.toMatch(ground);
    // The free room drags the window; nothing of a chat's own stands in the row (its head has it).
    const gap = $('[data-drag-gap]');
    expect(gap.classList).toContain('min-w-drag');
    expect(
      header.querySelector('[data-account-chip], [data-chat-menu-button], [data-worktree-badge]'),
    ).toBeNull();
    // The panel buttons and the terminal's toggle, then the three caption buttons at the edge.
    expect(group().querySelectorAll('[data-panel-button]').length).toBe(4);
    expect(group().querySelector('[data-measure="title-terminal"]')).not.toBeNull();
    // The terminal's toggle is pressed as the panel buttons are: a ground while it is on.
    const terminal = $('[data-measure="title-terminal"]');
    expect(terminal.className).toContain('aria-pressed:bg-selected');
    expect(terminal.getAttribute('aria-pressed')).toBe(String(layout.terminalOpen));
    layout.toggleTerminal();
    await settle();
    expect(terminal.getAttribute('aria-pressed')).toBe(String(layout.terminalOpen));
    layout.toggleTerminal();
    await settle();
    expect(group().className).not.toContain('pr-title-x');
    expect(controls()).toHaveLength(3);
    expect(group().nextElementSibling?.contains(controls()[0] ?? null)).toBe(true);
  });

  it('on macOS: the traffic lights’ room before the toggle, no caption buttons, the group 11 px from the edge', async () => {
    useOs('macos');
    show(SideBar, {});
    show(Bar, {});
    await settle();
    expect($('[data-measure="title-left"]').className).toContain('pl-traffic-lights');
    expect(document.querySelector('[data-brand]')).toBeNull();
    // The traffic lights leave the switcher its whole row under the band.
    expect(document.querySelector('[data-measure="title-left"] [data-side-row="project"]')).toBeNull();
    expect($('[data-side-bar] [data-side-row="project"]').textContent).toContain('atlas');
    expect(controls()).toHaveLength(0);
    expect(group().className).toContain('pr-title-x');
    expect(group().querySelectorAll('[data-panel-button]').length).toBe(4);
    // Folded, the title bar's toggle keeps the traffic lights' room; in full screen they are gone.
    layout.setSideBar(false);
    await settle();
    const toggle = $('header [data-side-toggle]').parentElement;
    expect(toggle?.className).toContain('pl-traffic-lights');
    win.fullscreen = true;
    await settle();
    expect(toggle?.className).toContain('pl-title-x');
  });

  it('keeps the layout group for every tab, its panel buttons only where the tab has the column', async () => {
    const buttons = () => all('[data-layout-group] [data-panel-button]').map((b) => b.dataset.panelButton);
    show(Bar, {});
    await settle();
    expect(buttons()).toEqual(['agents', 'changes', 'files', 'context']);
    // Git has the column too: without a repository it can read, neither Changes nor Commit details.
    layout.openGit('p1');
    await settle();
    expect(buttons()).toEqual(['agents', 'files', 'context']);
    expect(group().querySelector('[data-panel-extras]')).toBeNull();
    expect(group().querySelector('[data-measure="title-terminal"]')).not.toBeNull();
    // A page and the Inbox have none.
    layout.showInbox();
    await settle();
    expect(buttons()).toEqual([]);
    expect(group().querySelector('[data-measure="title-terminal"]')).not.toBeNull();
  });
});
