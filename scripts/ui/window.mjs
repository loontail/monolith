// Scenes of the window's life (ADR 0027, docs/design/attention.md): "Window" and "Notify when" in
// Settings with what Windows says, a limit's notice, the tray's Inbox, Quit among the commands, and
// the quit dialog with chats, with a file that neither a save nor a draft holds, and with both.

import { mock, openFiles, openPalette, openSettings, pause } from './lib.mjs';

/** The rows "Window" and "Notify when" of Settings › General. */
const showLifetimeRows = async (page) => {
  await openSettings(page, 'General');
  await page.locator('[data-settings-group="notify"]').scrollIntoViewIfNeeded();
  await pause(page, 400);
};

/** What the core sends for a quit (chats of the mock world with a reason each). */
const askQuit = async (page, sessions) => {
  await page.evaluate((given) => {
    const of = (sessionId, title, ...busy) => ({ sessionId, title, busy });
    window.__monolithDevLifetime.quit(
      given ?? [
        of('m1', 'Map the session runtime', 'turn'),
        of('mr1', 'Keep the dev server up', 'background', 'schedule'),
        of('m2', '', 'card'),
        of('mx', 'Nightly audit', 'schedule'),
      ],
    );
  }, sessions);
  await page.locator('[data-quit]').waitFor({ timeout: 10_000 });
  await pause(page, 400);
};

/** A file with an edit that no save takes (`write-fails`) and no draft keeps (`drafts-full`). */
const dirtyFile = async (page) => {
  await pause(page, 600);
  await openFiles(page);
  await page.locator('[data-file-row="crates/monolith-pty/src/lib.rs"]').dblclick();
  await page.locator('[data-file-edit] .cm-content').waitFor({ timeout: 10_000 });
  await page.locator('[data-file-edit] .cm-content').click();
  await page.keyboard.type('// edited');
  await pause(page, 1600);
};

export const scenes = {
  'settings-window': mock('demo,autostart-on', (page) => showLifetimeRows(page)),
  'settings-window-blocked': mock('demo,autostart-blocked,notify-off', (page) => showLifetimeRows(page)),
  'settings-window-refused': mock('demo,autostart-refused,notify-unsupported', async (page) => {
    await showLifetimeRows(page);
    await page.locator('[data-setting-row="open-with-windows"] [role="switch"]').click();
    await pause(page, 300);
  }),
  'limit-notice': mock('demo,open:m1', async (page) => {
    await page.waitForFunction(() => window.__monolithDevAttention?.state);
    await pause(page, 700);
    await page.evaluate(() => {
      window.__monolithDevAttention.limitReset('Work');
      window.__monolithDevAttention.limitReset('Work', 'Opus');
    });
    await pause(page, 300);
  }),
  'tray-inbox': mock('demo,open:m1,card-permission', async (page) => {
    await page.waitForFunction(() => window.__monolithDevAttention?.state);
    await pause(page, 900);
    await page.evaluate(() => window.__monolithDevAttention.openInbox());
    await pause(page, 400);
  }),
  'search-quit': mock('demo', async (page) => openPalette(page, 'quit')),
  quit: mock('demo,act,run,attach:mr1,open:m1', async (page) => {
    await pause(page, 900);
    await askQuit(page);
  }),
  'quit-files': mock('demo,open:m1,write-fails,drafts-full', async (page) => {
    await dirtyFile(page);
    await askQuit(page, []);
  }),
  'quit-both': mock('demo,act,run,attach:mr1,open:m1,write-fails,drafts-full', async (page) => {
    await dirtyFile(page);
    await askQuit(page);
    await page.locator('[data-quit-confirm]').click();
    await pause(page, 600);
  }),
};
