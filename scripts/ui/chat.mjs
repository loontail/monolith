// Scenes of the chat (docs/design/redesign/chat.md): the transcript as the reference draws it, opened
// work and its steps, the lines a turn ends with, the dock's checklist and queue, a long turn and its
// frames, a fold that keeps what is read in place; and the chat's menu, branches and states.

import {
  findInChat,
  framesP95,
  longestFrame,
  mock,
  chatMenuItem,
  openChatMenu,
  openWork,
  pause,
  ref,
  renameChat,
  scrollChat,
  step,
} from './lib.mjs';

// ---- The reference (chat.md 2.0, 2.4 to 2.7, 2.17) ----

const LOG = '[role="log"][aria-label="Conversation"]';
/** The transcript as drawn: a 700 px column, the first message, the lines; the foot of a turn. */
const TRANSCRIPT = {
  'the column': { at: `${LOG} [data-key] > div`, w: 700 },
  'the first message': {
    at: `${LOG} [data-key]:first-child [data-measure="bubble"]`,
    w: 304,
    h: 38,
    text: true,
  },
  bubble: { h: 38, radius: 14 },
  'work-line': { h: 26 },
};
const FOOT = { ...TRANSCRIPT, foot: { h: 26 } };
const LIMIT = { ...FOOT, 'turn-notice': { w: 700, h: 42, radius: 8 } };
const MOVED = { ...FOOT, 'chat-divider': { h: 19 } };

/** Throws when a row of the conversation moved while `run` went on. */
const expectStill = async (page, run) => {
  const where = () =>
    page.evaluate((log) => {
      const list = document.querySelector(log);
      if (!list) return null;
      const top = list.getBoundingClientRect().top;
      const row = [...list.querySelectorAll('[data-key]')].find((r) => r.getBoundingClientRect().top >= top);
      return row ? { key: row.dataset.key, top: row.getBoundingClientRect().top } : null;
    }, LOG);
  const before = await where();
  if (!before) throw new Error('no row in view');
  await run();
  const after = await page.evaluate(
    ([log, key]) =>
      document.querySelector(`${log} [data-key="${CSS.escape(key)}"]`)?.getBoundingClientRect().top ?? null,
    [LOG, before.key],
  );
  if (after === null || Math.abs(after - before.top) > 1)
    throw new Error(`the row ${before.key} moved from ${before.top} to ${after}`);
};

/** Every cause a failed turn can have, each a scene (`chat-failed:<cause>`). */
const CAUSES = [
  'auth',
  'overloaded',
  'contextFull',
  'modelNotFound',
  'network',
  'maxTurns',
  'budget',
  'start',
  'exit',
  'other',
];

