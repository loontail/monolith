// Scenes of a view kept behind another tab (shell/CenterArea.svelte, kept.ts): while another tab
// shows it is skipped by the engine (`content-visibility: hidden`: no style, layout or paint of it,
// at every step of a resize too), and shown again it is as it was left: a long chat at the same row
// and offset, its windowed list's rows where they belong, and what paints the panes' frost in it at
// its place on the window (lib/frost.ts places it as it shows, not while it is hidden). A view that
// stays through the frame of a press (`kept-press-frame`): the Git tab, the Inbox's row and a page of
// Settings, pressed (and Git from the Inbox, whose tab goes as it is left), are chosen in the first
// frame after the press, the view that showed still there in it as it stood, and the view they chose
// comes in a frame after it, never one with none. The keys in the view that stays (`kept-press-keys`)
// go on as from a view that went at once: Ctrl+PageDown from the chat's composer puts them on the Git
// tab, and the side bar's Inbox pressed from the composer takes them on its row, as a press gives
// them to a button.

import { checked, pause, same } from './lib.mjs';

const LOG = '[role="log"][aria-label="Conversation"]';

/** The first row in view of the transcript: its key and its offset from the list's top, px. */
const firstInView = (page) =>
  page.locator(LOG).evaluate((log) => {
    const top = log.getBoundingClientRect().top;
    const rows = [...log.querySelectorAll('[data-key]')]
      .map((el) => ({ key: el.dataset.key, at: el.getBoundingClientRect().top - top }))
      .filter((r) => r.at >= 0)
      .sort((a, b) => a.at - b.at);
    return rows[0] ? { key: rows[0].key, at: Math.round(rows[0].at), scroll: Math.round(log.scrollTop) } : null;
  });

/** Rows of the windowed list that overlap the one before them: drawn at a height that is wrong. */
const overlapping = (page) =>
  page.locator(LOG).evaluate((log) => {
    const rows = [...log.querySelectorAll('[data-key]')]
      .map((el) => el.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    let found = 0;
    for (let i = 1; i < rows.length; i++) if (rows[i].top < rows[i - 1].bottom - 1) found++;
    return found;
  });

/** What in the view on screen paints the frame's drawing off its place on the window. */
const misplaced = (page) =>
  page.evaluate(() => {
    const found = [];
    for (const el of document.querySelectorAll('[data-tab-view]:not([inert]) :is([data-island], [data-island] *)')) {
      const style = getComputedStyle(el);
      if (!style.backgroundImage.includes('feTurbulence')) continue;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const [x, y] = ['--frost-x', '--frost-y'].map((p) => parseFloat(style.getPropertyValue(p)));
      if (Math.abs(x - box.left) > 0.5 || Math.abs(y - box.top) > 0.5) found.push(`${el.tagName} at ${box.left},${box.top}`);
    }
    return found;
  });

/**
 * Presses `press` and reads every frame from the press until `view` shows: whether `chosen` holds,
 * what `before` and `view` find on screen, and its box. Each read where the frame's callback runs.
 */
async function pressFrames(page, { press, chosen, before, view }) {
  const box = await page.locator(press).first().boundingBox();
  if (!box) throw new Error(`${press} is not on screen`);
  await page.mouse.move(box.x + Math.min(40, box.width / 2), box.y + box.height / 2);
  await pause(page, 300);
  const frames = page.evaluate(
    ([chosen, before, view]) =>
      new Promise((done) => {
        const shown = (selector) =>
          [...document.querySelectorAll(selector)].find((el) =>
            el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true }),
          ) ?? null;
        const out = [];
        let down = false;
        document.addEventListener('pointerdown', () => (down = true), { capture: true, once: true });
        const look = () => {
          if (down) {
            const was = shown(before);
            const box = was?.getBoundingClientRect();
            out.push({
              chosen: document.querySelector(chosen) !== null,
              before: was ? `${Math.round(box.left)}+${Math.round(box.width)}` : null,
              view: shown(view) !== null,
            });
          }
          if (out.some((f) => f.view) || out.length > 120) done(out);
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
    [chosen, before, view],
  );
  await pause(page, 30);
  await page.mouse.down();
  await pause(page, 80);
  await page.mouse.up();
  return frames;
}

/** Where what `selector` finds stands across the window: its left and its width, px. */
const boxOf = (page, selector) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const box = el.getBoundingClientRect();
      return `${Math.round(box.left)}+${Math.round(box.width)}`;
    });

