// Scenes of what opens over the page: every
// layer of the gallery in both themes with its sizes and its corners (scripts/lib/corners.mjs), a
// walk through them with keys and pointer, and what a long diff costs. A part of
// scripts/ui/design.mjs.

import { offCorners } from '../lib/corners.mjs';
import { hiddenFocus, lowContrast } from '../lib/ui-checks.mjs';
import { readNames } from './names.mjs';
import { checkFit, checkSizes, GALLERY_SIZES, LAYER_SIZES } from './sizes.mjs';

const SECTION = {
  dark: 'Dusk: Menus, popovers and dialogs',
  light: 'Fog: Menus, popovers and dialogs',
};
const pause = (page, ms = 250) => page.waitForTimeout(ms);

/** The gallery in a window of the usual size, at the buttons that open the layers. */
async function openLayers(page, { resize }, theme = 'dark', media = {}) {
  await page.emulateMedia({ reducedMotion: null, forcedColors: null, contrast: null, colorScheme: null, ...media });
  const url = new URL(page.url());
  url.hash = '';
  url.search = `?gallery=theme:${theme}`;
  await page.goto(url.href, { waitUntil: 'load' });
  await page.locator('[data-gallery]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await resize(1440, 900);
  const section = page.locator(`section[aria-label="${SECTION[theme]}"]`);
  await section.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await pause(page, 400);
  return (name) => section.locator(`[data-open="${name}"]`);
}

function expect(what, is, should) {
  const [a, b] = [JSON.stringify(is), JSON.stringify(should)];
  if (a !== b) throw new Error(`${what}: ${a}, not ${b}`);
}
/** Where the focus is, as a layer's opener, a name or words. */
const focused = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return (
      el?.getAttribute('data-open') ??
      el?.getAttribute('aria-label') ??
      el?.textContent?.trim().slice(0, 40) ??
      ''
    );
  });
/** The layers that are open, from below; the notices that stand in the page aside. */
const layers = (page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll('[data-overlay]:not([data-overlay="notice"]):not([data-state="closed"])'),
    ].map((el) => el.dataset.overlay),
  );

/** A press on what opens a layer, as a user makes it, until the layer stands. */
async function open(page, opener, name) {
  await opener(name).click(name === 'context' ? { button: 'right' } : {});
  await page.locator('[data-overlay]:not([data-overlay="notice"])').first().waitFor();
  await pause(page, 400);
}

/**
 * One layer, open, with the sizes that the reference draws: everything in it has a name and is read,
 * nothing runs out of it, what stands in its corners is one curve with them.
 */
const layer = (name, theme) => async (page, tools) => {
  const opener = await openLayers(page, tools, theme);
  await open(page, opener, name);
  // Nothing runs out of it.
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-overlay]:not([data-overlay="notice"])')].at(-1);
    (el.querySelector('[role="dialog"], [role="alertdialog"]') ?? el).dataset.narrow = '';
    el.dataset.corners = '';
  });
  const problems = [
    ...(await checkSizes(page, { ...GALLERY_SIZES, ...LAYER_SIZES[name] }, { complete: true })),
    ...(await checkFit(page)),
    ...(await lowContrast(page)),
    ...(await readNames(page)).problems,
    ...(await offCorners(page, '[data-corners]')),
  ];
  const box = await page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-overlay]:not([data-overlay="notice"])')].at(-1);
    const { left, top, right, bottom } = (
      el.querySelector('[role="dialog"], [role="alertdialog"]') ?? el
    ).getBoundingClientRect();
    return { left, top, right, bottom };
  });
  if (box.left < 0 || box.top < 0 || box.right > 1440 || box.bottom > 900)
    problems.push('it leaves the window');
  if (problems.length > 0) throw new Error(problems.join('\n'));
};

// ---- Keys and pointer ----

