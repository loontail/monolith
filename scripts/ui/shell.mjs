// Scenes of the shell (docs/design/redesign/shell.md): the window, its strip, the + menu, the side
// bar, the right panel's frame, the terminal and the Inbox's place.

import { mock, openFirstChat, openPanel, pause, ref } from './lib.mjs';

// ---- What the shell measures, as the reference does ----

const SIDE_BAR = {
  'title-left': { w: 272, h: 44 },
  'side-bar': { w: 272, h: 856 },
  'side-row': { w: 255, h: 30, radius: 6 },
  'side-projects': { w: 255, h: 48 },
};
const TITLE = {
  'title-bar': { w: 1440, h: 44 },
  'title-toggle': { w: 30, h: 30, radius: 6 },
  'title-terminal': { w: 30, h: 30, radius: 6 },
  'window-control': { w: 44, h: 44 },
  tab: { h: 30, radius: 6 },
  'tab-plus': { w: 37, h: 30, radius: 6 },
};
const WINDOW = { ...TITLE, ...SIDE_BAR };
/** Beside a chat, a file or a document: their header, and the four buttons. */
const HEADER = { header: { h: 46 }, 'panel-button': { w: 34, h: 30, radius: 6 } };
const PANEL = { panel: { w: 392, h: 856 }, 'panel-header': { h: 46 } };
const PLUS = { 'plus-menu': { w: 200, h: 122, radius: 12 }, 'plus-row': { w: 186, h: 36, radius: 6 } };
const PLUS_FILE = {
  'plus-menu': { w: 330, h: 352.25, radius: 12 },
  'plus-field': { w: 312, h: 34, radius: 8 },
  'plus-row': { w: 316, h: 36, radius: 6 },
};
const PLUS_GIT = { 'plus-menu': { w: 250, radius: 12 }, 'plus-row': { w: 236, h: 36, radius: 6 } };
const TERMINAL = {
  terminal: { w: 776, h: 210 },
  'terminal-head': { h: 42 },
  'terminal-tab': { h: 26, radius: 8 },
};

// ---- A strip with more tabs than fit ----

const PROJECTS = ['atlas', 'billing-api', 'web-admin', 'loontail-launcher'];
const FILES = ['crates/pty/src/lib.rs', 'crates/runtime/src/session.rs', 'README.md', 'Cargo.toml'];
const MANY = [
  ...PROJECTS.map((id) => `git=${id}`),
  ...FILES.map((path) => `file=atlas/${path}`),
  'browser=localhost:5173',
  'browser=localhost:3000',
].join('+');

const tabIds = (page) =>
  page.locator('[role="tablist"] [data-tab-id]').evaluateAll((all) => all.map((el) => el.dataset.tabId));

/** The focus is in an open card of the chat on screen, and stays there. */
const expectFocusInCard = async (page, what) => {
  const card = '[data-center-view="chat"]:not([inert]) [data-card-status="open"]';
  await page.locator(card).first().waitFor({ timeout: 10_000 });
  // What else wants the focus of a chat that opens has taken it by now.
  await pause(page, 700);
  const at = await page.evaluate(
    (sel) => (document.activeElement?.closest(sel) ? null : (document.activeElement?.outerHTML ?? 'nothing')),
    card,
  );
  if (at !== null) throw new Error(`${what}: the focus is not in the card but on ${at.slice(0, 120)}`);
};
/** The chat of the first tab. */
const shownChat = (page) =>
  page.locator('[data-center-view="chat"]:not([inert]) section[aria-label]').getAttribute('aria-label');

