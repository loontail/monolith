// DEV ONLY: an in-memory core for looking at every state of the window without a CLI
// (scripts/ui-snapshot.mjs). Loaded only inside `if (import.meta.env.DEV)` (the page loads it
// before the app shows, the app's start puts it in) and only when the page URL carries
// `?devMocks=<flags>`, so production builds contain none of it (checked by
// scripts/check-dev-mocks.mjs on the built assets).
//
// Flags (comma-separated): each area's `flags` (areas.ts FLAGS lists them all), and the window's
// own: WINDOW_FLAGS and the ones with a value in VALUES below. Timers here only simulate the CLI's
// own pace (a reply that streams, a sign-in that finishes in the browser); there is no process.
//
// One file per area (registry.ts), listed in areas.ts. `ref` is the world of the
// approved picture (reference.ts).

import { useApi } from '$lib/ipc/client';
import { useRuntime } from '$lib/runtime';
import { useFileUrls, useWorkspace } from '$lib/workspace';
import { nameOf, openFile } from '$lib/workspace/open';
import type { TabTarget } from '$lib/layout/strip';
import { browser, layout, links, notices, sessions, settings, ui } from '$lib/stores';
import { EXTRA_IDS, PANEL_IDS, type ColumnId } from '$lib/stores/layout.svelte';
import { isContextPage } from '$lib/context/pages';
import { isSection } from '$lib/settings/sections';
import { readSetting } from '$lib/stores/settings.svelte';
import type { PlusStep } from '$lib/stores/ui.svelte';
import { MOCK_AREAS } from './areas';
import { gitMockValues } from './git';
import { MockWorld } from './world';
import { mockFileUrls, seedDraft } from './workspace';

export { FLAGS, MOCK_AREAS } from './areas';

/** `<project>/<path>` as a file of the world. */
function fileOf(world: MockWorld, arg: string): TabTarget | null {
  const [id = '', ...path] = arg.split('/');
  const base = world.project(id)?.path;
  return base ? { scope: { kind: 'project', id }, base, path: path.join('/') } : null;
}

/** Opens one tab of `tabs:<kind>=<arg>+...`. */
function openTab(world: MockWorld, kind: string, arg: string): void {
  if (kind === 'chat') layout.goTo(1);
  else if (kind === 'new') layout.showNew(arg || null);
  else if (kind === 'inbox') layout.showInbox();
  else if (kind === 'git') layout.openGit(arg);
  else if (kind === 'doc') layout.openDoc(arg, 'plan', 'Plan');
  else if (kind === 'browser') browser.newTab(arg || null);
  else if (kind === 'untitled') layout.openUntitled(arg);
  else {
    const target = fileOf(world, arg);
    if (kind === 'file' && target) openFile(target, null, { focus: 'none' });
    // An HTML file of a project, as a page.
    if (kind === 'page' && target) browser.openFile(target, nameOf(target));
  }
}

/** The flags of the window without a value: what each does. */
export const WINDOW_FLAGS: Readonly<Record<string, string>> = {
  'keep-layout': 'the tabs and panels of the last load stay (each load starts fresh otherwise)',
  narrow: 'the window is at its smallest (scripts/ui-snapshot.mjs sizes it)',
  bare: 'without the side bar',
  split: 'pages show beside the chat',
  'autosave-off': 'Save automatically is off: edited files wait for Ctrl+S, their drafts hold them',
  slow: "the core and the workspace answer every call 600 ms late, a chat's stored events come as late, as on a busy machine (loaders show)",
};

