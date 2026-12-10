// Scenes of the terminal panel: what it measures, its states, and
// the walks with the keyboard and the pointer, which fail the run when the panel does not do what it
// must. The shells are the dev mocks' pretend ones.

import { checked, mock, pause, press, ref, same } from './lib.mjs';

const SIZES = {
  // In the foot of the chat's island (of the 1176 from the side bar's 256 to 8 px from the window's
  // edge, what the right panel's island, 392, and the frame before it, 8, leave). Its head is a
  // pane's, 44.
  terminal: { w: 776, h: 210 },
  'terminal-head': { w: 776, h: 44 },
  'terminal-tab': { w: 121, h: 26, radius: 8, text: true },
  'the + of the terminal': { at: '[data-measure="terminal-head"] > button', w: 30, h: 30, radius: 8 },
};

const OPEN = 'ref,open:done,terminal';

/** The names of the tabs, the one on screen in brackets. */
const tabs = (page) =>
  page
    .locator('[data-terminal-tab]')
    .evaluateAll((all) =>
      all.map((el) =>
        el.getAttribute('aria-selected') === 'true'
          ? `[${el.getAttribute('aria-label')}]`
          : el.getAttribute('aria-label'),
      ),
    );
/** Where the keys go: the terminal on screen, a tab, the composer, else its name or its words. */
const focus = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (el?.classList.contains('xterm-helper-textarea'))
      return el.closest('[data-terminal-view]')?.checkVisibility() ? 'terminal' : 'a hidden terminal';
    if (el instanceof HTMLElement && el.dataset.terminalTab) return `tab ${el.getAttribute('aria-label')}`;
    if (el?.closest('[data-composer]')) return 'composer';
    if (el?.tagName === 'BUTTON' && !el.hasAttribute('aria-label')) return el.textContent.trim();
    return el?.getAttribute('aria-label') ?? el?.tagName ?? '';
  });
const add = async (page) => {
  await page.getByRole('button', { name: 'New terminal' }).click();
  await pause(page, 400);
};
const type = async (page, text) => {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await pause(page, 300);
};
const shown = (page) => page.locator('[data-terminal-place]').isVisible();
/** The last line of the terminal on screen that has text. */
const lastLine = (page) =>
  page
    .locator('[data-terminal-view]:visible .xterm-rows > div')
    .evaluateAll((rows) => rows.map((row) => row.textContent.trimEnd()).findLast(Boolean) ?? '');

