// Scenes of Settings, Permissions (docs/design/redesign/context-tools.md 2.9): as the reference draws
// it, every state of the list and of a row, the question before the user's own setup, and a walk with
// the keyboard.

import { mock, openSettings, pause, ref } from './lib.mjs';

const page_ = '[data-settings-page]';
const rule = (raw) => `[data-rule="${raw}"]`;
const PNPM = rule('Bash(pnpm:*)');
const PUSH = rule('Bash(git push:*)');

/** As after a click: the focus has no ring. */
const byPointer = async (page) => {
  await page.locator(`${page_} h3`).click();
  await pause(page, 150);
};
const take = async (page, row) => {
  await page.locator(`${row} button`).click();
  await pause(page, 350);
};
/** Throws unless a row's state is `want`. */
const expectState = async (page, row, want) => {
  const state = await page.locator(row).getAttribute('data-rule-state');
  if (state !== want) throw new Error(`${row} is ${state}, not ${want}`);
};

const SIZES = {
  'settings-window': { w: 1040, h: 720, radius: 14 },
  'rule-row': { w: 752, h: 52, pad: '11px 14px' },
  'a rules card': { at: `${page_} [data-card]`, w: 754, radius: 8 },
  'a rules label': {
    at: `${page_} section > :first-child`,
    h: 20,
    lines: true,
  },
  'the account': { at: '[data-settings-account]', h: 26, radius: 8 },
  'a remove button': {
    at: `${page_} [data-rule] button`,
    w: 30,
    h: 30,
    radius: 6,
  },
};

/** The page, on the account that was adopted from the user's own login. */
const onOwnSetup = async (page) => {
  await openSettings(page, 'Permissions');
  await page.locator(PUSH).waitFor();
  await page.locator('[data-settings-account]').click();
  await page.getByRole('menuitemradio', { name: 'Claude Code (existing)' }).click();
  await page.locator(PUSH).waitFor();
};

/** A scene over the page in the reference's window, in both themes. */
const both = (name, flags = '', run = async () => {}) => {
  const at = (theme) =>
    mock(
      `ref,open:working,tabs:git=atlas+chat,panel:agents,settings:permissions${flags}${theme}`,
      async (page, tools) => {
        await page.locator(page_).waitFor();
        await pause(page, 500);
        await run(page, tools);
      },
    );
  return { [name]: at(''), [`${name}-light`]: at(',theme:light') };
};

export const scenes = {
  ...ref('sperm', {
    run: async (page) => {
      await page.locator(PNPM).waitFor();
      await byPointer(page);
    },
    sizes: SIZES,
  }),

  // A rule that was removed, its Undo, and several of them.
  ...both('sperm-removed', '', async (page) => {
    await take(page, PNPM);
    await take(page, PUSH);
    await expectState(page, PNPM, 'removed');
    await byPointer(page);
  }),
  'sperm-undo': both('x', '', async (page) => {
    await take(page, PNPM);
    const undo = await page.evaluate(() => document.activeElement?.textContent?.trim());
    if (undo !== 'Undo') throw new Error(`after the removal the focus is on ${undo}`);
    await page.keyboard.press('Enter');
    await pause(page, 350);
    await expectState(page, PNPM, 'set');
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    if (focused !== 'Remove pnpm *') throw new Error(`after Undo the focus is on ${focused}`);
    // What was removed is gone when the page is left.
    await take(page, PNPM);
    await page.getByRole('tab', { name: 'About', exact: true }).click();
    await page.getByRole('tab', { name: 'Permissions', exact: true }).click();
    await page.locator(PUSH).waitFor();
    if (await page.locator(PNPM).count()) throw new Error('a removed rule came back by itself');
  }).x,

  ...both('sperm-managed', ',rules-managed'),
  ...both('sperm-problem', ',rules-problem', async (page) => {
    await page.locator('[data-file-problem="settingsLink"] button').click();
    await pause(page, 300);
    await byPointer(page);
  }),
  ...both('sperm-none', ',rules-none'),
  ...both('sperm-reading', ',rules-slow'),
  ...both('sperm-refused', ',rules-refused'),
  ...both('sperm-forms', ',rules-hidden,rules-many'),
  ...both('sperm-changed', ',rules-changed', async (page) => {
    await take(page, PUSH);
    await pause(page, 300);
    await expectState(page, PUSH, 'set');
    const said = await page.locator(`${PUSH} [role="alert"]`).textContent();
    if (said !== 'The file changed. Try again.') throw new Error(`the row says ${said}`);
    await byPointer(page);
  }),
  'sperm-changed-again': both('x', ',rules-changed', async (page) => {
    await take(page, PUSH);
    await pause(page, 300);
    await take(page, PUSH);
    await expectState(page, PUSH, 'removed');
  }).x,
  ...both('sperm-read-only', ',rules-read-only', async (page) => {
    await take(page, PUSH);
    await byPointer(page);
  }),

  // The account: the open chat's, another one, and the menu.
  'sperm-account': both('x', '', async (page) => {
    const pick = page.locator('[data-settings-account]');
    if ((await pick.textContent()).trim() !== 'Claude Personal')
      throw new Error("not the open chat's account");
    await take(page, PNPM);
    await pick.click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await pause(page, 300);
  }).x,
  'sperm-account-other': both('x', '', async (page) => {
    await take(page, PNPM);
    await page.locator('[data-settings-account]').click();
    await page.getByRole('menuitemradio', { name: 'Claude Work' }).click();
    await page.locator(PNPM).waitFor();
    await expectState(page, PNPM, 'set');
    // The next time Settings opens it is the open chat's again.
    await page.keyboard.press('Escape');
    await openSettings(page, 'Permissions');
    const now = (await page.locator('[data-settings-account]').textContent()).trim();
    if (now !== 'Claude Personal') throw new Error(`Settings opened on ${now}`);
  }).x,

  // The user's own setup: asked once, No does nothing, Esc is No.
  'sperm-own-setup': mock('demo,accounts,open:m1,settings:permissions', async (page) => {
    await page.locator(PUSH).waitFor();
    await page.locator('[data-settings-account]').click();
    await page.getByRole('menuitemradio', { name: 'Claude Code (existing)' }).click();
    await page.locator(PUSH).waitFor();
    await take(page, PUSH);
    await page.getByRole('alertdialog').waitFor();
    await pause(page, 900);
  }),
  'sperm-own-setup-answers': mock('demo,accounts,open:m1,settings:permissions', async (page) => {
    await page.locator(PUSH).waitFor();
    await page.locator('[data-settings-account]').click();
    await page.getByRole('menuitemradio', { name: 'Claude Code (existing)' }).click();
    await page.locator(PUSH).waitFor();
    await take(page, PUSH);
    await page.getByRole('alertdialog').waitFor();
    await page.keyboard.press('Escape');
    await pause(page, 400);
    await expectState(page, PUSH, 'set');
    await take(page, PUSH);
    await pause(page, 900);
    await page.getByRole('alertdialog').getByRole('button', { name: 'Change', exact: true }).click();
    await pause(page, 400);
    await expectState(page, PUSH, 'removed');
    const undo = await page.evaluate(() => document.activeElement?.textContent?.trim());
    if (undo !== 'Undo') throw new Error(`after the answer the focus is on ${undo}`);
    await take(page, PNPM);
    await expectState(page, PNPM, 'removed');
  }),
  'sperm-no-account': mock('empty', async (page) => {
    await openSettings(page, 'Permissions');
    await pause(page, 300);
  }),
};