/** The flags with a value, `name:value`, in the order they are applied. */
const VALUES: Readonly<Record<string, (value: string, world: MockWorld) => void>> = {
  /** `theme:light`, `text:large`, `font:consolas`. */
  theme: (value) => void settings.set('ui.theme', readSetting('ui.theme', value) ?? settings.theme),
  text: (value) => void settings.set('ui.textSize', readSetting('ui.textSize', value) ?? settings.textSize),
  font: (value) => void settings.set('ui.codeFont', readSetting('ui.codeFont', value) ?? settings.codeFont),
  /** A result the user has not opened yet, as a live finished turn leaves it. */
  unseen: (id) => ui.resultArrived(id),
  /** A chat this run opened earlier, whose events keep coming while another is on screen. */
  attach: (id, world) => {
    if (world.chats.some((c) => c.id === id)) queueMicrotask(() => void sessions.open(id));
  },
  /** `chat-failed:<cause>`: with ref, how "Fix flaky migration" ends; reference.ts reads it. */
  'chat-failed': () => {},
  /** `open:<chat>`: the chat of the first tab. */
  open: (id, world) => {
    const chat = world.chats.find((c) => c.id === id);
    if (chat) queueMicrotask(() => ui.openChat(chat.id, chat.projectId));
  },
  /** `tabs:git=atlas+file=atlas/README.md+browser=localhost:5173+chat`; the last one shows. */
  tabs: (value, world) =>
    queueMicrotask(() => {
      for (const tab of value.split(/[+ ]/u)) {
        const [kind = '', ...arg] = tab.split('=');
        openTab(world, kind, arg.join('='));
      }
    }),
  /**
   * `column:changes`: the right column as a user left it, on that panel, showing by itself in a wide
   * window (a narrow one has its buttons only); the window's first start has it closed.
   */
  column: (value) => {
    const id = PANEL_IDS.find((p) => p === value);
    if (id) layout.column = { id, open: null };
  },
  /**
   * `panel:files`, `panel:context=loaded` (a page of Context: `loaded`, `log`, `session`), `panel:commit`
   * (Git's Commit details, beside a Git tab).
   */
  panel: (value) =>
    queueMicrotask(() => {
      const [name, page] = value.split('=');
      const id = [...PANEL_IDS, ...EXTRA_IDS].find((p): p is ColumnId => p === name);
      if (id) layout.openPanel(id, isContextPage(page) ? { page } : {});
    }),
  /** `agent:<key>`: the Agents panel at one agent of the open chat. */
  agent: (key) =>
    queueMicrotask(() => {
      if (layout.chatId) ui.openAgents(layout.chatId, [key]);
    }),
  /** `plus:file`, `plus:git`: the + menu at a step. */
  plus: (step) => queueMicrotask(() => ui.openPlus(step as PlusStep)),
  /** `search:<text>`. */
  search: (text) => queueMicrotask(() => ui.openSearch(text)),
  /** `errors:<n>`: n errors among the notices, as a language server that keeps failing leaves them. */
  errors: (count) =>
    queueMicrotask(() => {
      for (let i = 1; i <= Number(count); i++)
        notices.push(
          'error',
          `rust-analyzer: the workspace could not be loaded (${i}): cargo metadata failed`,
        );
    }),
  /** `git-error:behind`: every operation fails so; `git-need:chooseRemote`: it asks; `git-prs:error`. */
  'git-error': (code) => {
    gitMockValues.error = code;
  },
  'git-need': (kind) => {
    gitMockValues.need = kind;
  },
  'git-prs': (state) => {
    gitMockValues.prs = state;
  },
  /** `draft:atlas/<path>`: edits of that file kept from last time; `draft:atlas/untitled`: Untitled's text. */
  draft: (value, world) => seedDraft(world, value),
  /** `git-prompt:host`: SSH asks that of what reaches a remote. */
  'git-prompt': (kind) => {
    gitMockValues.prompt = kind;
  },

  /** `git-remotes:none|failed|cut|slow`: what Add a remote finds (dev/mocks/remotes.ts). */
  'git-remotes': (state) => {
    gitMockValues.remotes = state;
  },
  /** `git-history-ms:<ms>`: a file's history answers so late (an answer just past a view's moment). */
  'git-history-ms': (ms) => {
    gitMockValues.historyMs = Number(ms) || 30;
  },
  /** `link:<address>`: the link dialog, as a click on a link in a chat opens it once the window is there. */
  link: (url) => void setTimeout(() => links.request(url), 600),
  /** `settings:<section>`, `settings:<section>=<row>`. */
  settings: (value) =>
    queueMicrotask(() => {
      const [section, row] = value.split('=');
      ui.openSettings(isSection(section) ? section : undefined, row ? { row } : null);
    }),
};

/** The names of the flags with a value. */
export const VALUE_FLAGS: readonly string[] = Object.keys(VALUES);

/** Puts the mocks behind `api` and the runtime, then applies the flags with a value. */
export async function installDevMocks(scenario: string): Promise<void> {
  if (!import.meta.env.DEV) return;
  const flags = new Set(
    scenario
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean),
  );
  // A fresh world each load, so a fresh window too (its chats and files are this world's).
  if (!flags.has('keep-layout')) {
    layout.forget();
    ui.unseen.clear();
  }
  const world = new MockWorld(flags, Object.values(MOCK_AREAS));
  useApi(world.paths(world.api()));
  useRuntime(world.paths(world.runtime()));
  useWorkspace(world.paths(world.workspace()));
  // Mock images as data addresses (the real app serves monolith-fs ones).
  useFileUrls(mockFileUrls);
  if (flags.has('bare')) layout.setSideBar(false);
  if (flags.has('split')) layout.setSplit(true);
  for (const [name, apply] of Object.entries(VALUES))
    for (const flag of flags) if (flag.startsWith(`${name}:`)) apply(flag.slice(name.length + 1), world);
}
