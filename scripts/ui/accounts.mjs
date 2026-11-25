// Scenes of the AI accounts (docs/design/redesign/accounts-settings.md 2.5, 2.6, 2.10, 2.14): their
// page in Settings, linking one, signing in again, the questions before signing out and removing, the
// chip of a chat and of New chat with its menu, as the reference draws them, and every state of them.

import { mock, openSettings, pause, ref } from './lib.mjs';

// ---- What they measure, as the reference does ----

const WINDOW = {
  'settings-window': { w: 1040, h: 720, radius: 14 },
  'master-list': { w: 224 },
  'master-row': { h: 48 },
  'the settings menu': { at: '[data-settings] > div:first-child', w: 216 },
};
const PAGE = {
  'a row of a card': { at: '[data-settings-group="limits"] [data-measure="limit-row"]', w: 528 },
  'a bar': { at: '[data-settings-group="limits"] [role="meter"]', w: 120, h: 5 },
  'its avatar': { at: '[data-detail-head] > span:first-child > *', w: 44, h: 44, radius: 8 },
};
const LINK = {
  'link-dialog': { w: 440, radius: 14, pad: '22px' },
  'link-name': { w: 200, h: 32 },
};
const CHIP = { 'account-chip': { h: 26, radius: 8 } };
const MENU = {
  'the account menu': { at: '[data-overlay="menu"]', w: 344, radius: 12, pad: '6px' },
  'a row of two lines': { at: '[data-overlay="menu"] [role="menuitemradio"]', w: 330, h: 57, radius: 6 },
};
const QUESTION = { 'a question': { at: '[data-overlay="dialog"] [role="alertdialog"]', w: 520, radius: 14 } };

// ---- Getting there ----

/** The page of the window. */
const page_ = '[data-settings-page]';
/** As after a click: the focus has no ring. */
const byPointer = async (page) => {
  await page.locator(`${page_} h3`).first().click();
  await pause(page, 150);
};
/** Throws unless the window looks as `what` says. */
const expectThat = async (page, what, check, arg) => {
  const said = await page.evaluate(check, arg);
  if (said !== true) throw new Error(`${what}: ${said}`);
};

/** A scene over AI accounts in the reference's window, in both themes. */
const accounts = (name, flags = '', run = async () => {}) =>
  Object.fromEntries(
    ['', ',theme:light'].map((look, i) => [
      i === 0 ? name : `${name}-light`,
      mock(`ref,open:working,tabs:git=atlas+chat,panel:agents,settings:aiAccounts${flags}${look}`, async (page) => {
        await page.locator(page_).waitFor();
        await pause(page, 500);
        await run(page);
      }),
    ]),
  );

const openLink = async (page) => {
  await page.locator('[data-master-add]').click();
  await page.locator('[data-link-account]').waitFor();
  await pause(page, 400);
};
const signIn = async (page, wait = 400) => {
  await openLink(page);
  await page.locator('[data-link-sign-in]').click();
  await pause(page, wait);
};
const dots = async (page, item) => {
  await page.locator('[data-detail-head] button[aria-label="More"]').click();
  await pause(page);
  if (item) {
    await page.getByRole('menuitem', { name: item }).click();
    await pause(page, 400);
  }
};
const account = (page, label) => page.locator('[data-settings] [role="tab"]', { hasText: label }).first();

/** The chat of the picture whose account is Claude Work, and its chip. */
const LIMITED = 'ref,open:limit,tabs:git=atlas+chat';
const openChip = async (page) => {
  await page.locator('[data-account-chip]').waitFor();
  await pause(page, 300);
  await page.locator('[data-account-chip]').click();
  await page.locator('[data-overlay="menu"]').waitFor();
  await pause(page, 400);
};
const openDraftChip = async (page) => {
  await page.locator('[data-draft-account]').waitFor();
  await pause(page, 300);
  await page.locator('[data-draft-account]').click();
  await page.locator('[data-overlay="menu"]').waitFor();
  await pause(page, 400);
};

// ---- Continue in another account (2.10-2.12) ----