/** A menu: keys, typing, Esc, a second click on what opened it, a click elsewhere. */
async function walkMenu(page, opener) {
  const key = async (k) => {
    await page.keyboard.press(k);
    await pause(page, 120);
  };
  const on = async (what, start) => {
    const at = await focused(page);
    if (!at.includes(start)) throw new Error(`${what}: the focus is on "${at}", not on "${start}"`);
  };
  await opener('acc').focus();
  await key('Enter');
  await pause(page);
  await on('a pick menu opens on its choice', 'Claude Work');
  await key('ArrowDown');
  await on('down', 'Claude Personal');
  await key('End');
  await on('End', 'Link an AI');
  await key('Home');
  await on('Home', 'Claude Work');
  await page.keyboard.type('claude l');
  await pause(page, 120);
  await on('typing', 'Claude Lab');
  await key('Escape');
  await pause(page);
  expect('layers after Esc', await layers(page), []);
  expect('the focus after Esc', await focused(page), 'acc');

  await opener('acc').click();
  await pause(page);
  expect('layers after a click', await layers(page), ['menu']);
  // What a user does: the pointer is on the button already.
  const box = await opener('acc').boundingBox();
  await page.mouse.click(box.x + 10, box.y + 10);
  await pause(page);
  expect('layers after a second click', await layers(page), []);
  expect('the focus after a second click', await focused(page), 'acc');

  await opener('acc').click();
  await pause(page);
  await page.mouse.click(1000, 20);
  await pause(page);
  expect('layers after a click elsewhere', await layers(page), []);

  await opener('webm').click();
  await pause(page);
  await key('ArrowDown');
  await on('the first key marks the first row', 'Find in page');
  await key('ArrowDown');
  await on('the zoom is a row', 'Zoom');
  await key('ArrowRight');
  await key('ArrowRight');
  await key('ArrowLeft');
  const zoom = await page.getByRole('menuitem', { name: 'Zoom' }).getAttribute('aria-label');
  expect('the zoom by keys', zoom, 'Zoom 110%');
  expect('the stepper keeps the menu', await layers(page), ['menu']);
  // With the mouse the row keeps the focus, also when the value's button goes with a press on it.
  await page.getByRole('button', { name: 'Larger' }).click();
  await on('a press on + keeps the row', 'Zoom');
  await page.getByRole('button', { name: 'Reset zoom' }).click();
  await on('a press on the value keeps the row', 'Zoom 100%');
  await key('ArrowRight');
  await on('the keys go on', 'Zoom 110%');
  await page.getByRole('button', { name: 'Smaller' }).click();
  await key('ArrowDown');
  await on('down, after a press', 'Copy address');
  await key('Escape');
  await pause(page);

  await opener('action').click();
  await pause(page);
  await page.getByRole('menuitemcheckbox', { name: 'Word wrap' }).click();
  await pause(page);
  expect('a toggle', await page.getByRole('menuitemcheckbox', { name: 'Word wrap' }).count(), 0);
  await opener('action').click();
  await pause(page);
  expect(
    'a toggle is kept',
    await page.getByRole('menuitemcheckbox', { name: 'Word wrap' }).getAttribute('aria-checked'),
    'false',
  );
  // A dialog that a row opens takes the focus, and gives it to what opened the menu.
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await pause(page, 400);
  expect('a dialog from a menu', await layers(page), ['dialog']);
  expect('the focus of a dangerous question', await focused(page), 'Cancel');
  await key('Escape');
  await pause(page);
  expect('the focus after a dialog from a menu', await focused(page), 'action');
}

async function walkContextMenu(page, opener) {
  await opener('context').evaluate((el) => {
    el.tabIndex = 0;
    el.focus();
  });
  for (const keys of ['Shift+F10', 'ContextMenu']) {
    await page.keyboard.press(keys);
    await pause(page);
    expect(`${keys} opens the context menu`, await layers(page), ['menu']);
    expect('its first row', (await focused(page)).startsWith('Open'), true);
    await page.keyboard.press('ArrowDown');
    await pause(page, 120);
    expect('its second row', (await focused(page)).startsWith('Rename'), true);
    await page.keyboard.press('Escape');
    await pause(page);
    expect('the focus after a context menu', await focused(page), 'context');
  }
  await opener('context').click({ button: 'right' });
  await pause(page);
  expect('a right click opens it', await layers(page), ['menu']);
  await opener('context').click({ button: 'right', position: { x: 4, y: 4 } });
  await pause(page);
  expect('a second right click moves it', await layers(page), ['menu']);
  await page.keyboard.press('Escape');
  await pause(page);

  // The right button outside closes a menu or a popover as the left one does.
  const first = (locator) => locator.first().innerText();
  for (const name of ['webm', 'plusf']) {
    await opener(name).click();
    await pause(page);
    await opener('context').click({ button: 'right' });
    await pause(page);
    expect(`a right click beside ${name}`, await layers(page), ['menu']);
    expect('it is the context menu', await first(page.getByRole('menuitem')), 'Open');
    await page.keyboard.press('Escape');
    await pause(page);
    expect('Esc closes it', await layers(page), []);
    await opener(name).click();
    await pause(page);
    await opener('cont').click({ button: 'right' });
    await pause(page);
    expect(`a right click on a button beside ${name}`, await layers(page), []);
  }
  // In a popover it closes nothing.
  await opener('plusf').click();
  await pause(page);
  await page.locator('[data-overlay="popover"] [role="combobox"]').click({ button: 'right' });
  await pause(page);
  expect('a right click in a popover', await layers(page), ['popover']);
  await page.keyboard.press('Escape');
  await pause(page);
}

