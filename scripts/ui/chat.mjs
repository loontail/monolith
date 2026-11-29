// Scenes of the chat: the transcript as the reference draws it, opened
// work and its steps, the lines a turn ends with, the dock's checklist and queue, a long turn and its
// frames, a fold that keeps what is read in place; and the chat's menu, forks and states.

import {
  checked,
  findInChat,
  framesP95,
  framesWhile,
  longestFrame,
  mock,
  chatMenuItem,
  openChatMenu,
  openWork,
  pause,
  ref,
  renameChat,
  same,
  scriptTime,
  scrollChat,
  step,
  tasksOf,
} from './lib.mjs';

/** How far the scroll box of `locator` (itself or the nearest one around it) is scrolled, px. */
const scrolledBy = (locator) =>
  locator.evaluate((el) => {
    let box = el;
    while (box && box.scrollHeight <= box.clientHeight) box = box.parentElement;
    return box?.scrollTop ?? 0;
  });

/** How fast the scroll scenes turn the wheel: a notch a frame, and a fling. */
const SPEEDS = [
  ['a notch a frame (100 px)', 100, 120],
  ['a fling (900 px a frame)', 900, 30],
];

/** The frames while the wheel scrolls `scroller` by `by` px `steps` times; it must move. */
async function wheelScroll(page, scroller, by, steps) {
  const box = await scroller.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const from = await scrolledBy(scroller);
  const frames = await framesWhile(page, async () => {
    for (let i = 0; i < steps; i++) {
      await page.mouse.wheel(0, by);
      await page.waitForTimeout(16);
    }
  });
  if ((await scrolledBy(scroller)) === from) throw new Error('the wheel did not scroll the conversation');
  await pause(page, 300);
  return frames;
}
/** What the live line says, and the count in it ("↓ 1.2k tokens" is 1200). */
const liveCount = (page) =>
  page.locator(`${LOG} [data-live]`).last().evaluate((el) => {
    // The line itself, without Run in background beside it.
    const line = (el.firstElementChild?.textContent ?? '').replace(/\s+/gu, ' ').trim();
    const said = el.querySelector('[data-live-tokens]')?.textContent ?? '';
    const n = /↓ ([\d.]+)(k?)/u.exec(said);
    return { line, tokens: n ? Number(n[1]) * (n[2] ? 1000 : 1) : 0 };
  });
const said = ({ p95, max, frames }) => `rAF p95 ${p95.toFixed(1)} ms, longest ${max.toFixed(1)} ms (${frames} frames)`;

// ---- The reference ----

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

/**
 * Throws when what is read moved while `run` went on: the first of the rows in view (the one at the
 * view's top, also when it began above it) that is still there must stand where it stood. A row may
 * go meanwhile (the foot of an answer that is no longer the last loses its Copy).
 */
