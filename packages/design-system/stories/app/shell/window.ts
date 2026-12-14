// What the stories of the window's own parts share: the toolbar's look kept by the app's settings,
// which the window (AppShell) applies once they are read, and the dev hooks the mocks put on the page.

import type { StoryContext } from '@storybook/svelte-vite';
import { followLists, start } from '$lib/components/shell/start';
import { api } from '$lib/ipc/client';
import type { LookGlobals } from '../../../.storybook/look';

/**
 * The window applies the look of its settings once it has read them: the mocks' core keeps what the
 * toolbar says, so a story of the whole window is drawn in the toolbar's theme and text size. Written
 * past the settings' store, which reads them with the window: a core that does not answer leaves no
 * trace of it.
 */
export async function keepLook(context: StoryContext): Promise<void> {
  const globals = context.globals as LookGlobals;
  await api.settingsSet('ui.theme', globals.theme ?? 'dark').catch(() => undefined);
  await api.settingsSet('ui.textSize', globals.textSize ?? 'normal').catch(() => undefined);
}

/** A `setup` that keeps the toolbar's look, then runs `then`; what `then` returns is `loaded`. */
export const withLook =
  (then: (context: StoryContext) => unknown = () => undefined) =>
  async (context: StoryContext): Promise<Record<string, unknown>> => {
    await keepLook(context);
    const found = await then(context);
    return (found as Record<string, unknown> | undefined) ?? {};
  };

/**
 * A `setup` for a part of the window shown without it: the tabs follow the lists, as the window has
 * them follow (AppShell's `followLists`), then `then` runs; what it returns is `loaded`.
 */
export const asInWindow =
  (then: (context: StoryContext) => unknown = () => undefined) =>
  async (context: StoryContext): Promise<Record<string, unknown>> => {
    followLists();
    const found = await then(context);
    return (found as Record<string, unknown> | undefined) ?? {};
  };

/**
 * For a story with `start: false` whose mocks never let the start end (the chats never come, or not
 * the first time): the start runs without being waited for, as in the window, then as `asInWindow`.
 */
export const startingInWindow =
  (then: (context: StoryContext) => unknown = () => undefined) =>
  async (context: StoryContext): Promise<Record<string, unknown>> => {
    void start();
    await wait(300);
    return asInWindow(then)(context);
  };

/** Waits `ms`: the mocks answer as the CLI would, a little later. */
export const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The first element of the page `selector` finds, once it is there (a `play` waits for it). */
export async function find(selector: string, timeout = 10_000): Promise<HTMLElement> {
  const until = Date.now() + timeout;
  for (;;) {
    const found = document.querySelector<HTMLElement>(selector);
    if (found) return found;
    if (Date.now() > until) throw new Error(`nothing on the page is ${selector}`);
    await wait(50);
  }
}

/** A chat the core names in a quit, with why it would lose work. */
export interface QuitChat {
  sessionId: string;
  title: string;
  busy: string[];
}

/** The dev mocks' own hooks on the page (dev/mocks/lifetime.ts, attention.ts). */
interface DevHooks {
  __monolithDevLifetime?: { quit(sessions: QuitChat[], update?: string): void };
  __monolithDevAttention?: { openInbox(): void; limitReset(account: string, model?: string): void };
}

export const devHooks = (): DevHooks => globalThis as DevHooks;