/** A pick list whose field stands outside: the field keeps the focus, whatever the list does. */
async function walkOutside(page, opener) {
  const field = opener('slash');
  const at = async (what) => expect(what, await focused(page), 'slash');
  const draft = () => field.inputValue();
  await field.focus();
  await page.keyboard.type('/');
  await pause(page);
  expect('a list for the field', await layers(page), ['popover']);
  await at('the list leaves the focus to the field');
  const said = await field.evaluate((el) => {
    const list = document.getElementById(el.getAttribute('aria-controls'));
    const row = document.getElementById(el.getAttribute('aria-activedescendant'));
    return [list?.getAttribute('role'), list?.tabIndex, row?.dataset.value];
  });
  expect('what the field says of it', said, ['listbox', -1, 'compact']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await pause(page);
  expect('Enter takes the row', await draft(), '/context ');
  expect('layers after a pick', await layers(page), []);
  await at('the focus after a pick');
  await page.keyboard.type('now');
  expect('typing goes on', await draft(), '/context now');
  await field.fill('');
  await page.keyboard.type('/co');
  await pause(page);
  await field.click({ button: 'right' });
  await pause(page);
  expect('a right click in the field', await layers(page), ['popover']);
  await page.locator('[data-pick-row][data-value="compact"]').click();
  await pause(page);
  expect('a click takes the row', await draft(), '/compact ');
  await at('the focus after a click');
  await field.fill('');
  await page.keyboard.type('/x');
  await pause(page);
  expect('nothing matches', await layers(page), ['popover']);
  await page.keyboard.press('Escape');
  await pause(page);
  expect('Esc closes the list', await layers(page), []);
  await at('the focus after Esc');
  await field.fill('');
}

async function walkPopover(page, opener) {
  const rows = () => page.locator('[data-pick-row]').allInnerTexts();
  const current = () => page.locator('[data-pick-row][aria-selected="true"]').innerText();
  await opener('plusf').click();
  await pause(page);
  expect('the field has the focus', await focused(page), 'Find a file');
  await page.keyboard.type('re');
  await pause(page, 120);
  expect(
    'rows that match',
    (await rows()).map((r) => r.split(/\s/u)[0]),
    ['resize.rs', 'report.html', 'New'],
  );
  expect('the first is marked', (await current()).startsWith('resize.rs'), true);
  await page.keyboard.press('ArrowDown');
  await pause(page, 120);
  expect('the second is marked', (await current()).startsWith('report.html'), true);
  expect('the focus stays in the field', await focused(page), 'Find a file');
  await page.keyboard.type('zz');
  await pause(page, 120);
  const none = await page.locator('[data-overlay="popover"]').innerText();
  if (!none.includes('No file matches')) throw new Error(`nothing matches: ${none}`);
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  await pause(page, 120);
  const inside = await page.evaluate(
    () => document.activeElement.closest('[data-overlay="popover"]') !== null,
  );
  expect('Tab stays inside', inside, true);

  // A menu in it: a pick, Esc and a click beside it close the menu alone.
  const project = page.locator('[data-overlay="popover"] [data-open="project"]');
  await project.click();
  await pause(page);
  expect('a menu in a popover', await layers(page), ['popover', 'menu']);
  await page.getByRole('menuitemradio', { name: 'billing-api' }).click();
  await pause(page);
  expect('layers after a pick', await layers(page), ['popover']);
  expect('the pick', (await project.innerText()).trim(), 'billing-api');
  expect('the focus after a pick', await focused(page), 'project');
  // A long name is cut; the step's own stays.
  await page.keyboard.press('Enter');
  await pause(page);
  await page.getByRole('menuitemradio', { name: 'C:/work' }).click();
  await pause(page);
  await page.locator('[data-overlay="popover"]').evaluate((el) => (el.dataset.narrow = ''));
  expect('a long name in the head', await checkFit(page), []);
  const title = page.locator('[data-overlay="popover"] .font-semibold').first();
  expect('the name of the step', await title.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  await page.keyboard.press('Enter');
  await pause(page);
  expect('the menu by a key', await layers(page), ['popover', 'menu']);
  await page.keyboard.press('Escape');
  await pause(page);
  expect('Esc closes the menu alone', await layers(page), ['popover']);
  await page.keyboard.press('Escape');
  await pause(page);
  expect('layers after Esc', await layers(page), []);
  expect('the focus after Esc', await focused(page), 'plusf');
}

async function walkDialogs(page, opener) {
  await opener('cont').click();
  await pause(page);
  expect('the focus of a dialog', await focused(page), 'Cancel');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  const inside = await page.evaluate(() => document.activeElement.closest('[role="dialog"]') !== null);
  expect('Tab stays inside a dialog', inside, true);
  await page.mouse.click(20, 450);
  await pause(page);
  expect('a click outside closes it', await layers(page), []);
  expect('the focus after a dialog', await focused(page), 'cont');

  // What floats over the page closes when a dialog opens, however it was opened.
  for (const name of ['acc', 'webm', 'plusf', 'context']) {
    if (name === 'context') await opener(name).evaluate((el) => el.focus());
    await opener(name).click(name === 'context' ? { button: 'right' } : {});
    await pause(page);
    expect(`${name} is open`, (await layers(page)).length, 1);
    await page.keyboard.press('Control+k');
    await pause(page, 400);
    expect(`a dialog over ${name}`, await layers(page), ['dialog']);
    expect('its focus', await focused(page), 'Search');
    await page.keyboard.press('Escape');
    await pause(page);
    expect('Esc closes the dialog', await layers(page), []);
    expect('the focus after it', await focused(page), name);
  }
  await opener('info').click();
  await pause(page);
  await page.locator('[data-overlay="popover"] [data-open="ask"]').click();
  await pause(page, 400);
  expect('a question from a popover', await layers(page), ['dialog']);
  expect('the focus of the question', await focused(page), 'Cancel');
  await page.keyboard.press('Escape');
  await pause(page);
  expect('the focus after the question', await focused(page), 'info');

  // A question that settles takes no click at first, and no click outside.
  await opener('settle').click();
  await pause(page, 100);
  // The last of its answers; the close mark stands after them.
  const yes = page.locator('[role="alertdialog"] button:not([data-dialog-close])').last();
  expect('it settles', await yes.isDisabled(), true);
  await page.mouse.click(20, 450);
  await pause(page);
  expect('a question stays', await layers(page), ['dialog']);
  await pause(page, 700);
  expect('it has settled', await yes.isDisabled(), false);
  await yes.click();
  await pause(page);
  expect('one click answers it', await layers(page), []);

  // Esc goes from the top: the menu of a select, the dialog, the window.
  await opener('set').click();
  await pause(page);
  expect('the focus of the window', await focused(page), 'General');
  const over = page.locator('[role="dialog"] [data-open="over"]');
  await over.scrollIntoViewIfNeeded();
  await over.click();
  await pause(page);
  expect('a dialog over the window', await layers(page), ['sheet', 'dialog']);
  await page.locator('[data-overlay="dialog"] [aria-haspopup="menu"]').click();
  await pause(page);
  expect('a menu over both', await layers(page), ['sheet', 'dialog', 'menu']);
  await page.keyboard.press('Escape');
  await pause(page);
  expect('Esc, once', await layers(page), ['sheet', 'dialog']);
  await page.keyboard.press('Escape');
  await pause(page);
  expect('Esc, twice', await layers(page), ['sheet']);
  expect('the focus in the window', await focused(page), 'over');
  await page.keyboard.press('Escape');
  await pause(page);
  expect('Esc, three times', await layers(page), []);
  expect('the focus after the window', await focused(page), 'set');
}

/** Unfolding a diff takes its button away, not the focus. */
async function walkDiff(page) {
  const diff = page.locator('section[aria-label="Dusk: Bars, code and diffs"] [aria-label="cut"]');
  await diff.getByRole('button', { name: 'Show all' }).focus();
  await page.keyboard.press('Enter');
  await pause(page, 120);
  const at = () =>
    diff.evaluate((el) => {
      const row = document.activeElement.closest('[aria-label="cut"] > div > *');
      return [...el.firstElementChild.children].indexOf(row);
    });
  expect('the focus after Show all', await at(), 4);
  await page.keyboard.press('Tab');
  expect('the rows take no focus of their own', await diff.evaluate((el) => el.querySelectorAll('[tabindex]').length), 0);
}

async function walk(page, tools) {
  const opener = await openLayers(page, tools);
  await walkMenu(page, opener);
  await walkContextMenu(page, opener);
  await walkPopover(page, opener);
  await walkOutside(page, opener);
  await walkDialogs(page, opener);
  await walkDiff(page);
  const locked = await page.evaluate(() => getComputedStyle(document.body).pointerEvents === 'none');
  expect('the page is locked afterwards', locked, false);
}

/** Under forced colours every layer is read, and the row the keys are on differs from the others. */
const forced = (colorScheme) => async (page, tools) => {
  const opener = await openLayers(page, tools, 'dark', { forcedColors: 'active', colorScheme });
  const problems = [];
  for (const name of Object.keys(LAYER_SIZES)) {
    await open(page, opener, name);
    problems.push(...(await lowContrast(page)).map((text) => `${name}: ${text}`));
    const rows = '[role^="menuitem"], [data-pick-row]';
    if ((await page.locator(rows).count()) > 1) {
      await page.keyboard.press('ArrowDown');
      await pause(page, 120);
      const marked = await page.locator(rows).evaluateAll(
        (all) => all.filter((el) => getComputedStyle(el).outlineStyle !== 'none' && el.getClientRects().length > 0).length,
      );
      if (marked !== 1) problems.push(`${name}: ${marked} rows are marked`);
    }
    await page.keyboard.press('Escape');
    await page.locator('[data-overlay]:not([data-overlay="notice"])').first().waitFor({ state: 'detached' });
  }
  if (problems.length > 0) throw new Error(problems.join('\n'));
  await open(page, opener, 'plusf');
};

/** The focus of every control of a dialog, a popover and the settings window is seen. */
async function focus(page, tools) {
  const opener = await openLayers(page, tools);
  const problems = [];
  for (const name of ['plusf', 'cont', 'confirm', 'long', 'set']) {
    await open(page, opener, name);
    // What is under a layer cannot have the focus while the layer holds it.
    problems.push(...(await hiddenFocus(page)).map((text) => `${name}: ${text}`));
    await page.reload({ waitUntil: 'load' });
    await page.locator('[data-gallery]').waitFor({ timeout: 30_000 });
    await opener(name).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await pause(page, 400);
  }
  if (problems.length > 0) throw new Error(problems.join('\n'));
}

// ---- Cost ----

/** The longest task of the page's main thread while `run` runs, ms. */
async function longestTask(page, run) {
  const browser = page.context().browser();
  await browser.startTracing(page, {
    categories: ['toplevel', 'blink.user_timing'],
  });
  await page.evaluate(() => performance.mark('layers-start'));
  await run();
  const { traceEvents } = JSON.parse((await browser.stopTracing()).toString());
  const start = traceEvents.find((e) => e.name === 'layers-start');
  if (!start) throw new Error('the trace has no start');
  const tasks = traceEvents.filter(
    (e) =>
      e.ph === 'X' &&
      e.name.endsWith('RunTask') &&
      e.pid === start.pid &&
      e.tid === start.tid &&
      e.ts > start.ts,
  );
  if (tasks.length === 0) throw new Error('the trace has no tasks');
  return Math.max(...tasks.map((e) => e.dur)) / 1000;
}

/** 400 rows of a diff open and scroll without a frame over 16 ms. The best of some tries: the machine has other work. */
async function longDiff(page, tools) {
  await openLayers(page, tools);
  const section = page.locator('section[aria-label="Dusk: Bars, code and diffs"]');
  const opener = section.locator('[data-open-long]');
  await opener.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await pause(page, 500);
  const best = { open: Infinity, scroll: Infinity };
  for (let i = 0; i < 12 && (best.open > 16 || best.scroll > 16); i++) {
    const open = await longestTask(page, async () => {
      await opener.evaluate((el) => requestAnimationFrame(() => el.click()));
      await pause(page, 900);
    });
    const list = section.locator('[data-measure="diff-long"]');
    expect('rows', await list.locator('[data-diff]').count(), 400);
    const scroll = await longestTask(page, () =>
      list.evaluate(async (el) => {
        for (let k = 0; k < 60; k++) {
          el.scrollTop += 130;
          await new Promise((next) => requestAnimationFrame(next));
        }
      }),
    );
    best.open = Math.min(best.open, open);
    best.scroll = Math.min(best.scroll, scroll);
    if (best.open > 16 || best.scroll > 16) await opener.click();
    await pause(page, 300);
  }
  console.log(
    `ui-snapshot: 400 rows, longest task: ${best.open.toFixed(1)} ms opening, ${best.scroll.toFixed(1)} ms scrolling`,
  );
  if (best.open > 16 || best.scroll > 16) throw new Error('400 rows: a frame takes over 16 ms');
}

const LAYERS = Object.keys(LAYER_SIZES).flatMap((name) => [
  [`design:layer-${name}`, layer(name, 'dark')],
  [`design:layer-${name}-light`, layer(name, 'light')],
]);

export default {
  ...Object.fromEntries(LAYERS),
  'design:layers-forced': forced('dark'),
  'design:layers-forced-light': forced('light'),
  'design:layers-focus': focus,
  'design:layers-keys': walk,
  'design:diff-400': longDiff,
};