/** What the frames of a press say: chosen at once, the view before it through that frame, then the next. */
function pressed(frames, stood) {
  const [first] = frames;
  return {
    chosenFirst: first?.chosen ?? false,
    beforeFirst: first?.before ?? null,
    viewFirst: first?.view ?? false,
    viewCame: frames.some((f) => f.view),
    blank: frames.filter((f) => !f.view && f.before === null).length,
    stood,
  };
}

export const scenes = {
  // The Git tab (made the first time, shown again the second), the Inbox's row and a page of
  // Settings, each pressed: the frame of the press paints first.
  'kept-press-frame': checked('kept-press-frame', 'ref,open:working,tabs:git=atlas+chat,panel:files', async (page) => {
    await page.locator('[data-tab-strip] [role="tab"]').first().waitFor({ timeout: 20_000 });
    await pause(page, 1500);
    const chatView = '[data-tab-view="chat"]';
    const stood = await boxOf(page, chatView);
    for (const time of ['first', 'again']) {
      const frames = await pressFrames(page, {
        press: '[data-tab-strip] [data-tab-kind="git"]',
        chosen: '[data-tab-strip] [data-tab-kind="git"][aria-selected="true"]',
        before: chatView,
        view: '[data-tab-view^="git"] [data-git-rows] [data-git-row]',
      });
      same(`the Git tab pressed, ${time}`, pressed(frames, stood), {
        chosenFirst: true,
        beforeFirst: stood,
        viewFirst: false,
        viewCame: true,
        blank: 0,
        stood,
      });
      await page.locator('[data-tab-strip] [data-tab-kind="chat"]').click();
      await page.mouse.move(2, 600);
      await pause(page, 600);
    }
    // The Inbox, which has no column beside it: the chat stays as it stood while the column goes.
    const frames = await pressFrames(page, {
      press: '[data-side-row="inbox"]',
      chosen: '[data-side-row="inbox"][aria-current="page"]',
      before: chatView,
      view: '[data-inbox]',
    });
    same('the Inbox’s row pressed', pressed(frames, stood), {
      chosenFirst: true,
      beforeFirst: stood,
      viewFirst: false,
      viewCame: true,
      blank: 0,
      stood,
    });
    // Back to Git from the Inbox, whose tab the press takes from the strip: it stays through the frame.
    await pause(page, 600);
    const inbox = await boxOf(page, '[data-tab-view="inbox"]');
    const back = await pressFrames(page, {
      press: '[data-tab-strip] [data-tab-kind="git"]',
      chosen: '[data-tab-strip] [data-tab-kind="git"][aria-selected="true"]',
      before: '[data-tab-view="inbox"]',
      view: '[data-tab-view^="git"] [data-git-rows] [data-git-row]',
    });
    same('the Git tab pressed from the Inbox', pressed(back, inbox), {
      chosenFirst: true,
      beforeFirst: inbox,
      viewFirst: false,
      viewCame: true,
      blank: 0,
      stood: inbox,
    });
    // A page of Settings, the window open at another, the page pressed made once before.
    await page.keyboard.press('Control+Comma');
    await page.locator('[data-settings-page]').waitFor({ timeout: 10_000 });
    await pause(page, 600);
    const at = await page.locator('#settings-page').getAttribute('data-settings-section');
    const other = at === 'appearance' ? 'general' : 'appearance';
    for (const id of [other, at]) {
      await page.locator(`[data-settings] [role="tab"][data-section="${id}"]`).click();
      await page.locator(`[data-settings-shown="${id}"] [data-settings-page]`).waitFor({ timeout: 10_000 });
      await pause(page, 300);
    }
    const before = `[data-settings-shown="${at}"] [data-settings-page]`;
    const page0 = await boxOf(page, before);
    const settings = await pressFrames(page, {
      press: `[data-settings] [role="tab"][data-section="${other}"]`,
      chosen: `[data-settings] [role="tab"][data-section="${other}"][aria-selected="true"]`,
      before,
      view: `[data-settings-shown="${other}"] [data-settings-page]`,
    });
    same('a page of Settings pressed', pressed(settings, page0), {
      chosenFirst: true,
      beforeFirst: page0,
      viewFirst: false,
      viewCame: true,
      blank: 0,
      stood: page0,
    });
  }),

  // The composer has the keys while a key or a press chooses another tab: they go where they would
  // go from a view that went at once, never to the page.
  'kept-press-keys': checked('kept-press-keys', 'ref,open:working,tabs:git=atlas+chat', async (page) => {
    await page.locator('[data-tab-strip] [role="tab"]').first().waitFor({ timeout: 20_000 });
    await pause(page, 1500);
    const composer = page.locator('[data-tab-view="chat"] [data-composer] textarea');
    /** What has the keys, by the attribute that names it. */
    const keys = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return 'the page';
        const name = ['data-tab-id', 'data-side-row', 'aria-label'].find((a) => el.hasAttribute(a));
        return name ? `${name}=${el.getAttribute(name)}` : el.tagName.toLowerCase();
      });
    await composer.click();
    await page.keyboard.type('half a');
    same('the composer has the keys', await keys(), 'aria-label=Message');
    await page.keyboard.press('Control+PageDown');
    await pause(page, 600);
    same('Ctrl+PageDown from the composer', await keys(), 'data-tab-id=git:atlas');
    await page.locator('[data-tab-strip] [data-tab-kind="chat"]').click();
    await pause(page, 600);
    await composer.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' thought');
    await page.locator('[data-side-row="inbox"]').click();
    await pause(page, 600);
    same('the Inbox pressed from the composer', await keys(), 'data-side-row=inbox');
    await page.locator('[data-tab-strip] [data-tab-kind="chat"]').click();
    await pause(page, 600);
    same('the draft as it was typed', await composer.inputValue(), 'half a thought');
  }),

  // A long chat read halfway, Git shown over it, the window resized meanwhile, the chat shown again.
  'kept-chat': checked('kept-chat', 'ref,chat-long,open:done,tabs:git=atlas+chat', async (page, tools) => {
    const log = page.locator(LOG);
    await log.locator('[data-key]').first().waitFor({ timeout: 20_000 });
    await log.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 300);
    await log.locator('[data-work-line][aria-expanded="false"]').last().click();
    await pause(page, 600);
    await log.evaluate((el) => (el.scrollTop = Math.round(el.scrollHeight / 2)));
    await pause(page, 600);
    const read = await firstInView(page);
    if (!read) throw new Error('no row in view');
    await page.locator('.tab[data-tab-id="git:atlas"]').click();
    await page.locator('[data-git-tab]').waitFor({ timeout: 20_000 });
    await pause(page, 400);
    const kept = page.locator('[data-tab-view="chat"]');
    same('the chat is kept', await kept.count(), 1);
    same(
      'kept behind Git: inert, unseen and skipped',
      await kept.evaluate((el) => [
        el.hasAttribute('inert'),
        getComputedStyle(el).visibility,
        getComputedStyle(el).contentVisibility,
      ]),
      [true, 'hidden', 'hidden'],
    );
    await tools.resize(1300, 860);
    await pause(page, 400);
    await tools.resize(1440, 900);
    await pause(page, 400);
    await page.locator('.tab[data-tab-id="chat"]').click();
    await pause(page, 600);
    same('shown again', await kept.evaluate((el) => getComputedStyle(el).contentVisibility), 'visible');
    same('at the row and offset it was read at', await firstInView(page), read);
    same('its rows one under another', await overlapping(page), 0);
    same("the frame's drawing at its place", await misplaced(page), []);
  }),
};
