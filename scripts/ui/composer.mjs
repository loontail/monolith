// Scenes of the composer, its menus and lists, the dock, and New chat: the reference's New chat and
// the composer of its chats, the field and the row of plates under it, each picker and its states
// (the effort under the models, Ultracode), the `/` and `@` lists with and without matches, files,
// the queue, the checklist, the context figure, Stop and "Stop now", the notices and the bars, narrow
// places.

import {
  attachImage,
  chatBox,
  checked,
  homeBox,
  mock,
  openModeMenu,
  pause,
  pickChip,
  ref,
  same,
  startFromHome,
  typeInComposer,
} from './lib.mjs';
import { checkComposer } from './sizes.mjs';

// ---- The reference ----

/** Send and Stop are round: the radius is capped at half the height and the pixel of tolerance. */
const SEND = { send: { w: 32, h: 32, radius: 17 } };
/**
 * New chat (round two, 11 C): the field of 760 x 82 with three lines, and under it the row of the
 * project and account chips and the plates (a hidden chat's composer is on the page too).
 */
const IN_NEW = '[data-new-chat]';
const NEW = {
  'the New chat field': { at: `${IN_NEW} [data-measure="composer-field"]`, w: 760, h: 82, radius: 14 },
  'the New chat Send': { at: `${IN_NEW} [data-send]`, w: 32, h: 32, radius: 17 },
  'project-chip': { w: 84, h: 30, text: true },
  'the model plate': { at: `${IN_NEW} [data-chip="model"]`, w: 146.8, h: 28, radius: 8, text: true },
  'the mode plate': { at: `${IN_NEW} [data-chip="mode"]`, w: 84.8, h: 28, radius: 8, text: true },
  'the Ultracode switch': { at: `${IN_NEW} [data-chip="ultracode"]`, w: 90.4, h: 28, radius: 8, text: true },
};
/** A chat's composer of 700: its field of one line, 48 high, and the row of plates 6 under it. */
const CHAT = { ...SEND, 'composer-field': { w: 700, h: 48.25, radius: 14 }, composer: { w: 700, h: 82.25 } };
const WORKING = { ...CHAT, stop: { w: 32, h: 32, radius: 17 } };

const NEW_CHAT = 'ref,open:working,tabs:git=atlas+new=atlas';
/** A first message whose first line is longer than a title (cut at 80 characters). */
const FIRST_MESSAGE =
  'here I will write feedback about the app and in this same session you will fix everything I find, one item after another';
const FIRST_LINE = `${FIRST_MESSAGE.slice(0, 80)}…`;
const done = (flags = '') => `ref,open:done${flags ? `,${flags}` : ''}`;
const working = (flags = '') => `ref,open:working${flags ? `,${flags}` : ''}`;

/** Opens a plate's menu by the start of its name ("Model", "Permission mode", "Project"). */
const openChip = async (page, name) => {
  await page.getByRole('button', { name: new RegExp(`^${name}:`) }).click();
  await pause(page, 400);
};

/** The current level's ground, with any tint over it, while the focus is elsewhere. */
const restingLevel = (page) =>
  page.evaluate(() => {
    const at = document.querySelector('[role="menu"][data-state="open"] [data-menu-segments] [aria-checked="true"]');
    if (!at) return null;
    const look = getComputedStyle(at);
    return `${look.backgroundColor} ${look.backgroundImage}`;
  });

/**
 * The level the focus is at: its name, whether it is lit (a ground of its own; the current one, a
 * ground other than its `resting` one), and whether it has a ring.
 */
const litLevel = (page, resting = null) =>
  page.evaluate((rest) => {
    const at = document.activeElement;
    if (!(at instanceof HTMLElement) || !at.closest('[data-menu-segments]')) return { name: null };
    const look = getComputedStyle(at);
    const ground = `${look.backgroundColor} ${look.backgroundImage}`;
    const checked = at.getAttribute('aria-checked') === 'true';
    return {
      name: at.textContent?.trim(),
      lit:
        at.hasAttribute('data-highlighted') &&
        (checked ? rest !== null && ground !== rest : look.backgroundColor !== 'rgba(0, 0, 0, 0)'),
      ring: look.outlineStyle !== 'none' && parseFloat(look.outlineWidth) > 0,
    };
  }, resting);

/** A chat beside a page: its composer is narrower than the window's half. */
const SPLIT = 'ref,open:done,tabs:git=atlas+browser=localhost:5173,split';

