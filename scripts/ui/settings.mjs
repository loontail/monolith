// Scenes of Settings.

import { mock, openSettings, pause } from './lib.mjs';

export const scenes = {
  'settings-general': async (page) => openSettings(page),
  'settings-accounts': async (page) => openSettings(page, 'Accounts'),
  'settings-projects': async (page) => openSettings(page, 'Projects'),
  'settings-cli': async (page) => openSettings(page, 'Command line'),
  'settings-about': async (page) => openSettings(page, 'About'),
  'link-dialog': async (page) => {
    await openSettings(page, 'About');
    await page.getByRole('button', { name: 'Tauri' }).click();
    await pause(page);
  },
  'settings-chats': mock('demo,no-thinking-display', (page) => openSettings(page, 'Chats')),
  'settings-chats-available': mock('demo', (page) => openSettings(page, 'Chats')),
  'settings-accounts-states': mock('accounts', (page) => openSettings(page, 'Accounts')),
  'settings-account-menu': mock('accounts', async (page) => {
    await openSettings(page, 'Accounts');
    await page.getByRole('button', { name: 'Actions for Work' }).click();
    await pause(page);
  }),
  'settings-account-signout': mock('accounts', async (page) => {
    await openSettings(page, 'Accounts');
    await page.getByRole('button', { name: 'Actions for Work' }).click();
    await pause(page);
    await page.getByRole('menuitem', { name: /^Sign out/ }).click();
    await pause(page);
  }),
  'settings-account-edit': mock('accounts', async (page) => {
    await openSettings(page, 'Accounts');
    await page.getByRole('button', { name: 'Actions for Work' }).click();
    await pause(page);
    await page.getByRole('menuitem', { name: /^Rename/ }).click();
    await pause(page);
  }),
  'settings-notifications': mock('demo', async (page) => {
    await openSettings(page, 'Notifications');
    await pause(page, 400);
  }),

  // Command line (ui-sessions.md 5)
  'settings-cli-ok': mock('demo', (page) => openSettings(page, 'Command line')),
  'settings-cli-old': mock('cli-old', (page) => openSettings(page, 'Command line')),
  'settings-cli-missing': mock('cli-missing', (page) => openSettings(page, 'Command line')),
  'settings-lsp': mock('demo,lsp', (page) => openSettings(page, 'Language servers')),
  'settings-lsp-download': mock('demo,lsp', async (page) => {
    await openSettings(page, 'Language servers');
    await page.getByRole('button', { name: 'Download clangd' }).click();
    await pause(page, 700);
  }),
  'settings-lsp-notices': mock('demo,lsp', async (page) => {
    await openSettings(page, 'Language servers');
    await page.locator('[data-lsp-server="texlab"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
};