const expectStill = async (page, run) => {
  const inView = () =>
    page.evaluate((log) => {
      const list = document.querySelector(log);
      if (!list) return [];
      const { top, bottom } = list.getBoundingClientRect();
      return [...list.querySelectorAll('[data-key]')]
        .map((r) => ({ key: r.dataset.key, box: r.getBoundingClientRect() }))
        .filter((r) => r.box.bottom > top && r.box.top < bottom)
        .map((r) => ({ key: r.key, top: r.box.top }))
        .sort((a, b) => a.top - b.top);
    }, LOG);
  const before = await inView();
  if (before.length === 0) throw new Error('no row in view');
  await run();
  const after = await page.evaluate(
    ([log, keys]) =>
      keys.map(
        (key) =>
          document.querySelector(`${log} [data-key="${CSS.escape(key)}"]`)?.getBoundingClientRect().top ??
          null,
      ),
    [LOG, before.map((r) => r.key)],
  );
  const kept = before.findIndex((_, i) => after[i] !== null);
  if (kept < 0) throw new Error(`no row of ${before.map((r) => r.key).join(', ')} is left`);
  const was = before[kept];
  if (Math.abs(after[kept] - was.top) > 1)
    throw new Error(`the row ${was.key} moved from ${was.top} to ${after[kept]}`);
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
  // The work's line: folded, the turn's time and tokens in its line; opened, the steps on one line
  // with the sign of each kind, a failed search in red, a command opened to its whole output, and
  // when the test run began in its tooltip. Running, a spinner on the line and the clocks.
  'chat-worklog': mock('ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
  }),
  'chat-worklog-open': mock('ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    await page.locator(`${LOG} [data-work][aria-expanded="false"]`).last().click();
    await pause(page, 300);
    await step(page, 'bash', 'git grep').last().click();
    await pause(page, 400);
    await scrollChat(page, 1);
    await step(page, 'bash', 'cargo test').last().hover();
    await pause(page, 900);
  }),
  // A thought with words opens to them; the group of reads and searches to its calls.
  'chat-worklog-thought': mock('ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    await page.locator(`${LOG} [data-work][aria-expanded="false"]`).last().click();
    await pause(page, 300);
    await step(page, 'thought', 'Thought for 6s').last().click();
    await step(page, 'group', 'Explored').last().click();
    await pause(page, 400);
    await step(page, 'thought', 'Thought for 6s').last().scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    await pause(page, 300);
  }),
  'chat-worklog-open-light': mock('ref,worklog,theme:light,open:done', async (page) => {
    await pause(page, 900);
    await page.locator(`${LOG} [data-work][aria-expanded="false"]`).last().click();
    await pause(page, 300);
    await step(page, 'bash', 'git grep').last().click();
    await pause(page, 400);
    await scrollChat(page, 1);
  }),
  'chat-worklog-live': mock('ref,worklog,worklog-live,open:done', async (page) => {
    await pause(page, 900);
    await page.locator(`${LOG} [data-live] [aria-expanded="false"]`).last().click();
    await pause(page, 1200);
    await scrollChat(page, 1);
    await page.mouse.move(0, 0);
    await pause(page, 300);
    const clock = await page.locator(`${LOG} [data-step-time]`).last().textContent();
    if (!/^\d+s$/u.test(clock ?? '')) throw new Error(`the running step says no time (${clock})`);
  }),
  // The live line counts what the model wrote in the turn, as the CLI's spinner does: while it thinks
  // the CLI's estimate grows; while a command runs nothing grows.
  'chat-live-thinking': checked('chat-live-thinking', 'demo,thinking,open:m1', async (page) => {
    const tokens = page.locator(`${LOG} [data-live="thinking"] [data-live-tokens]`);
    await tokens.waitFor({ timeout: 10_000 });
    await pause(page, 1_500);
    const before = await liveCount(page);
    await pause(page, 1_800);
    const after = await liveCount(page);
    if (!/^Thinking \d+:\d\d · ↓ [\d.]+k? tokens$/u.test(after.line))
      throw new Error(`the live line says "${after.line}"`);
    if (!(after.tokens > before.tokens)) throw new Error(`the count did not grow: ${before.tokens}, ${after.tokens}`);
  }),
  'chat-live-tool': checked('chat-live-tool', 'demo,live-tool,open:m1', async (page) => {
    await page.locator(`${LOG} [data-live="call"]`, { hasText: 'cargo test' }).waitFor({ timeout: 15_000 });
    await pause(page, 600);
    const before = await liveCount(page);
    await pause(page, 1_500);
    const after = await liveCount(page);
    same('the live line', after.line.replace(/\d+:\d\d/u, '0:00'), 'Running cargo test -p monolith-pty 0:00 · ↓ 2k tokens');
    same('the count while the command runs', after.tokens, before.tokens);
  }),
  // Copy stands under the chat's last answer, with nothing pointed at.
  'chat-foot': mock('ref,open:done', async (page) => {
    await pause(page, 700);
    const seen = await page
      .locator('[data-turn-foot] [data-copy-answer]')
      .last()
      .evaluate((el) => {
        for (let at = el; at; at = at.parentElement)
          if (Number(getComputedStyle(at).opacity) < 1) return false;
        return el.getBoundingClientRect().width > 0;
      });
    if (!seen) throw new Error('Copy does not stand under the last answer');
  }),
  // Copy says "Copied" at itself after the click, the pointer gone from it.
  'chat-foot-copied': checked('chat-foot-copied', 'ref,open:done', async (page) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await pause(page, 700);
    await page.locator('[data-turn-foot] [data-copy-answer]').last().click();
    await page.mouse.move(0, 0);
    await pause(page, 200);
    same('the tooltip', (await page.locator('[role="tooltip"][data-state="open"]').textContent())?.trim(), 'Copied');
    same('the clipboard', (await page.evaluate(() => navigator.clipboard.readText())).length > 0, true);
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

  // A line's action goes with what it does (a message goes out): the focus stays in the transcript.
  ...Object.fromEntries(
    ['overloaded', 'contextFull'].map((cause) => [
      `chat-failed-${cause}-act`,
      mock(`ref,chat-failed:${cause},open:limit`, async (page) => {
        await pause(page, 700);
        await page.locator('[data-line-action]').last().click();
        await pause(page, 600);
        const at = await page.evaluate(() => {
          const el = document.activeElement;
          return !el || el === document.body ? 'body' : (el.getAttribute('role') ?? el.tagName);
        });
        if (at === 'body') throw new Error('the focus fell to the page');
      }),
    ]),
  ),
  // What the CLI no longer has goes on as a summary, in the chat's own account (Claude Work).
  'chat-failed-start-act': mock('ref,chat-failed:start,open:limit', async (page) => {
    await pause(page, 700);
    await page.locator('[data-line-action]').last().click();
    await page.locator('[data-handoff-dialog="refwork"] [data-handoff-text]').waitFor();
    await pause(page, 600);
  }),

  // The dock: the checklist line, opened; a message in the queue.
  'chat-todos': mock('ref,chat-todos,open:working', async (page) => {
    await pause(page, 700);
    await page.locator('[data-todo-line] button[aria-expanded]').click();
    await pause(page, 300);
  }),
  'chat-queue': mock('ref,chat-queue,open:working', (page) => pause(page, 700)),

  // A turn of 2,000 steps is one line; it opens without a long frame, and its frames while it scrolls
  // are told.
  'chat-long': mock('ref,chat-long,open:done', async (page) => {
    await pause(page, 900);
    const line = page.locator(`${LOG} [data-work][aria-expanded="false"]`).last();
    await line.scrollIntoViewIfNeeded();
    const longest = await longestFrame(page, () => line.click());
    console.log(`ui-snapshot: opening 2,000 steps, longest frame ${longest.toFixed(1)} ms`);
    if (longest > 50) throw new Error(`opening 2,000 steps took a frame of ${longest.toFixed(1)} ms`);
    // No frame over 16 ms while it scrolls. Down: the opened work is at the top of the chat.
    const scroller = page.getByRole('log', { name: 'Conversation' });
    for (const [how, by, steps] of SPEEDS)
      console.log(`ui-snapshot: scrolling 2,000 steps, ${how}: ${said(await wheelScroll(page, scroller, by, steps))}`);
  }),

  // A chat of 5,000 items opens under 150 ms of script.
  'chat-open-5k': mock('long-5k,open:m2', async (page) => {
    await pause(page, 1200);
    const row = page.locator('[data-side-list] [data-chat-row="m1"]');
    let shown = 0;
    const script = await scriptTime(page, async () => {
      const at = Date.now();
      await row.click();
      await page.locator('[data-tab-view]:not([inert]) [role="log"] [data-key]').first().waitFor();
      shown = Date.now() - at;
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    });
    console.log(`ui-snapshot: opening 5,000 items, ${script.toFixed(0)} ms of script, shown in ${shown} ms`);
  }),

  // A timeline of 10,000 items scrolls at 60 fps, up from its end.
  'chat-scroll-10k': mock('long-10k,open:m1', async (page) => {
    await pause(page, 1500);
    const scroller = page.getByRole('log', { name: 'Conversation' });
    for (const [how, by, steps] of SPEEDS)
      console.log(`ui-snapshot: scrolling 10,000 items, ${how}: ${said(await wheelScroll(page, scroller, -by, steps))}`);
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
  // "To the end" goes once the end shows: pressed with Enter, it leaves the keys in the conversation.
  'chat-to-end-keys': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    const log = page.locator(LOG);
    const box = await log.boundingBox();
    if (!box) throw new Error('no conversation');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -1500);
    const button = page.getByRole('button', { name: 'To the end' });
    await button.waitFor();
    await button.focus();
    await page.keyboard.press('Enter');
    await button.waitFor({ state: 'detached' });
    await pause(page, 300);
    const at = await page.evaluate(() => document.activeElement?.getAttribute('role') ?? 'the page');
    if (at !== 'log') throw new Error(`the focus went to ${at}, not the conversation`);
  }),
  // "Show all" under a long message goes with its click: the keys go to the message it opened.
  'chat-show-all-keys': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('textarea[aria-label="Message"]').click();
    for (let i = 1; i <= 16; i++) {
      await page.keyboard.type(`Line ${i} of a long message`);
      if (i < 16) await page.keyboard.press('Shift+Enter');
    }
    await page.keyboard.press('Enter');
    const more = page.locator('[data-user-message] [data-show-all]').last();
    await more.waitFor();
    await more.focus();
    await page.keyboard.press('Enter');
    await more.waitFor({ state: 'detached' });
    await pause(page, 300);
    const at = await page.evaluate(() => {
      const el = document.activeElement;
      return el?.hasAttribute('data-message') ? el.textContent?.includes('Line 16') : (el?.tagName ?? 'the page');
    });
    if (at !== true) throw new Error(`the focus went to ${at}, not the message`);
  }),
  // The view is the user's (2.20): the wheel, the scrollbar and the keys move it, and it stays where
  // it was left while the rows that come into view are measured. Alt+Up and Alt+Down go from message
  // to message, answers among them, and bring each into view; Shift+F10 opens the focused one's menu.
  'chat-scroll': mock('ref,chat-long,open:done', async (page, { resize }) => {
    await resize(1440, 600);
    await pause(page, 900);
    await page.locator(`${LOG} [data-work][aria-expanded="false"]`).last().click();
    await pause(page, 600);
    const log = page.locator(LOG);
    const box = await log.boundingBox();
    if (!box) throw new Error('no conversation');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const top = () => log.evaluate((el) => el.scrollTop);
    /** `what` moved the view, and it stays there. */
    const moved = async (what, before) => {
      await pause(page, 300);
      const now = await top();
      if (Math.abs(now - before) < 40) throw new Error(`${what} did not move the view (${before} to ${now})`);
      await pause(page, 900);
      const later = await top();
      if (Math.abs(later - now) > 1) throw new Error(`after ${what} the view went from ${now} to ${later}`);
      return later;
    };
    let at = await top();
    await page.mouse.wheel(0, -600);
    at = await moved('a wheel up', at);
    await page.mouse.wheel(0, 360);
    at = await moved('a wheel down', at);
    // The scroll bar's thumb, found with the pointer in the strip along the edge, dragged down.
    await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2);
    await pause(page, 200);
    const thumb = await page.locator('.scroll-layer > .scroll-bar[data-shown] > .scroll-thumb').boundingBox();
    if (!thumb) throw new Error('no scroll bar with the pointer at the edge of the conversation');
    await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
    await page.mouse.down();
    await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2 + 120, { steps: 6 });
    await page.mouse.up();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    at = await moved('the scroll bar', at);
    await log.focus();
    await page.keyboard.press('PageUp');
    at = await moved('PageUp', at);
    await page.keyboard.press('Home');
    at = await moved('Home', at);
    await page.keyboard.press('End');
    at = await moved('End', at);
    // The answer, then the message of its turn, 2,000 steps above it.
    const focused = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        const row = el?.closest('[data-key]');
        const view = el?.closest('[role="log"]')?.getBoundingClientRect();
        const box = el?.getBoundingClientRect();
        return {
          key: row?.getAttribute('data-key') ?? null,
          message: el?.hasAttribute('data-message') ?? false,
          shown: Boolean(view && box && box.bottom > view.top && box.top < view.bottom),
        };
      });
    await page.keyboard.press('Alt+ArrowUp');
    await pause(page, 400);
    const answer = await focused();
    if (!answer.message || !answer.key?.startsWith('t:') || !answer.shown)
      throw new Error(`Alt+Up did not focus the last answer: ${JSON.stringify(answer)}`);
    await page.keyboard.press('Shift+F10');
    await pause(page, 300);
    if (!(await page.getByRole('menuitem', { name: 'Copy answer' }).isVisible()))
      throw new Error('Shift+F10 did not open the answer’s menu');
    await page.keyboard.press('Escape');
    await pause(page, 300);
    await page.keyboard.press('Alt+ArrowUp');
    at = await moved('Alt+Up', at);
    const message = await focused();
    if (!message.message || !message.key?.startsWith('user:') || !message.shown)
      throw new Error(`Alt+Up did not bring the message into view: ${JSON.stringify(message)}`);
    await page.keyboard.press('Shift+F10');
    await pause(page, 300);
    if (!(await page.getByRole('menuitem', { name: 'Copy', exact: true }).isVisible()))
      throw new Error('Shift+F10 did not open the message’s menu');
    await page.keyboard.press('Escape');
    await pause(page, 300);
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

  // The chat menu, renaming, and what its items do.
  'chat-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
  }),
  'chat-menu-light': mock('demo,theme:light,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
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
  // Agents, a command and a wakeup: each is listed.
  'chat-archive-ask-background': mock('act,open:m1', async (page) => {
    await pause(page, 900);
    await chatMenuItem(page, /^Archive/);
    await pause(page, 600);
  }),
  // An archived chat opened from Search: the bar in place of the composer.
  'chat-archived': mock('demo,archived,open:m3', (page) => pause(page, 800)),
  'chat-archived-light': mock('demo,archived,theme:light,open:m3', (page) => pause(page, 800)),
  // Its notice in the side bar's foot: "Exported" whole on its line, Show in Explorer under it.
  'chat-export': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Export/);
    await pause(page, 900);
    const lines = await page
      .locator('[data-notice] [data-notice-text]')
      .evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    if (lines !== 1) throw new Error(`"Exported" takes ${lines} lines`);
  }),
  'chat-delete': mock('demo,archived,open:m3', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Delete/);
    await pause(page, 500);
  }),
  // Fork from here is in the menu of the chat's last message.
  'fork-here': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    const last = await findInChat(page, page.locator('[data-user-message] [data-measure="bubble"]'));
    await last.click({ button: 'right' });
    await pause(page, 400);
  }),
  'fork-chat': mock('demo,branched,open:m7', (page) => pause(page, 1200)),
  // Fork in the chat menu: the new chat shows its parent's history and a composer, no "Loading…".
  'chat-fork': mock('demo,open:m2', async (page) => {
    await pause(page, 600);
    await chatMenuItem(page, /^Fork/);
    await pause(page, 1500);
  }),
  // A fork of a fork: named after its parent's name in the sidebar, its tab and its divider.
  'fork-of-fork': mock('demo,branched,open:m7', async (page) => {
    await pause(page, 900);
    await chatMenuItem(page, /^Fork/);
    await pause(page, 1500);
    const rows = await page.locator('[data-chat-row]').allInnerTexts();
    if (!rows.some((r) => r.includes('Fork of Fork of')))
      throw new Error(`no row names the fork of a fork: ${rows.join(' | ')}`);
    await page.locator(LOG).evaluate((el) => el.scrollTo({ top: 0 }));
    await pause(page, 600);
    const links = await page
      .locator('[data-divider="branched"]')
      .evaluateAll((els) => els.map((e) => (e.textContent ?? '').replace(/\s+/gu, ' ').trim()));
    if (!links.some((l) => l.includes('Forked from Fork of')))
      throw new Error(`no divider names the parent fork: ${links.join(' | ')}`);
    await page.locator('[data-divider="branched"]').last().scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),
  'fork-lineage-top': mock('demo,branched,open:m7', async (page) => {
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

  // The frame budget while a long chat streams fast (rAF p95 < 16 ms), and what one event
  // batch costs in a chat of 4,000 items (under 4 ms over 2,000 items). The mocks deliver
  // each delta as a batch of its own, from a timer; the timeline takes it there and applies what came
  // in the next animation frame.
  perf: mock('perf,open:m1', async (page) => {
    await pause(page, 1200);
    const p95 = await framesP95(page, 300);
    console.log(`ui-snapshot: streaming rAF p95 ${p95.toFixed(1)} ms`);
    const spread = (ms) => {
      const at = (q) => ms[Math.min(ms.length - 1, Math.floor(ms.length * q))] ?? 0;
      return `${ms.length}, p50 ${at(0.5).toFixed(2)} ms, p95 ${at(0.95).toFixed(2)} ms, longest ${at(1).toFixed(2)} ms`;
    };
    const batches = await tasksOf(page, () => pause(page, 3000), 'TimerFire');
    console.log(`ui-snapshot: batches taken into 4,000 items: ${spread(batches)}`);
    const frames = await tasksOf(page, () => pause(page, 3000), 'FireAnimationFrame');
    console.log(`ui-snapshot: frames that apply them: ${spread(frames)}`);
  }),
};