/** The composer on screen: its width, and what its plates show and their tooltips say. */
const narrowRow = (page) =>
  page.evaluate(() => {
    const seen = (at) => [...document.querySelectorAll(at)].find((el) => el.offsetParent !== null);
    const words = (el) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    const model = seen('[data-chip="model"]');
    const ultracode = seen('[data-chip="ultracode"]');
    const name = [...(ultracode?.querySelectorAll('span') ?? [])].find((el) => el.textContent?.trim());
    return {
      width: Math.round(seen('[data-measure="composer"]')?.getBoundingClientRect().width ?? 0),
      model: words(model),
      modelTip: model?.getAttribute('data-tip') ?? null,
      ultracode: name && getComputedStyle(name).position !== 'absolute' ? words(name) : null,
      ring: name ? getComputedStyle(name).position === 'absolute' : null,
      ultracodeTip: ultracode?.getAttribute('data-tip') ?? null,
      context: words(seen('[data-context-meter]')),
    };
  });

/** Where the open menu, the line under its switch, the model plate and the composer's field stand. */
const menuBoxes = (page, within) =>
  page.evaluate((scope) => {
    const box = (el) => {
      const r = el?.getBoundingClientRect();
      return r ? { top: r.top, bottom: r.bottom } : { top: NaN, bottom: NaN };
    };
    const root = scope ? document.querySelector(scope) : document;
    const plate = [...(root?.querySelectorAll('[data-chip="model"]') ?? [])].find((el) => el.offsetParent);
    const field = plate?.closest('[data-composer-row]')?.parentElement?.querySelector('[data-composer]');
    return {
      menu: box(document.querySelector('[role="menu"][data-state="open"]')),
      hint: box(document.querySelector('[role="menu"][data-state="open"] [data-segments-hint]')),
      plate: box(plate),
      field: box(field),
    };
  }, within);