export const scenes = {
  ...ref('term', { sizes: SIZES }),

  // Its tabs: one under the pointer, names that do not fit.
  'terminal-tabs': mock(`${OPEN},panel:files`, async (page) => {
    await pause(page, 900);
    await add(page);
    await type(page, 'title cargo test --workspace --all-targets');
    await add(page);
    await type(page, 'title npm run dev');
    await add(page);
    await page.locator('[data-terminal-tab]').nth(2).hover();
    await pause(page, 700);
  }),
  'terminal-starting': mock(`${OPEN},terminal-slow`, (page) => pause(page, 700)),
  'terminal-ended': mock(OPEN, async (page) => {
    await pause(page, 900);
    await type(page, 'exit 1');
  }),
  'terminal-failed': mock(`${OPEN},terminal-refused`, (page) => pause(page, 700)),
  'terminal-none': mock(`${OPEN},terminal-none`, (page) => pause(page, 700)),
  // Its one action: Settings, at the row of the shell.
  'terminal-none-settings': checked('terminal-none-settings', `${OPEN},terminal-none`, async (page) => {
    await pause(page, 700);
    const plus = page.locator('[data-terminal-new]');
    same(
      '+ says why it starts nothing',
      [await plus.getAttribute('aria-disabled'), await plus.getAttribute('data-tip')],
      ['true', 'No shell was found'],
    );
    await page.locator('[data-terminal-place]').getByRole('button', { name: 'Editor and terminal' }).click();
    await page.locator('[data-setting-row="terminal-shell"]').waitFor();
    await pause(page, 300);
    same(
      'Settings at the shell',
      await page.evaluate(() => {
        const row = document.querySelector('[data-setting-row="terminal-shell"]');
        const tab = document.querySelector('[data-settings] [role="tab"][aria-selected="true"]');
        return [tab?.textContent?.trim(), row?.contains(document.activeElement), row?.hasAttribute('data-sought')];
      }),
      ['Editor and terminal', true, true],
    );
  }),
  'terminal-folder-gone': mock(`${OPEN},terminal-gone`, (page) => pause(page, 900)),
  'terminal-narrow': mock(`${OPEN},panel:files,narrow`, async (page) => {
    await pause(page, 900);
    for (let i = 0; i < 5; i++) await add(page);
  }),

  // The keyboard: the panel, its tabs, and where the focus goes.
  'terminal-keys': checked('terminal-keys', 'ref,open:done', async (page) => {
    await pause(page, 900);
    await page.locator('[data-composer] textarea').first().focus();
    same('hidden at the start', await shown(page), false);
    await press(page, 'Control+Backquote');
    await pause(page, 500);
    same('opened', [await tabs(page), await focus(page)], [['[PowerShell, atlas]'], 'terminal']);
    await type(page, 'dir');
    await press(page, 'Control+Backquote');
    same('hidden', [await shown(page), await focus(page)], [false, 'composer']);
    await press(page, 'Control+Backquote');
    same('opened again', [(await tabs(page)).length, await focus(page)], [1, 'terminal']);
    same('its shell ran on', await lastLine(page), 'PS C:\\src\\atlas>');

    await add(page);
    await type(page, 'title vim');
    same('two tabs', await tabs(page), ['PowerShell, atlas', '[vim, atlas]']);
    same('the new one has the keys', await focus(page), 'terminal');
    await page.locator('[data-terminal-tab][tabindex="0"]').focus();
    await press(page, 'ArrowLeft');
    same(
      'Left shows the one before and stays in the row',
      [await tabs(page), await focus(page)],
      [['[PowerShell, atlas]', 'vim, atlas'], 'tab PowerShell, atlas'],
    );
    await press(page, 'ArrowLeft');
    same('and goes round', await focus(page), 'tab vim, atlas');
    await press(page, 'Home');
    same('Home', await focus(page), 'tab PowerShell, atlas');
    await press(page, 'End', 'Enter');
    same(
      'Enter goes into the terminal',
      [await tabs(page), await focus(page)],
      [['PowerShell, atlas', '[vim, atlas]'], 'terminal'],
    );

    // Delete ends a shell; with the last one the panel goes, and the focus goes back.
    await page.locator('[data-terminal-tab][tabindex="0"]').focus();
    await press(page, 'Delete');
    same('Delete', [await tabs(page), await focus(page)], [['[PowerShell, atlas]'], 'tab PowerShell, atlas']);
    await press(page, 'Delete');
    await pause(page, 200);
    same('the last one', [await shown(page), await focus(page)], [false, 'composer']);
    await press(page, 'Control+Backquote');
    await pause(page, 500);
    same(
      'opened with a new shell',
      [await tabs(page), await focus(page)],
      [['[PowerShell, atlas]'], 'terminal'],
    );
    same('which starts where the chat works', await lastLine(page), 'PS C:\\src\\atlas>');
  }),
  // The pointer: a click on a tab goes into its terminal, its mark ends it, also behind another.
  'terminal-pointer': checked('terminal-pointer', OPEN, async (page) => {
    await pause(page, 900);
    await add(page);
    await type(page, 'title second');
    await add(page);
    await type(page, 'title third');
    await page.locator('[data-terminal-tab]').first().click();
    await pause(page, 200);
    same('a click', [(await tabs(page))[0], await focus(page)], ['[PowerShell, atlas]', 'terminal']);
    await page.locator('[data-terminal-tab]').nth(1).hover();
    await page.locator('[data-terminal-tab]').nth(1).locator('[data-terminal-close]').click();
    await pause(page, 300);
    same(
      'the mark of one behind',
      [await tabs(page), await focus(page)],
      [['[PowerShell, atlas]', 'third, atlas'], 'terminal'],
    );
    // Something else has the focus: hiding leaves it there.
    await page.locator('[data-composer] textarea').first().click();
    await page.locator('[data-measure="title-terminal"]').click();
    await pause(page, 200);
    same('hidden by the title bar', [await shown(page), await focus(page)], [false, 'Terminal']);
    await page.locator('[data-measure="title-terminal"]').click();
    await pause(page, 300);
    same('shown by it', [await shown(page), await focus(page)], [true, 'terminal']);
    await page.locator('[data-terminal-hide]').click();
    await pause(page, 200);
    same('its x hides it', await shown(page), false);
  }),
  // A shell that ended: the keys go on to Restart, which starts it again in its tab; Close ends the tab.
  'terminal-restart': checked('terminal-restart', OPEN, async (page) => {
    await pause(page, 900);
    await type(page, 'exit 3');
    same(
      'the bar',
      await page.locator('[data-terminal-end]').innerText(),
      'PowerShell ended with code 3.\nRestart\nClose',
    );
    same('the keys that typed exit', await focus(page), 'Restart');
    await press(page, 'Tab');
    same('Tab', await focus(page), 'Close');
    await press(page, 'Shift+Tab');
    same('Shift+Tab', await focus(page), 'Restart');
    // A click in it, to copy what it printed, does not catch the keys there.
    await page.locator('[data-terminal-view]:visible .xterm-screen').click();
    same('a click in it', await focus(page), 'terminal');
    await press(page, 'KeyX', 'Tab');
    same('Tab out of it', await focus(page), 'Restart');
    same('nothing typed', await lastLine(page), 'PS C:\\src\\atlas> exit 3');
    await press(page, 'Control+Backquote');
    same('hidden', [await shown(page), await focus(page)], [false, 'composer']);
    await press(page, 'Control+Backquote');
    await pause(page, 300);
    same('opened again', await focus(page), 'Restart');
    await press(page, 'Enter');
    await pause(page, 500);
    same('Restart', [await tabs(page), await focus(page)], [['[PowerShell, atlas]'], 'terminal']);
    same('with a prompt', await lastLine(page), 'PS C:\\src\\atlas>');
    await type(page, 'exit');
    same(
      'a quiet end',
      (await page.locator('[data-terminal-end]').innerText()).split('\n')[0],
      'PowerShell ended with code 0.',
    );
    await page.locator('[data-terminal-end]').getByRole('button', { name: 'Close' }).click();
    await pause(page, 300);
    same('Close', await shown(page), false);
  }),
  // The theme, the text size and the code font reach a terminal that is open.
  'terminal-look': checked('terminal-look', OPEN, async (page, { shot }) => {
    await pause(page, 900);
    const look = () =>
      page.evaluate(() => {
        const view = document.querySelector('[data-terminal-view] .xterm');
        const row = view.querySelector('.xterm-rows > div');
        const text = [...row.querySelectorAll('span')].find((el) => el.textContent.trim());
        return {
          ground: getComputedStyle(view.querySelector('.xterm-scrollable-element')).backgroundColor,
          ink: getComputedStyle(text).color,
          // Without the focus the cursor is an outline, which does not blink.
          cursor: getComputedStyle(view.querySelector('.xterm-cursor')).outlineColor,
          row: row.getBoundingClientRect().height,
        };
      });
    const dark = { ground: 'rgb(26, 24, 21)', ink: 'rgb(231, 226, 218)', cursor: 'rgb(231, 226, 218)' };
    const light = { ground: 'rgb(244, 239, 234)', ink: 'rgb(34, 27, 22)', cursor: 'rgb(34, 27, 22)' };
    await page.locator('[data-composer] textarea').first().focus();
    await pause(page);
    const before = await look();
    same('Dusk', { ...before, row: 0 }, { ...dark, row: 0 });
    const pick = async (words) => {
      await page.keyboard.press('Control+KeyK');
      await pause(page);
      await page.keyboard.type(words);
      await pause(page);
      await page.keyboard.press('Enter');
      await pause(page, 400);
    };
    await pick('Theme: Fog');
    same('Fog', { ...(await look()), row: 0 }, { ...light, row: 0 });
    await shot('terminal-look-fog');
    await pick('Theme: Dusk');
    same('Dusk again', await look(), before);
  }),
};
