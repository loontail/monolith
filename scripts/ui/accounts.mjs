// Scenes of the AI accounts: signing one in, the composer's and the chat's account, the folder rules
// and Settings › Accounts (docs/design/accounts.md).

import {
  checkSignIn,
  homeBox,
  mock,
  openAddAccount,
  openChatMenu,
  openSettings,
  pause,
  scrollToTop,
  signInStep,
} from './lib.mjs';

export const scenes = {
  'home-account-rows': mock('accounts', async (page) => {
    await page.getByRole('button', { name: /^Account: / }).click();
    await pause(page);
  }),

  // Accounts (ui-sessions.md 1, chat-structured.md 6)
  'add-account': mock('demo', async (page) => {
    await openAddAccount(page);
    await pause(page, 400);
  }),
  'add-account-none': mock('no-existing', openAddAccount),
  'add-account-signin': mock('no-existing', signInStep),
  'add-account-needs-console': mock('no-existing,signin-console', async (page) => {
    await signInStep(page);
    await pause(page, 600);
  }),
  'add-account-nobrowser': mock('no-existing,signin-nobrowser', signInStep),
  'add-account-console': mock('no-existing,signin-console', async (page) => {
    await signInStep(page);
    await page.getByRole('button', { name: 'Open sign-in console' }).click();
    await pause(page, 900);
  }),
  'add-account-auto': mock('no-existing,signin-auto', async (page) => {
    await signInStep(page);
    await pause(page, 2000);
  }),
  'add-account-result': mock('no-existing', checkSignIn),
  'add-account-adopted': mock('demo', async (page) => {
    await openAddAccount(page);
    await pause(page, 400);
    await page.getByRole('button', { name: 'Use it' }).click();
    await pause(page, 500);
  }),
  'add-account-mismatch': mock('no-existing,signin-mismatch', checkSignIn),
  'add-account-changed': mock('no-existing,signin-changed', checkSignIn),
  'add-account-notyet': mock('no-existing,signin-notyet', checkSignIn),

  // Per-chat accounts (W3-04, docs/design/accounts.md): the home chip with its reason line,
  // a signed-out pick, the project default, the contradiction line, the folder rules and
  // the account kind, the open chat's chip, "Continue in a terminal", the sidebar avatars
  // and the footer overview.
  'account-home-chip': mock('account-rules', async (page) => {
    await page.getByRole('button', { name: /^Account: / }).click();
    await pause(page);
  }),
  'account-home-signedout': mock('work-signedout', async (page) => {
    await homeBox(page).click();
    await page.keyboard.type('Check the release notes');
    await pause(page, 300);
  }),
  'account-project-default': mock('account-rules', async (page) => {
    await page.getByRole('button', { name: /^Account: / }).click();
    await pause(page);
    await page.locator('[data-project-default]').click();
    await pause(page, 400);
    await page.getByRole('button', { name: /^Account: / }).click();
    await pause(page);
  }),
  'account-contradiction': mock('account-rules', async (page) => {
    await page.getByRole('button', { name: /^Account: / }).click();
    await pause(page);
    await page.locator('[data-account-row="mockhome"]').click();
    await pause(page, 400);
  }),
  'account-folder-rules': mock('account-rules', async (page) => {
    await openSettings(page, 'AI accounts');
    await scrollToTop(page, '[data-folder-rules]');
  }),
  'account-kind': mock('account-rules', async (page) => {
    await openSettings(page, 'AI accounts');
    await page.getByRole('button', { name: 'Confirm kind' }).first().click();
    await pause(page);
    await page.getByRole('radio', { name: /^Organization/ }).click();
    await pause(page, 300);
  }),
  'account-chat-chip': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-account-chip]').click();
    await pause(page);
  }),
  'account-chat-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
  }),
  'account-terminal': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Continue in a terminal/ }).click();
    await pause(page, 600);
  }),
  'policy-account': mock('policy,accounts', async (page) => {
    await openSettings(page, 'AI accounts');
    await pause(page, 300);
    await page.locator('[role="dialog"] [data-policy-badge]').first().click();
    await pause(page);
  }),
  'account-chip': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await page.locator('[data-account-chip]').hover();
    await pause(page, 900);
  }),
};
