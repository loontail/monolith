// What the window reads when it starts: the core's facts, the cards,
// the chats that still run after a reload, the unsaved text kept from last time, the latest chats of
// the project in view while the user does nothing yet (warm.ts), how its tabs follow the lists, and,
// once it has settled, the parts a first click would wait for. Reads only.

import { untrack } from 'svelte';
import { whenIdle } from '$lib/git/blames.svelte';
import { gitProfiles } from '$lib/git-profiles';
import {
  accounts,
  app,
  attention,
  browser,
  cli,
  keymap,
  layout,
  limits,
  link,
  sessions,
  ui,
  updates,
} from '$lib/stores';
import { quitFlow } from '$lib/quit';
import { drafts } from '$lib/workspace/files';
import { entryOf } from '../settings/sections';
import { fileIcons } from '@monolith/design-system/icons/files/load.svelte';
import { warmChats } from './warm';

/**
 * The window has its tabs: as they were left, or New chat alone when the core did not say which chats
 * and projects there are. Until then it loads: no tab, an empty centre.
 */
export function ready(): boolean {
  return layout.restored || (app.loaded && app.lists === null);
}

/**
 * The window's tabs follow the lists: as they were left once the chats and projects are read (nothing
 * of them loads before it shows), from then on without the chats and projects that are gone. The
 * window runs it before the DOM updates (`$effect.pre`): lists that come after a "Try again" find
 * the tabs restored in the same update, so `ready` never drops and the strip and the centre keep the
 * views they show, with their focus and their scroll.
 */
export function followLists(): void {
  const lists = app.lists;
  if (lists) untrack(() => layout.follow(lists));
}

/** What is read beside the chats and projects. */
const readAccounts = () => Promise.all([accounts.load(), limits.load(), cli.load(), cli.loadRuntime()]);

/** Everything again that the core did not answer the first time. */
export async function readAgain(): Promise<void> {
  await Promise.all([app.load(), readAccounts()]);
}

/** The core never answered: there is nothing to show but that. */
export const noCore = (): boolean => app.loaded && app.unreachable && app.lists === null;

export async function start(): Promise<void> {
  // Debug builds only: `?devMocks=<scenario>` swaps in the dev mocks ($lib/dev) before anything
  // loads. The whole branch is dropped from production builds.
  if (import.meta.env.DEV) {
    const scenario = new URLSearchParams(window.location.search).get('devMocks');
    if (scenario) {
      const { installDevMocks } = await import('$lib/dev/mocks');
      await installDevMocks(scenario);
    }
  }
  // Quitting works from the first moment (the core asks here).
  quitFlow.listen();
  void keymap.load();
  await app.load();
  // The edits no save held come back in their tabs.
  void drafts.reopen();
  // Search finds the Git profiles, and the Git views know whose commits are the user's.
  void gitProfiles.ensure();
  // Notification clicks open their chat or card from now on.
  attention.listen();
  // The app's update, as the core found it on its own.
  void updates.load();
  // The chats may be read later, with "Try again": until then no card has a place.
  const cards = app.known.then(() => sessions.refreshCards(null));
  await readAccounts();
  // A reloaded window: the sign-in that still runs is on screen again.
  await link.resume();
  const again = accounts.live.find((view) => view.loginTerminal !== null);
  if (again) void link.resumeAccount(again);
  // A reloaded window ends the browser pages it cannot show any more.
  void browser.reclaim();
  await cards;
  // After a webview reload the chats that still run are attached, so their cards, marks and
  // finished turns are known without opening them.
  await sessions.attachRunning(app.sessions, layout.chatId);
  // Until the user acts, the latest chats of the project in view are read ahead.
  warmChats();
  readAhead();
}

/** How long after the start the parts a click brings are read ahead, ms. */
export const AHEAD_AFTER_MS = 2_000;

/**
 * The parts of the app that load at their first use (none of them is in the start: startLoad.test),
 * the likeliest first: the colours of a chat's code, the file-type icons, the Settings page that
 * opens first, the terminal, the editor, Git's diff with its colours, formulas. Without them read
 * ahead, the first terminal opened is an empty band for a moment, a file's tab stands without its
 * editor, a code block shows plain before its colours come.
 */
export const AHEAD: readonly (() => unknown)[] = [
  () => import('$lib/chat/highlight'),
  () => fileIcons(),
  () => entryOf(ui.settings.section).view(),
  () => import('../terminal/TerminalPanel.svelte'),
  () => import('../file/FileEdit.svelte'),
  () => import('$lib/git/diff/load').then(({ loadSyntax }) => loadSyntax()),
  () => import('../git/DiffView.svelte'),
  () => import('$lib/katex'),
];

/**
 * Reads `parts` ahead once the window has settled (`AHEAD_AFTER_MS`), each in an idle moment of its
 * own after the last one came, so neither the first frames nor a click wait for them; one that does
 * not load is asked for again where it is used, and says so there. Returns what stops it.
 */
export function readAhead(parts: readonly (() => unknown)[] = AHEAD, idle = whenIdle): () => void {
  let stop = () => {};
  let stopped = false;
  const read = async (part: () => unknown): Promise<void> => {
    try {
      await part();
    } catch {
      // Asked for again where it is used.
    }
  };
  const next = (at: number, delay: number): void => {
    const part = parts[at];
    if (stopped || !part) return;
    stop = idle(() => void read(part).then(() => next(at + 1, 0)), delay);
  };
  next(0, AHEAD_AFTER_MS);
  return () => {
    stopped = true;
    stop();
  };
}
