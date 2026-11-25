// DEV ONLY: an in-memory core for looking at every state of the window without a CLI
// (scripts/ui-snapshot.mjs). Loaded only from AppShell inside `if (import.meta.env.DEV)`
// and only when the page URL carries `?devMocks=<flags>`, so production builds contain none
// of it (checked by scripts/check-dev-mocks.mjs on the built assets).
//
// Flags (comma-separated): each area's `flags` (FLAGS lists them all), and the ones with a value
// in VALUES below. Timers here only simulate the CLI's own pace (a reply that streams, a sign-in
// that finishes in the browser); there is no process.
//
// One file per area (registry.ts, W2-00b), listed in areas.ts. `ref` is the world of the
// approved picture (reference.ts).

import { PRIVATE } from '$lib/browser/model';
import { useApi } from '$lib/ipc/client';
import { useRuntime } from '$lib/runtime';
import { useFileUrls, useWorkspace } from '$lib/workspace';
import { openTarget } from '$lib/workspace/open';
import { browser, layout, sessions, settings, ui } from '$lib/stores';
import { PANEL_IDS, PANEL_WIDTH, TERMINAL_HEIGHT, type ContextTab } from '$lib/stores/layout.svelte';
import { parseCodeFont, parseTextSize, parseTheme } from '$lib/stores/settings.svelte';
import { SETTINGS_SECTIONS, type PlusStep } from '$lib/stores/ui.svelte';
import { MOCK_AREAS } from './areas';
import { MockWorld } from './world';
import { mockFileUrls } from './workspace';

export { FLAGS, MOCK_AREAS } from './areas';

/** Opens one tab of `tabs:<kind>=<arg>+...`. */
function openTab(world: MockWorld, kind: string, arg: string): void {
  if (kind === 'new') layout.showNew(arg || null);
  else if (kind === 'inbox') layout.showInbox();
  else if (kind === 'git') layout.openGit(arg);
  else if (kind === 'doc') layout.openDoc(arg, 'plan', 'Plan');
  else if (kind === 'browser') browser.newTab(arg || null, PRIVATE);
  else if (kind === 'untitled') layout.openUntitled(arg);
  else if (kind === 'file') {
    const [id = '', ...path] = arg.split('/');
    const base = world.project(id)?.path;
    if (base)
      openTarget({ scope: { kind: 'project', id }, base, path: path.join('/') }, null, { keep: true });
  }
}

/** The flags with a value, `name:value`, in the order they are applied. */
const VALUES: Readonly<Record<string, (value: string, world: MockWorld) => void>> = {
  /** `theme:light`, `text:large`, `font:consolas` (design-system.md 2.5). */
  theme: (value) => void settings.setTheme(parseTheme(value) ?? settings.theme),
  text: (value) => void settings.setTextSize(parseTextSize(value) ?? settings.textSize),
  font: (value) => void settings.setCodeFont(parseCodeFont(value) ?? settings.codeFont),
  /** A result the user has not opened yet, as a live finished turn leaves it. */
  unseen: (id) => ui.resultArrived(id),
  /** A chat this run opened earlier, whose events keep coming while another is on screen. */
  attach: (id, world) => {
    if (world.chats.some((c) => c.id === id)) queueMicrotask(() => void sessions.open(id));
  },
  /** `open:<chat>`: the chat of the first tab. */
  open: (id, world) => {
    const chat = world.chats.find((c) => c.id === id);
    if (chat) queueMicrotask(() => ui.openChat(chat.id, chat.projectId));
  },
  /** `tabs:git=atlas+file=atlas/README.md+browser=localhost:5173+inbox`; the last one shows. */
  tabs: (value, world) =>
    queueMicrotask(() => {
      for (const tab of value.split(/[+ ]/u)) {
        const [kind = '', ...arg] = tab.split('=');
        openTab(world, kind, arg.join('='));
      }
    }),
  /** `panel:files`, `panel:context=usage`. */
  panel: (value) =>
    queueMicrotask(() => {
      const [name, tab] = value.split('=');
      const id = PANEL_IDS.find((p) => p === name);
      if (id) layout.openPanel(id, tab ? { tab: tab as ContextTab } : {});
    }),
  /** `plus:file`, `plus:git`: the + menu at a step. */
  plus: (step) => queueMicrotask(() => ui.openPlus(step as PlusStep)),
  /** `search:<text>`. */
  search: (text) => queueMicrotask(() => ui.openSearch(text)),
  /** `settings:<section>`. */
  settings: (id) =>
    queueMicrotask(() => ui.openSettings(SETTINGS_SECTIONS.find((section) => section.id === id)?.id)),
};

/** Puts the mocks behind `api` and the runtime, then applies the flags with a value. */
export async function installDevMocks(scenario: string): Promise<void> {
  if (!import.meta.env.DEV) return;
  const flags = new Set(
    scenario
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean),
  );
  const world = new MockWorld(flags, Object.values(MOCK_AREAS));
  useApi(world.api());
  useRuntime(world.runtime());
  useWorkspace(world.workspace());
  // W3-06b: mock images as data addresses (the real app serves monolith-fs ones).
  useFileUrls(mockFileUrls);
  // A fresh world each load, so a fresh window too (its chats and files are this world's).
  if (!flags.has('keep-layout')) {
    try {
      for (const key of Object.keys(localStorage))
        if (key.startsWith('monolith.layout.')) localStorage.removeItem(key);
    } catch {
      // No storage: nothing kept anyway.
    }
    layout.setSideBar(true);
    layout.closePanel();
    layout.setSplit(false);
    layout.setPanelWidth(PANEL_WIDTH.default);
    layout.setTerminalHeight(TERMINAL_HEIGHT.default);
  }
  if (flags.has('narrow')) layout.setSideBar(false);
  for (const [name, apply] of Object.entries(VALUES))
    for (const flag of flags) if (flag.startsWith(`${name}:`)) apply(flag.slice(name.length + 1), world);
}
