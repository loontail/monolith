// Scenes of the chat: the transcript as a journal of messages (thoughts, answers, a window per
// call shown whole on its "Show all"), the lines a turn ends with, the dock's checklist and queue, a
// long turn and its frames, a view that keeps what is read in place; and the chat's menu, forks and
// states.

import {
  checked,
  findInChat,
  framesP95,
  framesWhile,
  longestFrame,
  mock,
  chatMenuItem,
  openChatMenu,
  pause,
  ref,
  renameChat,
  same,
  scriptTime,
  scrollChat,
  showWhole,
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
/** What the line under the thought that streams says, and its estimate ("≈1,240 tokens" is 1240). */
const thoughtCount = (page) =>
  page.locator(`${LOG} [data-thought="live"] [data-message-meta]`).last().evaluate((el) => {
    const line = (el.textContent ?? '').replace(/\s+/gu, ' ').trim();
    const n = /≈([\d,]+) tokens/u.exec(line);
    return { line, tokens: n ? Number(n[1].replaceAll(',', '')) : 0 };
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
};
/** A turn's end stands under its last message now: the reference's screens measure no foot of their own. */
const FOOT = TRANSCRIPT;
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

  // A window shown whole: an edit's change, a command's output.
  'chat-work-open': mock('ref,open:done', async (page) => {
    await pause(page, 700);
    await showWhole(page, 'edit', 'session.rs');
    await pause(page, 400);
  }),
  'chat-work-command': mock('ref,open:done', async (page) => {
    await pause(page, 700);
    await showWhole(page, 'bash');
    await pause(page, 400);
    await scrollChat(page, 1);
  }),
  // The journal of a turn: a message per event, in order. Its end, then its middle with the pointer
  // on an answer (Copy and Fork show under it), a thought in words with its time and estimate, the
  // same in Fog. Running, the test run's window with its spinner, bar and clock.
  'chat-worklog': mock('ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
  }),
  'chat-worklog-open': mock('ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    const answer = await findInChat(page, page.locator(`${LOG} [data-answer-message]`, { hasText: 'every caller' }));
    await answer.hover();
    await pause(page, 400);
    const shown = await answer.locator('[data-message-actions]').evaluate((el) => getComputedStyle(el).opacity);
    if (shown !== '1') throw new Error(`Copy and Fork do not show under the pointer (opacity ${shown})`);
  }),
  'chat-worklog-thought': mock('ref,worklog,open:done', async (page) => {
    await pause(page, 900);
    const thought = await findInChat(page, page.locator(`${LOG} [data-thought="done"]`).first());
    await thought.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    await pause(page, 300);
    const meta = (await thought.locator('[data-message-meta]').textContent())?.trim() ?? '';
    if (!/^\d+s · ≈[\d,]+ tokens$/u.test(meta)) throw new Error(`the thought says "${meta}"`);
  }),
  'chat-worklog-open-light': mock('ref,worklog,theme:light,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 0.6);
  }),
  'chat-worklog-live': mock('ref,worklog,worklog-live,open:done', async (page) => {
    await pause(page, 1200);
    await scrollChat(page, 1);
    await page.mouse.move(0, 0);
    await pause(page, 300);
    const running = page.locator(`${LOG} [data-tool-window="terminal"][data-mark="working"]`).last();
    const clock = await running.locator('[data-window-time]').textContent();
    if (!/^\d+:\d\d$/u.test(clock ?? '')) throw new Error(`the running window says no time (${clock})`);
  }),
  // A thought that streams says its time and the CLI's estimate under it, both growing.
  'chat-live-thinking': checked('chat-live-thinking', 'demo,thinking,open:m1', async (page) => {
    await page.locator(`${LOG} [data-thought="live"] [data-message-meta]`).waitFor({ timeout: 10_000 });
    await pause(page, 1_500);
    const before = await thoughtCount(page);
    await pause(page, 1_800);
    const after = await thoughtCount(page);
    if (!/^\d+:\d\d · ≈[\d,]+ tokens$/u.test(after.line)) throw new Error(`the thought says "${after.line}"`);
    if (!(after.tokens > before.tokens)) throw new Error(`the count did not grow: ${before.tokens}, ${after.tokens}`);
  }),
  // A command that runs: its window counts its own time; no live line says it again.
  'chat-live-tool': checked('chat-live-tool', 'demo,live-tool,open:m1', async (page) => {
    const running = page.locator(`${LOG} [data-tool-window="terminal"][data-mark="working"]`, { hasText: 'cargo test' });
    await running.waitFor({ timeout: 15_000 });
    await pause(page, 600);
    const clock = running.locator('[data-window-time]');
    const before = await clock.textContent();
    await pause(page, 1_500);
    const after = await clock.textContent();
    if (before === after) throw new Error(`the window's clock stood at ${after}`);
    same('a live line beside the window', await page.locator(`${LOG} [data-live="call"]`).count(), 0);
  }),
  // Copy stands under the chat's last answer, with nothing pointed at.
  'chat-foot': mock('ref,open:done', async (page) => {
    await pause(page, 700);
    const seen = await page
      .locator('[data-message-actions="always"] [data-message-copy]')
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
    await page.locator('[data-message-actions="always"] [data-message-copy]').last().click();
    await page.mouse.move(0, 0);
    await pause(page, 200);
    same('the tooltip', (await page.locator('[role="tooltip"][data-state="open"]').textContent())?.trim(), 'Copied');
    same('the clipboard', (await page.evaluate(() => navigator.clipboard.readText())).length > 0, true);
  }),
  // An agent's window opens the Agents panel on it.
  'chat-agents-line': mock('ref,open:working', async (page) => {
    await pause(page, 700);
    await page.locator('[data-window-agent]').last().click();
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

  // A turn of 2,000 calls is 2,000 windows; one shown whole takes no long frame, and the frames while
  // it scrolls are told.
  'chat-long': mock('ref,chat-long,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 0);
    const more = page.locator(`${LOG} [data-window-more][aria-expanded="false"]`).first();
    if ((await more.count()) > 0) {
      const longest = await longestFrame(page, () => more.click());
      console.log(`ui-snapshot: a window of 2,000 shown whole, longest frame ${longest.toFixed(1)} ms`);
      if (longest > 50) throw new Error(`showing a window whole took a frame of ${longest.toFixed(1)} ms`);
    }
    // No frame over 16 ms while it scrolls, down from the top.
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

  // Nothing moves what is read: scrolled up while a reply streams and ends, nothing in view moves.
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
    // The answer, then the message of its turn, 2,000 windows above it.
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
  // A window shown whole keeps what is read where it is.
  'chat-open-holds': mock('ref,chat-long,open:done', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 0.3);
    const more = page.locator(`${LOG} [data-window-more][aria-expanded="false"]`).first();
    await expectStill(page, async () => {
      if ((await more.count()) > 0) await more.click();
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
  // Fork under an earlier answer, shown with the pointer: the new chat's history ends at that answer.
  'fork-answer': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    // The newest answer before the last one: its Fork shows under the pointer.
    const earlier = page
      .locator(`${LOG} [data-answer-message]`)
      .filter({ has: page.locator('[data-message-actions="hover"]') })
      .last();
    await earlier.scrollIntoViewIfNeeded();
    await earlier.hover();
    const box = await earlier.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2 + 2);
    const fork = page.locator(`${LOG} [data-message-actions="hover"] [data-message-fork]`).last();
    await fork.waitFor({ timeout: 5_000 });
    await fork.click();
    await page.locator('[data-divider="branched"]').first().waitFor({ timeout: 5_000 });
    await pause(page, 1200);
  }),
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
