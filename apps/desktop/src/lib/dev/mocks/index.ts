// DEV ONLY: an in-memory core for looking at every chat state without a CLI
// (scripts/ui-snapshot.mjs). Loaded only from AppShell inside `if (import.meta.env.DEV)`
// and only when the page URL carries `?devMocks=<flags>`, so production builds contain none
// of it (checked by scripts/check-dev-mocks.mjs on the built assets).
//
// Flags (comma-separated): each area's `flags` (FLAGS lists them all), plus `open:<id>`,
// `attach:<id>` (W3-01b: a chat this run opened earlier, whose events keep coming while
// another chat is on screen), `panel:<tab>`, `unseen:<id>`, and the look: `theme:light`,
// `text:large`, `font:consolas` (design-system.md 2.5). Timers here only
// simulate the CLI's own pace (a reply that streams, a sign-in that finishes in the
// browser); there is no process.
//
// One file per area (registry.ts, W2-00b), listed in areas.ts.

import { useApi } from '$lib/ipc/client';
import { useRuntime } from '$lib/runtime';
import { useFileUrls, useWorkspace } from '$lib/workspace';
import { sessions, settings, ui } from '$lib/stores';
import { parseCodeFont, parseTextSize, parseTheme } from '$lib/stores/settings.svelte';
import { panelTabOf } from '$lib/stores/ui.svelte';
import { MOCK_AREAS } from './areas';
import { MockWorld } from './world';
import { mockFileUrls } from './workspace';

export { FLAGS, MOCK_AREAS } from './areas';

/**
 * Puts the mocks behind `api` and the runtime, then applies `open:<id>` / `panel:<tab>` /
 * `unseen:<id>` (a result the user has not opened yet, as a live finished turn leaves it).
 */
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
  // A fresh world each load, so fresh tab sets too (their chats and files are this world's).
  if (!flags.has('keep-layout')) {
    try {
      for (const key of Object.keys(localStorage))
        if (key.startsWith('monolith.layout.')) localStorage.removeItem(key);
    } catch {
      // No storage: nothing kept anyway.
    }
  }
  for (const flag of flags) {
    if (flag.startsWith('open:')) {
      const id = flag.slice(5);
      const chat = world.chats.find((c) => c.id === id);
      if (chat) queueMicrotask(() => ui.openChat(chat.id, chat.projectId));
    }
    if (flag.startsWith('attach:')) {
      const id = flag.slice(7);
      if (world.chats.some((c) => c.id === id)) queueMicrotask(() => void sessions.open(id));
    }
    if (flag.startsWith('unseen:')) ui.resultArrived(flag.slice(7));
    if (flag.startsWith('theme:')) void settings.setTheme(parseTheme(flag.slice(6)) ?? settings.theme);
    if (flag.startsWith('text:'))
      void settings.setTextSize(parseTextSize(flag.slice(5)) ?? settings.textSize);
    if (flag.startsWith('font:'))
      void settings.setCodeFont(parseCodeFont(flag.slice(5)) ?? settings.codeFont);
    if (flag.startsWith('panel:')) {
      const tab = panelTabOf(flag.slice(6));
      if (tab)
        queueMicrotask(() => {
          ui.panelTab = tab;
          ui.panelOpen = true;
        });
    }
  }
}