const DIALOG = {
  'the dialog': { at: '[data-continue-dialog]', w: 520, radius: 14, pad: '22px' },
  'from and to': { at: '[data-continue-move]', radius: 8, pad: '13px 16px' },
};
const row = (page, label) => page.locator('[data-overlay="menu"] [role^="menuitem"]', { hasText: label }).first();
/** The chip's menu, then the row of `label` under "Continue in". */
const continueIn = (label, wait = 700) => async (page) => {
  await openChip(page);
  await row(page, label).click();
  await pause(page, wait);
};
const openContinue = continueIn('Claude Personal');
/** A scene of a move, in Black and in Fog. */
const moves = (name, flags, run) =>
  Object.fromEntries(['', ',theme:light'].map((look, i) => [i === 0 ? name : `${name}-light`, mock(`${flags}${look}`, run)]));
const handOff = async (page) => {
  await openContinue(page);
  await page.locator('[data-continue-action="summary"]').click();
  await page.locator('[data-handoff-dialog]').waitFor();
  await pause(page, 700);
};

export const scenes = {
  // ---- The reference ----
  ...ref('sai', { run: byPointer, sizes: { ...WINDOW, ...PAGE, ...CHIP } }),
  ...ref('slink', { run: openLink, sizes: { ...WINDOW, ...LINK } }),
  ...ref('acc', { run: openChip, sizes: { ...CHIP, ...MENU } }),
  ...ref('cont', {
    run: async (page) => {
      await openContinue(page);
      await page.locator('[data-continue-yes]').waitFor();
      await expectThat(page, 'Cancel has the focus beside an amber line', () =>
        document.activeElement?.textContent?.trim() === 'Cancel' || `it is ${document.activeElement?.textContent}`,
      );
    },
    sizes: DIALOG,
  }),

  // ---- Continue in another account: its states, refusals, Undo and the hand-off ----
  ...moves('cont-loading', LIMITED, continueIn('Claude Personal', 220)),
  ...moves('cont-into-organization', 'ref,open:done,tabs:git=atlas+chat', continueIn('Claude Work')),
  ...moves('cont-working', LIMITED, async (page) => {
    await openContinue(page);
    await page.locator('[data-continue-yes]').click();
    await pause(page, 150);
  }),
  ...moves('cont-moved', LIMITED, async (page) => {
    await openContinue(page);
    await page.locator('[data-continue-yes]').click();
    await page.locator('[data-undo-move]').waitFor();
    await pause(page, 500);
    await expectThat(page, 'the chip names the new account', () =>
      document.querySelector('[data-account-chip]')?.textContent?.includes('Claude Personal') || 'it does not',
    );
  }),
  ...moves('cont-undone', `${LIMITED},moved-pending`, async (page) => {
    await page.locator('[data-undo-move]').waitFor();
    await page.locator('[data-undo-move]').click();
    await page.locator('[data-undo-move]').waitFor({ state: 'detached' });
    await pause(page, 500);
    await expectThat(page, 'the chip is back', () =>
      document.querySelector('[data-account-chip]')?.textContent?.includes('Claude Work') || 'it is not',
    );
  }),
  ...moves('moved-pending', `${LIMITED},moved-pending`, async (page) => {
    await page.locator('[data-undo-move]').waitFor();
    await pause(page, 500);
  }),
  ...moves('cont-busy', `${LIMITED},cont-busy`, openContinue),
  ...moves('cont-notranscript', `${LIMITED},cont-notranscript`, openContinue),
  ...moves('cont-signedout', `${LIMITED},cont-signedout`, openContinue),
  ...moves('cont-failed', `${LIMITED},cont-failed`, async (page) => {
    await openContinue(page);
    await page.locator('[data-continue-yes]').click();
    await page.locator('[data-continue-refused]').waitFor();
    await pause(page, 300);
  }),
  ...moves('cont-stale', `${LIMITED},cont-stale`, async (page) => {
    await openContinue(page);
    await page.locator('[data-continue-yes]').click();
    await pause(page, 1200);
    await expectThat(page, 'the dialog reads again and stays', () =>
      (document.querySelector('[data-continue-dialog]') !== null &&
        document.querySelector('[data-continue-refused]') === null) ||
      'it does not',
    );
  }),
  ...moves('cont-off', `${LIMITED},cont-off`, openChip),
  ...moves('cont-off-switch', `${LIMITED},cont-off`, async (page) => {
    await openChip(page);
    await row(page, 'Claude Personal').click();
    await page.locator('[data-setting-row="continue-refpersonal"]').waitFor();
    await pause(page, 1400);
  }),
  ...moves('cont-after-answer', 'ref,open:working,tabs:git=atlas+chat', openChip),
  ...moves('handoff', `${LIMITED},cont-notranscript`, handOff),
  ...moves('handoff-loading', `${LIMITED},cont-notranscript`, async (page) => {
    await openContinue(page);
    await page.locator('[data-continue-action="summary"]').click();
    await pause(page, 120);
  }),
  ...moves('handoff-failed', `${LIMITED},cont-notranscript,handoff-failed`, handOff),
  ...moves('handoff-started', `${LIMITED},cont-notranscript`, async (page) => {
    await handOff(page);
    await page.locator('[data-handoff-start]').click();
    await page.locator('[data-handoff-dialog]').waitFor({ state: 'detached' });
    await page.locator('[data-divider="handedFrom"]').waitFor();
    await pause(page, 600);
  }),
  ...accounts('accounts-continue-in', '', async (page) => {
    await account(page, 'Claude Work').click();
    await page.locator('[data-settings-group="continue-in"]').scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),

  // ---- Settings, AI accounts ----
  ...accounts('accounts-work', '', async (page) => {
    await account(page, 'Claude Work').click();
    await pause(page, 400);
    await expectThat(page, 'the organization’s rules are listed', () =>
      document.querySelector('[data-settings-group="organization-rules"]')?.textContent?.includes(
        'Auto mode and bypass are off',
      ) || 'they are not',
    );
  }),
  ...accounts('accounts-signedout', ',acc-signedout'),
  ...accounts('accounts-apikey', ',acc-apikey'),
  ...accounts('accounts-changed', ',acc-changed'),
  ...accounts('accounts-expiring', ',acc-expiring'),
  ...accounts('accounts-nodate', ',acc-nodate,acc-noplan'),
  ...accounts('accounts-same', ',acc-same'),
  ...accounts('accounts-long', ',acc-long'),
  ...accounts('accounts-none', ',acc-none'),
  ...accounts('accounts-loading', ',acc-loading'),
  ...accounts('accounts-failed', ',acc-failed'),
  ...accounts('accounts-cli-missing', ',cli-missing'),
  ...accounts('accounts-cli-old', ',cli-old'),
  ...accounts('limits-none', ',acc-limits-none'),
  ...accounts('limits-old', ',acc-limits-old'),
  ...accounts('limits-all', ',acc-limits-all'),
  ...accounts('limits-loading', ',acc-limits-loading'),
  ...accounts('limits-failed', ',acc-limits-failed'),
  ...accounts('limits-checking', ',acc-limits-none,acc-limits-checking', async (page) => {
    await page.locator('[data-limits-check]').click();
    await pause(page, 400);
  }),
  'limits-checked': mock('ref,open:working,settings:aiAccounts,acc-limits-none', async (page) => {
    await page.locator('[data-limits-check]').click();
    await page.locator('[data-limit]').first().waitFor();
    await pause(page, 300);
  }),
  ...accounts('accounts-menu', '', (page) => dots(page)),
  ...accounts('accounts-rename', '', async (page) => {
    await dots(page, 'Rename');
    await page.keyboard.type('Claude Work');
    await page.keyboard.press('Enter');
    await pause(page, 400);
    await expectThat(page, 'a name that is taken is said', () =>
      document.querySelector('[data-detail-head] [role="alert"]')?.textContent?.includes('already') || 'it is not',
    );
  }),
  ...accounts('accounts-sign-out', '', (page) => dots(page, 'Sign out')),
  ...accounts('accounts-remove', ',acc-running', (page) => dots(page, 'Remove')),
  ...accounts('accounts-remove-refused', ',acc-refused', async (page) => {
    await dots(page, 'Remove');
    await page.locator('[data-account-yes]').click();
    await pause(page, 700);
  }),
  ...accounts('accounts-again-running', ',acc-running', async (page) => {
    await page.locator('[data-setting-row="sign-in"] button').click();
    await pause(page, 500);
  }),
  ...accounts('accounts-use-it', ',acc-changed', async (page) => {
    await page.getByRole('button', { name: 'Use it' }).click();
    await pause(page, 400);
  }),
  ...accounts('accounts-again', ',link-wait', async (page) => {
    await page.locator('[data-setting-row="sign-in"] button').click();
    await pause(page, 800);
  }),
  'accounts-again-done': mock('ref,open:working,settings:aiAccounts,acc-signedout', async (page) => {
    await page.locator('[data-setting-row="sign-in"] button').click();
    await page.locator('[data-sign-in="signedIn"]').waitFor();
    await pause(page, 300);
  }),
  'accounts-narrow': mock('ref,open:working,settings:aiAccounts,narrow', async (page) => {
    await page.locator(page_).waitFor();
    await pause(page, 400);
    await expectThat(page, 'nothing scrolls sideways', () => {
      const wide = [...document.querySelectorAll('[data-settings] *')].filter(
        (el) =>
          el.scrollWidth > el.clientWidth + 1 &&
          ['auto', 'scroll'].includes(getComputedStyle(el).overflowX) &&
          el.clientWidth > 0,
      );
      return wide.length === 0 || `${wide.length} elements scroll sideways`;
    });
  }),

  // ---- Linking ----
  ...accounts('link-starting', ',link-wait', (page) => signIn(page, 150)),
  ...accounts('link-browser', ',link-wait', (page) => signIn(page, 700)),
  ...accounts('link-checking', ',link-checking', (page) => signIn(page, 1300)),
  ...accounts('link-notfinished', ',link-notfinished', (page) => signIn(page, 2000)),
  ...accounts('link-apikey', ',link-apikey', (page) => signIn(page, 2000)),
  ...accounts('link-refused', ',link-refused', (page) => signIn(page, 2000)),
  ...accounts('link-fail', ',link-fail', (page) => signIn(page, 2000)),
  ...accounts('link-taken', ',link-taken', (page) => signIn(page, 500)),
  ...accounts('link-empty', '', async (page) => {
    await openLink(page);
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Enter');
    await pause(page, 200);
  }),
  ...accounts('link-cli-missing', ',cli-missing', openLink),
  ...accounts('link-console', ',link-notfinished', async (page) => {
    await signIn(page, 2000);
    await page.getByRole('button', { name: 'Use a console' }).click();
    await pause(page, 1200);
  }),
  'link-done': mock('ref,open:working,settings:aiAccounts', async (page) => {
    await page.locator(page_).waitFor();
    await signIn(page, 0);
    await page.locator('[data-link-account]').waitFor({ state: 'detached' });
    await pause(page, 400);
    await expectThat(page, 'the new account is the open one', () =>
      document.querySelector('[data-detail-head] h3')?.textContent?.trim() === 'Claude 3' ||
      `it is ${document.querySelector('[data-detail-head] h3')?.textContent}`,
    );
  }),

  // ---- The chips and the menu ----
  'chip-signedout': mock('ref,open:working,tabs:git=atlas+chat,acc-signedout', async (page) => {
    await page.locator('[data-account-chip]').waitFor();
    await pause(page, 400);
  }),
  'chip-narrow': mock('ref,open:working,narrow,panel:agents', async (page) => {
    await page.locator('[data-account-chip]').waitFor();
    await pause(page, 400);
  }),
  'chip-menu-signedout': mock('ref,open:working,acc-signedout', openChip),
  'chip-menu-light': mock(`${LIMITED},theme:light`, openChip),
  ...Object.fromEntries(
    ['', ',theme:light'].map((look, i) => [
      i === 0 ? 'draft-menu' : 'draft-menu-light',
      mock(`ref,open:working,tabs:git=atlas+new=atlas${look}`, openDraftChip),
    ]),
  ),
  'draft-signedout': mock('ref,open:working,tabs:git=atlas+new=atlas,acc-signedout', async (page) => {
    await page.locator('[data-draft-account]').waitFor();
    await pause(page, 400);
  }),
  // Work is at its limit in the reference: picked, the chip says until when; Send still works.
  'draft-limit': mock('ref,open:working,tabs:git=atlas+new=atlas', async (page) => {
    await openDraftChip(page);
    await page.locator('[data-overlay="menu"] [role^="menuitem"]', { hasText: 'Claude Work' }).click();
    await page.locator('[data-overlay="menu"]').waitFor({ state: 'detached' });
    await pause(page, 400);
    await expectThat(page, 'the chip says the limit', () =>
      /Limit until/u.test(document.querySelector('[data-draft-account]')?.textContent ?? '') ||
      `it says ${document.querySelector('[data-draft-account]')?.textContent}`,
    );
  }),
};