export const scenes = {
  ...ref('work', { sizes: { ...WINDOW, ...HEADER, ...PANEL } }),
  ...ref('plus', { sizes: { ...WINDOW, ...HEADER, ...PLUS } }),
  ...ref('plusf', { sizes: { ...WINDOW, ...HEADER, ...PLUS_FILE } }),
  ...ref('plusg', { sizes: { ...WINDOW, ...HEADER, ...PLUS_GIT } }),
  ...ref('tabs', { sizes: WINDOW }),
  ...ref('bare', { sizes: { ...TITLE, ...HEADER } }),
  ...ref('inbox', { sizes: WINDOW }),
  ...ref('new', { sizes: WINDOW }),
  ...ref('files', { sizes: { ...WINDOW, ...HEADER, ...PANEL } }),
  ...ref('term', { sizes: { ...WINDOW, ...HEADER, ...PANEL, ...TERMINAL } }),

  // The running app.
  home: async () => {},
  inbox: async (page) => {
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page);
  },
  tooltip: async (page) => {
    await page.getByRole('button', { name: /^Hide sidebar/ }).hover();
    await pause(page, 700);
  },
  narrow: async (page, { resize }) => {
    await resize(900, 560);
    await pause(page, 400);
  },
  'narrow-chat': async (page, { resize }) => {
    await resize(900, 560);
    await openFirstChat(page);
    await openPanel(page, 'agents');
  },

  // The side bar's lists.
  'sidebar-tree': mock('card-permission,open:m2', (page) => pause(page, 700)),
  'sidebar-collapsed': mock('card-permission,open:m6', async (page) => {
    await pause(page, 500);
    const monolith = page.getByRole('button', { name: 'monolith', exact: true });
    if ((await monolith.getAttribute('aria-expanded')) === 'true') await monolith.click();
    await pause(page, 400);
  }),
  'sidebar-states': mock('sidebar-states,unseen:m3', (page) => pause(page, 500)),
  'sidebar-states-collapsed': mock('sidebar-states,unseen:m3,open:m5', async (page) => {
    await page.getByRole('button', { name: 'loontail-launcher', exact: true }).click();
    // Away from the row: its hover is not the state shown.
    await page.mouse.move(700, 700);
    await pause(page, 600);
  }),

  // The right panel and a full strip in the smallest window.
  'panel-narrow': mock('demo,open:m1,panel:files,narrow', (page) => pause(page, 900)),
  'tabs-many': mock(`ref,open:done,tabs:${MANY},narrow`, (page) => pause(page, 900)),
  // A reload brings the tabs back, all but web pages.
  'layout-reload': mock('ref,open:done,tabs:git=atlas+file=atlas/README.md,panel:files', async (page) => {
    await pause(page, 900);
    const before = await tabIds(page);
    const url = new URL(page.url());
    url.searchParams.set('devMocks', 'ref,keep-layout');
    await page.goto(url.href, { waitUntil: 'load' });
    await pause(page, 900);
    const after = await tabIds(page);
    if (before.join() !== after.join())
      throw new Error(`the tabs after a reload: ${after.join(', ')}, not ${before.join(', ')}`);
  }),

  // Ctrl+J and a row of the Inbox open a chat for its card, which takes the focus.
  'needs-you-next': mock('ref,open:done,tabs:git=atlas+chat', async (page) => {
    await pause(page, 900);
    const seen = [];
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Control+KeyJ');
      await expectFocusInCard(page, `press ${i + 1}`);
      seen.push(await shownChat(page));
    }
    if (seen[0] === seen[1] || seen[0] !== seen[2])
      throw new Error(`Ctrl+J goes through the waiting chats, around the end: ${seen.join(', ')}`);
    // Pressed on another tab, for the chat that is open already.
    await page.locator('[data-tab-kind="git"]').click();
    await page.keyboard.press('Control+KeyJ');
    await expectFocusInCard(page, 'from the Git tab');
    for (const id of ['decide', 'invoice', 'invoice']) {
      await page.getByRole('button', { name: /^Inbox/ }).click();
      await page.locator(`[data-inbox-row="${id}"]`).click();
      await expectFocusInCard(page, `the Inbox's row of ${id}`);
    }
    // A chat that is opened to write in has its composer.
    await page.locator('[data-chat-row="done"]').click();
    await pause(page, 700);
    if (!(await page.evaluate(() => document.activeElement?.matches('textarea'))))
      throw new Error('the composer of a chat the user opened has no focus');
    await page.keyboard.press('Control+KeyJ');
    await expectFocusInCard(page, 'the last press');
  }),
  // The chats and projects cannot be read at the start: "Try again" brings back them and the tabs.
  'start-failed': mock('ref,open:done,tabs:git=atlas+file=atlas/README.md', async (page, { shot }) => {
    await pause(page, 900);
    const before = await tabIds(page);
    const url = new URL(page.url());
    url.searchParams.set('devMocks', 'ref,keep-layout,lists-locked');
    await page.goto(url.href, { waitUntil: 'load' });
    await page.locator('[data-side-failed]').waitFor({ timeout: 10_000 });
    await pause(page, 900);
    await shot('start-failed-home');
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page, 400);
    await shot('start-failed-inbox');
    await page.locator('[data-inbox]').getByRole('button', { name: 'Try again' }).click();
    await page.locator('[data-chat-row="done"]').waitFor({ timeout: 10_000 });
    await pause(page, 900);
    if ((await page.locator('[data-inbox] [role="alert"], [data-side-failed]').count()) > 0)
      throw new Error('what was read still shows as failed');
    if ((await page.locator('[data-inbox-row]').count()) === 0)
      throw new Error('the Inbox has no rows after the retry');
    const after = (await tabIds(page)).filter((id) => id !== 'inbox');
    if (before.join() !== after.join())
      throw new Error(`the tabs after the retry: ${after.join(', ')}, not ${before.join(', ')}`);
  }),

  // Nothing yet: no account, no project, no chat.
  'empty-mocks': mock('empty', (page) => pause(page, 300)),
};
