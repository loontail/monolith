// What the window reads when it starts (docs/design/redesign/shell.md 4): the core's facts, the tabs
// as they were left, and the chats that still run after a reload. Reads only.

import { accounts, app, attention, browser, cli, keymap, layout, sessions } from '$lib/stores';
import { quitFlow } from '$lib/quit';

/** Reads the chats and projects, and everything that follows from them; also "Try again". */
export async function loadApp(): Promise<void> {
  await app.load();
  // Notification clicks open their chat or card from now on.
  attention.listen();
  if (app.failed) return;
  // The tabs as they were left; nothing of them loads before it shows.
  layout.restore(app);
  await Promise.all([accounts.load(), cli.load(), cli.loadRuntime(), sessions.refreshCards(null)]);
  // After a webview reload the chats that still run are attached, so their cards, marks and
  // finished turns are known without opening them.
  await sessions.attachRunning(app.sessions, layout.chatId);
  // A reloaded window ends the browser pages it cannot show any more.
  await browser.reclaim();
}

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
  // Quitting works from the first moment (the core asks here, ADR 0027).
  quitFlow.listen();
  void keymap.load();
  await loadApp();
}
