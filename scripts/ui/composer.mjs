// Scenes of the composer and New chat: the chips and their menus, `/` commands, attachments, the
// queue, worktrees and Bypass.

import {
  attachImage,
  chatBox,
  mock,
  openChatMenu,
  openModeMenu,
  openSessionDetails,
  pause,
  pickChip,
  startFromHome,
  typeInComposer,
} from './lib.mjs';

export const scenes = {
  'chat-slash': mock('demo,open:m1', async (page) => {
    await chatBox(page).click();
    await page.keyboard.type('/re');
    await pause(page, 400);
  }),
  'chat-attach': mock('demo,open:m1', async (page) => {
    await attachImage(page);
    await chatBox(page).click();
    await page.keyboard.type('What is wrong with this frame?');
    await pause(page, 300);
  }),
  'chat-sent-image': mock('demo,open:m1', async (page) => {
    await attachImage(page);
    await typeInComposer(page, 'What is wrong with this frame?');
    await pause(page, 900);
  }),
  'chat-model-menu': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
  }),
  'chat-mode-menu': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Permission mode:/ }).click();
    await pause(page);
  }),
  'chat-effort-menu': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Effort:/ }).click();
    await pause(page);
  }),

  // Wave 1: the CLI's model catalog, effort and Ultracode, Auto and the disabled Bypass row
  'chat-model-fable': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
    await page.locator('[data-model="fable"]').hover();
    await pause(page);
  }),
  'chat-effort-ultracode': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Effort:/ }).click();
    await pause(page);
    await page.locator('[data-ultracode]').click();
    await pause(page, 500);
  }),
  'chat-effort-haiku': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
    await page.locator('[data-model="haiku"]').click();
    await pause(page, 500);
    await page.getByRole('button', { name: /^Effort:/ }).click();
    await pause(page);
  }),
  'chat-mode-haiku': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
    await page.locator('[data-model="haiku"]').click();
    await pause(page, 500);
    await page.getByRole('button', { name: /^Permission mode:/ }).click();
    await pause(page);
  }),
  'chat-no-catalog': mock('demo,no-catalog,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
  }),
  'home-model-menu': mock('demo', async (page) => {
    await pause(page, 500);
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
  }),
  'chat-attach-failed': mock('attach-failed,open:m1', (page) => pause(page, 900)),
  'chat-attach-reload': mock('attach-failed,open:m1', async (page) => {
    await pause(page, 900);
    await page.getByRole('button', { name: 'Reload' }).click();
    await pause(page, 900);
  }),
  'chat-queued': mock('demo,queued,open:m1', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-queued-actions]').first().scrollIntoViewIfNeeded();
    await page.locator('[data-queued-actions] button').first().hover();
    await pause(page, 500);
  }),
  'chat-queued-taken-back': mock('demo,queued,open:m1', async (page) => {
    await pause(page, 1600);
    await page.getByRole('button', { name: 'Take back' }).click();
    await pause(page, 900);
  }),
  'chat-resume-send': mock('open:m3', async (page) => {
    await typeInComposer(page, 'Add the plan limits next.');
    await pause(page, 1800);
  }),

  // W3-05: the context ring (normal, at 90%, its popover), the Usage tab's breakdown,
  // "capped at", plan limits as of a time and greyed after a reset, none reported, the turn
  // footer's tokens, and typed /context and /usage answers as tables.
  'usage-ring': mock('demo,open:m1', (page) => pause(page, 700)),
  'usage-ring-high': mock('demo,usage-high,open:m1', (page) => pause(page, 700)),
  'usage-ring-popover': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-context-ring]').click();
    await pause(page, 700);
  }),
  'usage-ring-popover-high': mock('demo,usage-high,usage-capped,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-context-ring]').click();
    await pause(page, 700);
  }),
  'ext-chip': mock('demo,ext,open:m1', (page) => pause(page, 900)),
  'ext-popover': mock('demo,ext,ext-status,open:m1', async (page) => {
    await pause(page, 900);
    await openSessionDetails(page);
    await pause(page, 800);
  }),
  'home-ready': mock('demo', (page) => pause(page, 300)),
  'home-typed': mock('demo', async (page) => {
    await page.getByRole('textbox', { name: 'Task description' }).click();
    await page.keyboard.type('Add a Usage pane with context, tokens and plan limits');
    await pause(page, 300);
  }),
  'home-start': mock('demo', (page) => startFromHome(page, 'Add a Usage pane', 1600)),
  'policy-mode-menu': mock('policy,open:m1', async (page) => {
    await pause(page, 400);
    await page.getByRole('button', { name: /^Permission mode:/ }).click();
    await pause(page);
  }),
  'policy-home-mode-menu': mock('policy,demo', async (page) => {
    await pause(page, 500);
    await page.getByRole('button', { name: /^Permission mode:/ }).click();
    await pause(page);
  }),

  // Worktree chats (W2-11, docs/design/worktrees.md): the home composer's Worktree chip with
  // its base branch, the create dialog naming the hook it will run (and refusing before the
  // project's trust), a worktree chat in the sidebar and the header, and the removal dialog
  // refusing with the changed files listed.
  'worktree-home': mock('worktree,demo', async (page) => {
    await pause(page, 400);
    await page.locator('[data-worktree-chip]').click();
    await pause(page, 500);
    await page.locator('[data-worktree-base]').click();
    await pause(page);
  }),
  'worktree-create': mock('worktree,demo', async (page) => {
    await pause(page, 400);
    await page.locator('[data-worktree-chip]').click();
    await pause(page, 500);
    await startFromHome(page, 'Pin the bridge port in its own worktree', 900);
  }),
  'worktree-create-untrusted': mock('worktree,worktree-untrusted,demo', async (page) => {
    await pause(page, 400);
    await page.locator('[data-worktree-chip]').click();
    await pause(page, 500);
    await startFromHome(page, 'Pin the bridge port in its own worktree', 900);
  }),

  // After Create: the new worktree's folder asks for its own trust, then the chat starts.
  'worktree-trust': mock('worktree,demo', async (page) => {
    await pause(page, 400);
    await page.locator('[data-worktree-chip]').click();
    await pause(page, 500);
    await startFromHome(page, 'Pin the bridge port in its own worktree', 900);
    await page.getByRole('button', { name: 'Create and start' }).click();
    await pause(page, 1200);
  }),
  'worktree-chat': mock('worktree,open:mw1', (page) => pause(page, 800)),

  // W3-03, W3-03b: Bypass permissions in any chat (behind Monolith's dialog, where policy
  // allows). The dialog of a project chat recommends a worktree chat in one line; a worktree
  // chat's dialog does not.
  'bypass-menu': mock('worktree,open:mw1', (page) => openModeMenu(page)),
  'bypass-dialog': mock('demo,open:m1', async (page) => {
    await openModeMenu(page);
    await page.locator('[data-bypass="setup"]').click();
    await pause(page, 500);
  }),
  'bypass-dialog-worktree': mock('worktree,open:mw1', async (page) => {
    await openModeMenu(page);
    await page.locator('[data-bypass="setup"]').click();
    await pause(page, 500);
  }),
  'bypass-turned-on': mock('worktree,open:mw1', async (page) => {
    await openModeMenu(page);
    await page.locator('[data-bypass="setup"]').click();
    await pause(page, 400);
    await page.locator('[data-bypass-confirm]').click();
    await pause(page, 900);
  }),

  // A project chat outside a worktree: available since 2026-11-24 ("Set up…").
  'bypass-menu-not-worktree': mock('demo,open:m1', (page) => openModeMenu(page)),
  'bypass-menu-policy': mock('worktree,policy,open:mw1', (page) => openModeMenu(page)),
  'bypass-chat': mock('worktree,bypass,open:mw1', (page) => pause(page, 900)),
  'bypass-chat-menu': mock('worktree,bypass,open:mw1', (page) => openModeMenu(page)),
  'worktree-remove-refused': mock('worktree,worktree-dirty,open:mw1', async (page) => {
    await pause(page, 500);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /Remove worktree/ }).click();
    await pause(page, 800);
  }),

  // W2-07a: honest chips, the Fable confirmation, the Session popover, the account chip,
  // the BT-05 banner, the `/` menu and the home chips' labels.
  'chips-pending': mock('demo,slow-options,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Permission mode', '[data-mode="plan"]');
    await pause(page, 500);
  }),
  'chips-rollback': mock('demo,action-error,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', '[data-model="haiku"]');
    await pause(page, 600);
  }),
  'chips-next-start': mock('demo,open:m3', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', '[data-model="sonnet"]');
    await pickChip(page, 'Permission mode', '[data-mode="acceptEdits"]');
    await pause(page, 400);
  }),
  'chips-stored': mock('demo,stored-options,open:m3', (page) => pause(page, 900)),
  'fable-chat': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', '[data-model="fable"]');
    await pause(page, 300);
  }),
  'fable-chat-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page, 400);
  }),
  'fable-home': mock('demo', async (page) => {
    await pause(page, 600);
    await page.getByRole('textbox', { name: 'Task description' }).click();
    await page.keyboard.type('Refactor the session store into sub-stores.');
    await pickChip(page, 'Model', '[data-model="fable"]');
    await pause(page, 300);
  }),
  'session-popover': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await openSessionDetails(page);
    await pause(page, 400);
  }),
  'slash-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 300);
    await page.keyboard.press('ArrowDown');
    await pause(page, 300);
  }),

  // W3-02c: the `/` menu over m1's 96 commands (the ext mock): grouped by source, a
  // description word, an alias, recently sent commands first; the timeline's source chips.
  'slash-grouped': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 300);
  }),
  'slash-search': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/spreadsheet');
    await pause(page, 300);
  }),
  'slash-fuzzy': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/tri');
    await pause(page, 300);
  }),
  'slash-alias': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/reset');
    await pause(page, 300);
  }),
  'slash-recent': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await page.evaluate(() => localStorage.removeItem('monolith.composer.recentCommands'));
    await typeInComposer(page, '/ship:tag v1.4.0');
    await pause(page, 2500);
    await typeInComposer(page, '/compact keep the API notes');
    await pause(page, 2500);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 300);
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await pause(page, 300);
  }),
  'ext-chips': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-subagent] button[aria-expanded]').last().click();
    await pause(page, 500);
  }),
  'home-chips': mock('demo', (page) => pause(page, 900)),
};