export const scenes = {
  ...ref('work', { sizes: TRANSCRIPT }),
  ...ref('one', { sizes: TRANSCRIPT }),
  ...ref('limit', { sizes: LIMIT }),
  ...ref('moved', { flags: 'moved', sizes: TRANSCRIPT }),
  ...ref('changes', { sizes: TRANSCRIPT }),

  // Opened work: the lines, a group of edits, one edit's change, a command and its output.
  'chat-work-open': mock('ref,open:done', async (page) => {
    await pause(page, 700);
    await openWork(page);
    await step(page, 'group').last().click();
    await pause(page, 200);
    await step(page, 'edit', 'session.rs').last().click();
    await pause(page, 400);
  }),
  'chat-work-command': mock('ref,open:done', async (page) => {
    await pause(page, 700);
    await openWork(page);
    await step(page, 'bash').last().click();
    await pause(page, 400);
    await scrollChat(page, 1);
  }),
  // Copy under the chat's last answer shows where the foot is pointed at.
  'chat-foot': mock('ref,open:done', async (page) => {
    await pause(page, 700);
    await page.locator('[data-turn-foot]').last().hover();
    await pause(page, 300);
  }),
  'chat-changed-files': mock('ref,open:done', async (page) => {
    await pause(page, 700);
    await page.locator('[data-changed-files]').last().click();
    await pause(page, 500);
  }),
  // "Started agents" opens the Agents panel on its agents.
  'chat-agents-line': mock('ref,open:working', async (page) => {
    await pause(page, 700);
    await page.locator('[data-agents-line]').last().click();
    await pause(page, 600);
    if ((await page.locator('[data-panel="agents"]').count()) === 0)
      throw new Error('the Agents panel did not open');
  }),

  // How a turn ends badly: one line, its words, the CLI's sentence, at most one action.
  ...Object.fromEntries(
    CAUSES.map((cause) => [
      `chat-failed-${cause}`,
      mock(`ref,chat-failed:${cause},open:limit`, (page) => pause(page, 700)),
    ]),
  ),

  // The dock: the checklist line, opened; a message in the queue.
  'chat-todos': mock('ref,chat-todos,open:working', async (page) => {
    await pause(page, 700);
    await page.locator('[data-todo-line] button[aria-expanded]').click();
    await pause(page, 300);
  }),
  'chat-queue': mock('ref,chat-queue,open:working', (page) => pause(page, 700)),

  // A turn of 2,000 steps is one line; it opens without a long frame and scrolls in budget.
  'chat-long': mock('ref,chat-long,open:done', async (page) => {
    await pause(page, 900);
    const line = page.locator(`${LOG} [data-work][aria-expanded="false"]`).last();
    await line.scrollIntoViewIfNeeded();
    const longest = await longestFrame(page, () => line.click());
    console.log(`ui-snapshot: opening 2,000 steps, longest frame ${longest.toFixed(1)} ms`);
    if (longest > 50) throw new Error(`opening 2,000 steps took a frame of ${longest.toFixed(1)} ms`);
    const scroller = page.getByRole('log', { name: 'Conversation' });
    const box = await scroller.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const measuring = framesP95(page, 180);
    for (let i = 0; i < 30; i++) {
      await page.mouse.wheel(0, -900);
      await page.waitForTimeout(16);
    }
    console.log(`ui-snapshot: scrolling 2,000 steps, rAF p95 ${(await measuring).toFixed(1)} ms`);
  }),

  // A fold never moves what is read: scrolled up while a reply streams and ends, nothing in view
  // moves; at the end again, the turn folds.
  'chat-fold-holds': mock('demo,working,open:m1', async (page) => {
    await pause(page, 1500);
    await scrollChat(page, 0.5);
    await pause(page, 400);
    await expectStill(page, () => pause(page, 9000));
    await page.getByRole('button', { name: 'To the end' }).click();
    await pause(page, 600);
  }),
  // Opening a line keeps it where it is.
  'chat-open-holds': mock('ref,chat-long,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 0.3);
    const line = page.locator(`${LOG} [data-work]`).first();
    await expectStill(page, async () => {
      await line.click();
      await pause(page, 400);
    });
  }),

  // The smallest window, with a panel beside the chat.
  'chat-narrow': mock('ref,bare,open:done,panel:changes', async (page, { resize }) => {
    await resize(900, 560);
    await pause(page, 600);
  }),

  // The chat menu, renaming, and what its items do (chat.md 2.3, 2.14, 2.15).
  'chat-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
  }),
  'chat-menu-light': mock('demo,theme:light,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
  }),
  // An empty chat: Branch, Open in terminal and Export say why they wait.
  'chat-menu-new': mock('demo,open:m6', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Branch/ }).hover();
    await pause(page, 900);
  }),
  'chat-menu-archived': mock('demo,archived,open:m3', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
  }),
  'chat-rename': mock('demo,open:m1', async (page) => {
    await renameChat(page);
    await pause(page, 300);
  }),
  // Archive at once: New chat of the project, the notice with Undo.
  'chat-archive': mock('demo,open:m2', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Archive/);
    await pause(page, 900);
  }),
  // While a turn runs it asks first and lists what stops.
  'chat-archive-ask': mock('demo,queued,open:m1', async (page) => {
    await pause(page, 900);
    await chatMenuItem(page, /^Archive/);
    await pause(page, 600);
  }),
  'chat-archive-ask-light': mock('demo,queued,theme:light,open:m1', async (page) => {
    await pause(page, 900);
    await chatMenuItem(page, /^Archive/);
    await pause(page, 600);
  }),
  // An archived chat opened from Search: the bar in place of the composer.
  'chat-archived': mock('demo,archived,open:m3', (page) => pause(page, 800)),
  'chat-archived-light': mock('demo,archived,theme:light,open:m3', (page) => pause(page, 800)),
  // The first archive pass says so once, with Undo.
  'chat-archive-pass': mock('demo,archive-pass', (page) => pause(page, 1800)),
  'chat-export': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Export/);
    await pause(page, 900);
  }),
  'chat-delete': mock('demo,archived,open:m3', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Delete/);
    await pause(page, 500);
  }),
  // Open in terminal: the chat's CLI in a tab of the panel, the bar in place of the composer.
  'chat-terminal-open': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Open in terminal/);
    await page.locator('[data-bar="terminal"]').waitFor();
    await pause(page, 900);
  }),
  'chat-terminal-ask': mock('demo,queued,open:m1', async (page) => {
    await pause(page, 900);
    await chatMenuItem(page, /^Open in terminal/);
    await pause(page, 600);
  }),
  // Open since before the window: Show terminal brings its tab.
  'chat-terminal': mock('demo,chat-terminal,open:m1', async (page) => {
    await page.locator('[data-bar="terminal"]').waitFor();
    await pause(page, 600);
  }),
  'chat-terminal-light': mock('demo,chat-terminal,theme:light,open:m1', async (page) => {
    await page.locator('[data-bar="terminal"]').waitFor();
    await pause(page, 600);
  }),
  'chat-terminal-show': mock('demo,chat-terminal,open:m1', async (page) => {
    await page.locator('[data-bar="terminal"]').waitFor();
    await page.getByRole('button', { name: 'Show terminal' }).click();
    await pause(page, 900);
  }),
  // Its end: the composer comes back under "Continued in the terminal".
  'chat-terminal-end': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Open in terminal/);
    await page.locator('[data-bar="terminal"]').waitFor();
    await pause(page, 600);
    await page.keyboard.type('/exit');
    await page.keyboard.press('Enter');
    await page.locator('[data-divider="terminal"]').waitFor();
    await scrollChat(page, 1);
    await pause(page, 600);
  }),
  // Branch from here is in the menu of the chat's last message.
  'branch-here': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    const last = await findInChat(page, page.locator('[data-user-message] [data-measure="bubble"]'));
    await last.click({ button: 'right' });
    await pause(page, 400);
  }),
  'branch-chat': mock('demo,branched,open:m7', (page) => pause(page, 1200)),
  'branch-lineage-top': mock('demo,branched,open:m7', async (page) => {
    await pause(page, 1200);
    await page.locator(LOG).evaluate((el) => el.scrollTo({ top: 0 }));
    await pause(page, 600);
  }),
  'chat-starting': mock('starting,open:m1', (page) => pause(page, 500)),
  'chat-exited': mock('open:m4', (page) => pause(page, 500)),
  'chat-error': mock('error,open:m5', (page) => pause(page, 500)),
  'usage-report': mock('demo,usage-report,open:m1', async (page) => {
    await pause(page, 700);
    await scrollChat(page, 1);
  }),

  // The frame budget while a long chat streams fast (brief 11: rAF p95 < 16 ms).
  perf: mock('perf,open:m1', async (page) => {
    await pause(page, 1200);
    const p95 = await framesP95(page, 300);
    console.log(`ui-snapshot: streaming rAF p95 ${p95.toFixed(1)} ms`);
  }),
};