export const scenes = {
  ...ref('new', { sizes: NEW }),
  ...ref('work', { sizes: WORKING }),
  ...ref('limit', { sizes: CHAT }),

  // The pickers: upwards in a chat, over the field, downwards in New chat. The model plate has the
  // effort under the models: the line under the switch says what the level under the pointer does.
  'composer-model-menu': mock(done(), (page) => openChip(page, 'Model')),
  'composer-mode-menu': mock(done(), (page) => openChip(page, 'Permission mode')),
  'composer-effort-hint': checked('composer-effort-hint', done(), async (page) => {
    await openChip(page, 'Model');
    await page.getByRole('menuitemradio', { name: 'High', exact: true }).hover();
    await pause(page, 300);
    const hint = (await page.locator('[data-segments-hint]').textContent())?.trim() ?? '';
    same('the line under the switch', hint.startsWith('High:'), true);
  }),
  // Haiku stops at High: picked in the menu, the menu stays and Extra high and Max stay in the
  // switch, faded, and say why.
  'composer-effort-haiku': checked('composer-effort-haiku', 'demo,open:m1', async (page) => {
    await pause(page, 700);
    await openChip(page, 'Model');
    await page.getByRole('menuitemradio', { name: /^Haiku/ }).first().click();
    await pause(page, 600);
    same('the menu', await page.locator('[role="menu"][data-state="open"]').count(), 1);
    const max = page.getByRole('menuitemradio', { name: 'Max', exact: true });
    same('Max', await max.getAttribute('aria-disabled'), 'true');
    await max.hover();
    await pause(page, 900);
  }),
  // Across the switch the pointer lights each level as a row of a menu is lit, and the keys light
  // theirs the same way, without a ring; Up and Down come into it on the current level.
  'composer-effort-hover': checked('composer-effort-hover', done(), async (page) => {
    await openChip(page, 'Model');
    for (const name of ['High', 'Extra high', 'Max']) {
      await page.getByRole('menuitemradio', { name, exact: true }).hover();
      await pause(page, 150);
    }
    await pause(page, 300);
    same('the lit level', await litLevel(page), { name: 'Max', lit: true, ring: false });
  }),
  // The keys come into the switch on the current level, and it shows they are there: its ground
  // takes the tint of a lit row.
  'composer-effort-keys': checked('composer-effort-keys', done(), async (page) => {
    await page.locator('[data-chip="model"]').focus();
    await page.keyboard.press('Enter');
    await pause(page, 400);
    const rest = await restingLevel(page);
    await page.keyboard.press('End');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowUp');
    await pause(page, 300);
    same('Up comes in on', await litLevel(page, rest), { name: 'Medium', lit: true, ring: false });
    await page.keyboard.press('ArrowRight');
    await pause(page, 300);
    same('the lit level', await litLevel(page, rest), { name: 'High', lit: true, ring: false });
  }),
  // Opened by a click, then Down past the models: the keys are at the current level, and it says so.
  'composer-effort-keys-in': checked('composer-effort-keys-in', done(), async (page) => {
    await openChip(page, 'Model');
    const rest = await restingLevel(page);
    const models = await page.locator('[role="menu"][data-state="open"] [data-menu-scroll] [role="menuitemradio"]').count();
    const at = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[role="menu"][data-state="open"] [data-menu-scroll] [role="menuitemradio"]')];
      return rows.indexOf(document.activeElement);
    });
    for (let i = at; i < models; i++) await page.keyboard.press('ArrowDown');
    await pause(page, 300);
    same('the keys are at', await litLevel(page, rest), { name: 'Medium', lit: true, ring: false });
  }),
  // The window at its smallest: the models scroll, the switch and its line stay in the menu.
  'composer-model-menu-min': checked('composer-model-menu-min', done(), async (page, tools) => {
    await tools.resize(900, 560);
    await pause(page, 600);
    await openChip(page, 'Model');
    await pause(page, 300);
    const { menu, hint, field } = await menuBoxes(page, '');
    same('the line under the switch is in the menu', hint.bottom <= menu.bottom + 0.5, true);
    same('the menu is over the field', menu.bottom <= field.top, true);
  }),
  // Picked on, then a model without it: the switch holds a dot in its ring and says why.
  'composer-ultracode-held': checked('composer-ultracode-held', 'demo,open:m1', async (page) => {
    await pause(page, 700);
    await page.locator('[data-chip="ultracode"]').click();
    await pause(page, 500);
    await pickChip(page, 'Model', /^Haiku/);
    await pause(page, 500);
    const plate = page.locator('[data-chip="ultracode"]');
    same('Ultracode', await plate.getAttribute('aria-pressed'), 'false');
    same('its ring', await plate.locator('.held').count(), 1);
    await plate.hover();
    await pause(page, 900);
  }),
  // While the chat waits, Ultracode and then a level: each plate whose value changed has its dot.
  'composer-ultracode-later': checked('composer-ultracode-later', 'demo,open:m3', async (page) => {
    await pause(page, 700);
    const dot = (chip) => page.locator(`[data-chip="${chip}"] .later`).count();
    await page.locator('[data-chip="ultracode"]').click();
    await pause(page, 500);
    same('the dots after Ultracode', [await dot('model'), await dot('ultracode')], [0, 1]);
    await pickChip(page, 'Model', /^High$/u);
    same('the dots after a level', [await dot('model'), await dot('ultracode')], [1, 1]);
    await page.mouse.move(0, 0);
    await pause(page, 300);
  }),
  // A level picked while the chat waits: the plate says it, with the dot of the next message.
  'composer-effort-later': checked('composer-effort-later', 'demo,open:m3', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', /^High$/u);
    const plate = page.locator('[data-chip="model"]');
    same('the plate', (await plate.textContent())?.replace(/\s+/gu, ' ').trim(), 'Opus 5.5 · High');
    await plate.hover();
    await pause(page, 900);
  }),
  // Ultracode, a switch of its own: on, its ring is filled; the level stays.
  'composer-ultracode-on': checked('composer-ultracode-on', 'demo,open:m1', async (page) => {
    await pause(page, 700);
    const plate = page.locator('[data-chip="ultracode"]');
    await plate.click();
    await pause(page, 500);
    same('Ultracode', await plate.getAttribute('aria-pressed'), 'true');
    await page.mouse.move(0, 0);
    await pause(page, 300);
  }),
  'composer-model-loading': mock('demo,no-catalog,open:m1', (page) => openChip(page, 'Model')),
  'composer-mode-policy': mock('policy,open:m1', (page) => openChip(page, 'Permission mode')),
  'composer-pick-pending': mock('demo,slow-options,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Permission mode', /^Plan/);
    await pause(page, 500);
  }),
  // A model picked in a running chat whose CLI is slow: the menu stays, and until the CLI answered
  // the other models and the switch wait, faded, and say so; a click on one of them takes nothing.
  'composer-model-waiting': checked('composer-model-waiting', 'demo,slow-options,open:m1', async (page) => {
    await pause(page, 700);
    await openChip(page, 'Model');
    await page.getByRole('menuitemradio', { name: /^Haiku/ }).first().click();
    await pause(page, 400);
    const sonnet = page.getByRole('menuitemradio', { name: /^Sonnet/ }).first();
    same('Sonnet waits', await sonnet.getAttribute('aria-disabled'), 'true');
    // A row that waits is reachable, so a click comes to it (the pointer is not kept off it).
    await sonnet.click({ force: true });
    await pause(page, 300);
    same('the menu', await page.locator('[role="menu"][data-state="open"]').count(), 1);
    const haiku = page.getByRole('menuitemradio', { name: /^Haiku/ }).first();
    same('the pick', await haiku.getAttribute('aria-checked'), 'true');
    same('the switch says', (await page.locator('[data-segments-hint]').textContent())?.trim(), 'One moment: the last change is being applied');
    await sonnet.hover();
    await pause(page, 900);
  }),
  'composer-pick-refused': mock('demo,action-error,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', /^Haiku/);
    await pause(page, 700);
  }),
  'composer-pick-later': mock('demo,open:m3', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', /^Sonnet/);
    await page.locator('[data-chip="model"]').hover();
    await pause(page, 900);
  }),
  'composer-credits': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', /^Fable/);
    await pause(page, 500);
  }),
  'new-project-menu': mock(NEW_CHAT, (page) => openChip(page, 'Project')),
  // Downwards under the plate, or where that has no room over the field: never on it.
  'new-model-menu': checked('new-model-menu', NEW_CHAT, async (page) => {
    await openChip(page, 'Model');
    const { menu, plate, field } = await menuBoxes(page, IN_NEW);
    same('the field is clear', menu.top >= plate.bottom || menu.bottom <= field.top, true);
  }),
  'new-mode-menu': mock(NEW_CHAT, (page) => openChip(page, 'Permission mode')),
  'new-ultracode': mock(NEW_CHAT, async (page) => {
    await page.locator(`${IN_NEW} [data-chip="ultracode"]`).click();
    await pause(page, 400);
  }),
  'new-account-menu': mock(NEW_CHAT, async (page) => {
    await page.locator('[data-draft-account]').click();
    await pause(page, 400);
  }),

  // Bypass: only in a chat, behind its dialog.
  'composer-bypass-dialog': mock('demo,open:m1', async (page) => {
    await openModeMenu(page);
    await page.getByRole('menuitemradio', { name: /^Bypass/ }).click();
    await pause(page, 600);
  }),
  'composer-bypass-policy': mock('worktree,policy,open:mw1', (page) => openModeMenu(page)),
  'composer-bypass-on': mock('worktree,bypass,open:mw1', (page) => pause(page, 900)),

  // The `/` and `@` lists: matches, none, Esc closes and nothing stops.
  'composer-slash': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 400);
  }),
  'composer-slash-match': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/tri');
    await pause(page, 400);
  }),
  'composer-slash-none': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/zzzz');
    await pause(page, 400);
  }),
  'composer-slash-esc': mock(working(), async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/zzzz');
    await pause(page, 300);
    await page.keyboard.press('Escape');
    await pause(page, 400);
    if ((await page.locator('[data-slash-list]').count()) > 0) throw new Error('Esc left the list open');
    if ((await page.locator('[data-stop]').count()) === 0) throw new Error('Esc stopped the turn');
  }),
  'composer-mention': mock(done(), async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('Look at @src');
    await pause(page, 900);
  }),
  // With a worktree picked, `@` lists the folder its chat will run in.
  'new-worktree-mention': mock('worktree', async (page) => {
    await openChip(page, 'Project');
    await page.getByRole('option', { name: /cedar-3f2/u }).click();
    await pause(page, 400);
    await homeBox(page).click();
    await page.keyboard.type('Look at @');
    await pause(page, 900);
    if ((await page.locator('[data-mention-list] [role="option"]').count()) === 0)
      throw new Error('the @ list of the worktree is empty');
  }),
  'new-slash': mock(NEW_CHAT, async (page) => {
    await pause(page, 700);
    await homeBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 400);
  }),

  // Files: a picture and a refused file.
  'composer-files': mock(done(), async (page) => {
    await pause(page, 600);
    await attachImage(page);
    await chatBox(page).click();
    await page.keyboard.type('What is wrong with this frame?');
    await pause(page, 300);
  }),
  'composer-file-refused': mock(done(), async (page) => {
    await pause(page, 600);
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: 'photo.bmp',
        mimeType: 'image/bmp',
        buffer: Buffer.from('BM'),
      });
    await pause(page, 500);
  }),
  'new-files-only': mock(NEW_CHAT, async (page) => {
    await pause(page, 600);
    await attachImage(page);
    await pause(page, 300);
  }),

  // The dock: the queue, Edit, the checklist, the context figure.
  'dock-queue': mock(working('chat-queue'), (page) => pause(page, 900)),
  // A turn runs, a message waits, the context runs low and Ultracode is on: as 11 C draws it.
  'dock-queue-busy': checked('dock-queue-busy', working('chat-queue,chat-context-low'), async (page) => {
    await pause(page, 900);
    await chatBox(page).click();
    await page.keyboard.type('And keep the last size when the host restarts');
    await page.locator('[data-chip="ultracode"]').click();
    await pause(page, 500);
    const meter = page.locator('[data-context-meter]');
    same('the context figure', await meter.getAttribute('data-context-meter'), 'low');
    await page.mouse.move(0, 0);
    await pause(page, 300);
  }),
  'dock-queue-edit': mock(working('chat-queue'), async (page) => {
    await pause(page, 900);
    await chatBox(page).click();
    await page.keyboard.type('and keep the tests green');
    await page.locator('[data-queue-edit]').first().click();
    await pause(page, 900);
  }),
  'dock-todos': mock(working('chat-todos'), (page) => pause(page, 900)),
  'dock-todos-open': mock(working('chat-todos'), async (page) => {
    await pause(page, 900);
    await page.locator('[data-todo-line] [aria-expanded]').click();
    await pause(page, 400);
  }),
  'dock-context-low': mock(working('chat-context-low'), (page) => pause(page, 900)),
  'dock-goal': mock('demo,goal,open:m1', (page) => pause(page, 900)),

  // Stop and Send together; Stop that nothing ends becomes "Stop now".
  'composer-queues': mock(working(), async (page) => {
    await pause(page, 700);
    await typeInComposer(page, 'Also check the bridge.');
    await pause(page, 600);
  }),
  'composer-stop-now': mock(working('stop-hangs'), async (page) => {
    await pause(page, 700);
    await page.locator('[data-stop]').click();
    await pause(page, 8600);
    await page.locator('[data-stop]').hover();
    await pause(page, 600);
  }),
  // Stop goes with the turn it stopped, clicked or pressed with Enter: the keys go to the box, never
  // to the page. The webview fires a blur on a control it takes away.
  ...Object.fromEntries(
    [
      ['composer-stop-focus', (stop) => stop.click()],
      ['composer-stop-focus-key', (stop) => stop.focus().then(() => stop.press('Enter'))],
    ].map(([name, press]) => [
      name,
      mock('demo,open:m1', async (page) => {
        await pause(page, 900);
        await typeInComposer(page, 'Tell me a long story');
        const stop = page.locator('[data-stop]');
        await stop.waitFor();
        await pause(page, 300);
        await press(stop);
        await stop.waitFor({ state: 'detached', timeout: 20_000 });
        await pause(page, 300);
        const at = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? 'the page');
        same('the focus after Stop', at, 'Message');
      }),
    ]),
  ),

  // Bars in the composer's place.
  'dock-archived': mock('demo,archived,open:m3', (page) => pause(page, 900)),
  'dock-worktree-removed': mock('worktree,worktree-removed,open:mw1', (page) => pause(page, 900)),
  'dock-cannot-continue': mock('ref,chat-failed:start,open:limit', (page) => pause(page, 900)),

  // A new chat is named by its first line at once, then by the title the CLI made of it; the
  // header, the tab and the sidebar follow.
  ...Object.fromEntries(
    [
      ['new-named-first-line', 700, FIRST_LINE],
      ['new-named-generated', 2600, 'Here I will write feedback'],
    ].map(([name, wait, title]) => [
      name,
      checked(name, NEW_CHAT, async (page) => {
        await startFromHome(page, FIRST_MESSAGE, wait);
        same('the header', (await page.locator('[data-chat-title]').first().textContent())?.trim(), title);
      }),
    ]),
  ),
  // New chat: a refused start keeps text and files; a signed-out account signs in in Send's place.
  'new-refused': mock(`${NEW_CHAT},refusal-busy`, (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'new-signed-out': mock(`${NEW_CHAT},acc-signedout`, (page) => pause(page, 900)),
  // The project's folder is missing: Locate picks it (the mock's picker answers at once), or says why not.
  'new-missing': mock(`${NEW_CHAT},proj-missing`, (page) => pause(page, 900)),
  'new-missing-located': mock(`${NEW_CHAT},proj-missing`, async (page) => {
    await page.getByRole('button', { name: 'Locate', exact: true }).click();
    await pause(page, 900);
  }),
  'new-missing-refused': mock(`${NEW_CHAT},proj-missing,proj-refused`, async (page) => {
    await page.getByRole('button', { name: 'Locate', exact: true }).click();
    await pause(page, 900);
  }),
  // New worktree from the project menu is Git's dialog; Create picks the new worktree for the draft.
  'new-worktree': mock('worktree', async (page) => {
    await openChip(page, 'Project');
    await page.getByRole('option', { name: 'New worktree' }).click();
    await pause(page, 900);
  }),
  'new-worktree-picked': mock('worktree', async (page) => {
    await openChip(page, 'Project');
    await page.getByRole('option', { name: 'New worktree' }).click();
    await pause(page, 900);
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await pause(page, 1200);
  }),

  // The smallest window, the Agents panel floating over the chat: a composer of about 580 keeps
  // every plate whole; Send and Stop stay.
  'composer-narrow': checked('composer-narrow', working('narrow,panel:agents'), async (page) => {
    await pause(page, 900);
    same('what leaves the composer', await checkComposer(page), []);
    const row = await narrowRow(page);
    same('the composer is wider than the first step', row.width >= 480, true);
    same('the model plate', row.model, 'Opus 5.5 · Medium');
  }),
  // The row gives way in steps as the composer narrows: under 480 the model plate drops "· Medium"
  // (its tooltip has it), under 420 Ultracode is its ring (its tooltip says what it is), under 380
  // the context figure its share. Beside a page, in windows of 1440 and 1360.
  'composer-narrow-level': checked('composer-narrow-level', SPLIT, async (page, tools) => {
    await tools.resize(1440, 900);
    await pause(page, 1200);
    const row = await narrowRow(page);
    same('the composer is between the steps', row.width > 420 && row.width < 480, true);
    same('the model plate', [row.model, row.modelTip], ['Opus 5.5', 'Opus 5.5 · Medium']);
    same('Ultracode', [row.ultracode, row.ring], ['Ultracode', false]);
  }),
  'composer-narrow-ring': checked('composer-narrow-ring', SPLIT, async (page, tools) => {
    await tools.resize(1360, 900);
    await pause(page, 1200);
    const row = await narrowRow(page);
    same('the composer is between the steps', row.width > 380 && row.width < 420, true);
    same('the model plate', [row.model, row.modelTip], ['Opus 5.5', 'Opus 5.5 · Medium']);
    same('Ultracode', [row.ring, row.ultracodeTip], [true, 'Ultracode: plans big tasks as workflows']);
    same('the context figure', row.context, '42k / 200k');
    same('what leaves the composer', await checkComposer(page), []);
  }),
  'composer-split': mock('ref,open:done,tabs:git=atlas+browser=localhost:5173,split', (page) =>
    pause(page, 1200),
  ),
  // The context figure at the right of the row, always there once a turn told it: its pie and
  // "42k / 200k"; its tooltip has the figures and the chat's tokens.
  'composer-context': mock(done(), async (page) => {
    await pause(page, 900);
    const meter = page.locator('[data-context-meter]');
    same('the context figure', (await meter.textContent())?.trim(), '42k / 200k');
    await meter.hover();
    await pause(page, 1200);
  }),
  // A turn runs and the context runs low beside a page: the figure is the share used only, the
  // plates give way; Stop and Send stay in the field, at 374 px and in a 360 px column (a composer of
  // 328).
  ...Object.fromEntries(
    [
      ['composer-split-context', null],
      ['composer-360-context', [1100, 700]],
    ].map(([name, size]) => [
      name,
      checked(
        name,
        working('chat-context-low,tabs:git=atlas+browser=localhost:5173,split'),
        async (page, tools) => {
          if (size) await tools.resize(...size);
          await pause(page, 1200);
          same('what leaves the composer', await checkComposer(page), []);
          same(
            'the context figure',
            (await page.locator('[data-context-meter="low"]').textContent())?.trim(),
            '88%',
          );
        },
      ),
    ]),
  ),
};
