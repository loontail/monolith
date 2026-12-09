// Live scenes: the real core and the structured transport with fake-claude
// (MONOLITH_DEV_CLAUDE_EXE), on a throwaway data
// root. They change that data root; run them in the order listed.
// fake-claude reacts to words in a prompt: think, read, tool, skill, agent, ask, plan, perm,
// autodeny, ruledeny, classifier, slow, crash, big (crates/fake-claude/README.md).

import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  chatBox,
  chatMenuItem,
  clickAfterWord,
  findInChat,
  homeBox,
  hoverWord,
  openLink,
  openChatMenu,
  openEditorFile,
  openGitPanel,
  openGitTab,
  openLatestChat,
  openLiveChat,
  openModeMenu,
  openPanel,
  openSettings,
  openStep,
  openWork,
  pause,
  pickChip,
  redactUser,
  renameChat,
  same,
  startFromHome,
  step,
  typeInComposer,
  waitForServer,
} from './lib.mjs';

/**
 * A repository with hooks asks before Monolith's git runs them: Allow is the user's click here, after
 * a picture of the question (`name`). Nothing happens when nothing asks.
 */
const allowPrograms = async (page, shot, name) => {
  const ask = page.locator('[role="alertdialog"]');
  await ask.waitFor({ timeout: 3000 }).catch(() => {});
  if (!(await ask.isVisible().catch(() => false))) return;
  await redactUser(page);
  await shot(name);
  await pause(page, 600);
  await ask.getByRole('button', { name: 'Allow' }).click();
};

/** One model of each format the 3D page reads (scripts/lib/model-fixtures.mjs). */
const LIVE_MODELS = [
  'models/ring.glb',
  'models/parts.gltf',
  'models/scene.obj',
  'models/bracket.stl',
  'models/ring.ply',
  'models/crate.fbx',
  'models/plate.3mf',
];

/**
 * The Git tab on screen and the right column beside it, as one place to look in: the Changes window
 * and Commit details are the column's.
 */
const gitAndColumn = (page, tab = page.locator('[data-git-tab]:visible')) => tab.or(page.locator('aside[data-panel]'));
/** The Git tab of the data root's only project (Ctrl+Shift+G; again it goes back), with its first rows. */
async function gitTabOfOne(page) {
  const tab = page.locator('[data-center-view="git"]:not([inert]) [data-git-tab]');
  if ((await tab.count()) === 0) await page.keyboard.press('Control+Shift+KeyG');
  await tab.locator('[data-git-rows] [data-git-row]').nth(2).waitFor({ timeout: 30_000 });
  await pause(page, 600);
  return gitAndColumn(page, tab);
}

export const scenes = {
  // 2.1.330 has no todo tool on Opus 5.5, so the prompts below ask for rows it can show.
  // Linking an account: the CLI's own sign-in, then the account.
  'live-add-account': async (page) => {
    await openLink(page);
    await pause(page, 1500);
  },
  'live-signin': async (page) => {
    await openLink(page);
    await pause(page, 1200);
    await page.locator('[data-link-sign-in]').click();
    await pause(page, 400);
  },
  'live-signin-done': async (page) => {
    await openLink(page);
    await pause(page, 1200);
    await page.locator('[data-link-sign-in]').click();
    await page.locator('[data-link-account]').waitFor({ state: 'detached', timeout: 20_000 });
    await pause(page, 600);
  },
  'live-signin-console': async (page) => {
    await openLink(page);
    await pause(page, 1200);
    await page.locator('[data-link-sign-in]').click();
    await pause(page, 400);
    await page.getByRole('button', { name: 'Use a console' }).click();
    await pause(page, 3000);
  },
  'live-project': async (page) => {
    // The native folder picker cannot be driven over CDP: add the scratch folder directly.
    const folder = process.env.UI_SNAPSHOT_PROJECT;
    if (!folder) throw new Error('set UI_SNAPSHOT_PROJECT to a scratch folder');
    await page.evaluate((path) => window.__TAURI_INTERNALS__.invoke('project_add', { path }), folder);
    await page.reload({ waitUntil: 'load' });
    await pause(page, 800);
  },
  'live-trust': async (page) => {
    // The first start in a folder asks for trust: the dialog lists what the folder runs.
    await startFromHome(page, 'Please think, read the files, use the review skill and run a tool', 2500);
  },
  'live-start': async (page) => {
    await startFromHome(page, 'Please think, read the files, use the review skill and run a tool', 2500);
    await page.getByRole('button', { name: 'Trust', exact: true }).click();
    await pause(page, 5000);
  },
  'live-chat': async (page) => {
    await openLatestChat(page);
  },
  'live-agent': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'Use an agent to explore, then ask me a question');
    await pause(page, 5000);
  },
  'live-answer': async (page) => {
    await openLatestChat(page);
    await page.locator('[data-decision="question"]').getByText('Blue', { exact: true }).click();
    await page.locator('[data-decision="question"] [data-card-allow]').click();
    await pause(page, 4000);
  },
  'live-perm': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'perm: run the tool');
    await pause(page, 3000);
  },

  // Live (after live-start, in a project with src/main.rs): the Files tree opens
  // src/main.rs in the editor (README.md would open the Markdown preview), a line is
  // typed (the dirty dot) and saved by autosave; the capture checks the editor's styles.
  'live-editor': async (page) => {
    await openLatestChat(page);
    if (!(await page.locator('[data-file-tree]').count())) await page.keyboard.press('Control+Alt+KeyB');
    await pause(page, 800);
    if (!(await page.locator('[data-file-row="src/main.rs"]').count()))
      await page.locator('[data-file-row="src"]').click();
    await pause(page, 500);
    await page.locator('[data-file-row="src/main.rs"]').dblclick();
    await page.locator('[data-file-edit] .cm-content').waitFor({ timeout: 10_000 });
    await page.locator('[data-file-edit] .cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('// Edited in Monolith.');
    await pause(page, 200);
  },

  // Live (after live-start, in a scratch Cargo project with src/main.rs and src/lib.rs,
  // and Rust on in Settings, Editor and terminal: rust-analyzer installed there, or found on this
  // PC). The project is trusted, so the first file starts the server without a question;
  // then diagnostics, hover, completion, go to definition and the Problems panel, each a capture.
  'live-lsp-start': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    await pause(page, 600);
  },
  'live-lsp-diagnostics': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    const squiggle = page.locator('[data-file-edit] .cm-lintRange-error').first();
    await squiggle.waitFor({ timeout: 90_000 });
    await squiggle.hover();
    await page.locator('.cm-tooltip-lint').waitFor({ timeout: 10_000 });
    await pause(page, 300);
  },
  'live-lsp-hover': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    await hoverWord(page, 'add_numbers');
    await page.locator('.cm-lsp-hover').waitFor({ timeout: 30_000 });
    await pause(page, 400);
  },
  'live-lsp-completion': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    await clickAfterWord(page, 'println!');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('gree', { delay: 60 });
    await page.locator('.cm-tooltip-autocomplete').waitFor({ timeout: 30_000 });
    await pause(page, 400);
  },
  'live-lsp-definition': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    await clickAfterWord(page, 'greeting(', -3);
    await page.keyboard.press('F12');
    await page
      .locator('[data-file-edit]:visible .cm-line', { hasText: 'pub fn greeting' })
      .waitFor({ timeout: 30_000 });
    await pause(page, 800);
  },
  'live-lsp-problems': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    await page.locator('[data-file-edit] .cm-lintRange-error').first().waitFor({ timeout: 90_000 });
    await page.locator('[data-file-problems]').click();
    await page.locator('[data-problems] [data-problem]').first().waitFor({ timeout: 10_000 });
    await pause(page, 400);
  },
  'live-lsp-rename': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    await clickAfterWord(page, 'let total', -2);
    await page.keyboard.press('F2');
    await page.locator('.cm-lsp-rename-panel input').fill('sum');
    await page.keyboard.press('Enter');
    await page.locator('[data-lsp-preview]').waitFor({ timeout: 30_000 });
    await pause(page, 400);
  },

  // Live (fake-claude, after live-start; MONOLITH_DEV_CAPTURE=1 records stdin): Loaded on a
  // chat whose servers start (since, started in), the panel closed again (nothing more is asked),
  // "Turn off here" then a message (one restart, the server off), the sign-in in place, the home
  // with everything in the context by size, Log.
  'live-ctx-loaded': async (page) => {
    await openLatestChat(page);
    await openPanel(page, 'context', 'Loaded');
    await pause(page, 6500);
  },
  'live-ctx-close': async (page) => {
    await openLatestChat(page);
    await openPanel(page, 'context', 'Loaded');
    await pause(page, 3000);
    // Everything the chat's stdin gets after this moment came after the panel closed.
    console.log(`ui-snapshot: Context panel closed at ${Date.now()}`);
    await openPanel(page, 'changes');
    await pause(page, 16000);
  },
  'live-ctx-turn-off': async (page) => {
    await openLatestChat(page);
    await openPanel(page, 'context', 'Loaded');
    await pause(page, 2500);
    await page.locator('[data-item^="server:"]').first().click();
    await page.locator('[data-server-action="turnOffHere"]').click();
    await pause(page, 1500);
  },
  'live-ctx-turn-off-applied': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'after turning a server off');
    await pause(page, 4000);
    await openPanel(page, 'context', 'Log');
    await pause(page, 600);
  },
  'live-ctx-signin': async (page) => {
    await openLatestChat(page);
    await openPanel(page, 'context', 'Loaded');
    await pause(page, 2500);
    await page.locator('[data-item^="server:"]', { hasText: 'Sign in again' }).first().click();
    await page.locator('[data-server-action="signIn"]').click();
    await pause(page, 4000);
  },
  'live-perm-card': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'perm: run the tool');
    await pause(page, 3000);
  },
  'live-perm-always': async (page) => {
    // "Always allow…", saved where the CLI suggested (this project, for you).
    await openLatestChat(page);
    await page.locator('[data-decision="permission"] [data-always]').click();
    await pause(page);
    await page.getByRole('menuitem', { name: 'In this project, for me' }).click();
    await pause(page, 2500);
  },
  'live-elicit': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'elicit a color');
    await pause(page, 3000);
  },
  'live-elicit-answer': async (page) => {
    await openLatestChat(page);
    const card = page.locator('[data-decision="elicitation"]');
    await card.getByRole('textbox').first().fill('teal');
    await card.locator('[data-card-allow]').click();
    await pause(page, 3000);
  },
  'live-elicit-link': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'elicit link');
    await pause(page, 3000);
  },
  'live-elicit-decline': async (page) => {
    await openLatestChat(page);
    await page.locator('[data-decision="elicitation"] [data-card-deny]').click();
    await pause(page, 2500);
  },

  // Live (fake-claude, plain): a skill, an Explore agent and an MCP call; the Context
  // panel's list by size then names the agent's source; the `/` menu grouped, then with the
  // command just sent first.
  'live-chips': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'skill agent screenshot');
    await pause(page, 6000);
  },
  'live-chips-usage': async (page) => {
    await openLatestChat(page);
    await openPanel(page, 'context');
    await pause(page, 3000);
  },
  'live-slash': async (page) => {
    await openLatestChat(page);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 400);
  },
  'live-slash-recent': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, '/review the bridge changes');
    await pause(page, 4000);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 400);
  },
  // Five turns with the Context panel closed: the chat's stdin gets no read.
  'live-ctx-five-turns': async (page) => {
    await openLatestChat(page);
    await openPanel(page, 'changes');
    for (let i = 1; i <= 5; i++) {
      await typeInComposer(page, `Turn ${i}: a short answer please`);
      await pause(page, 2500);
    }
    await pause(page, 500);
  },
  'live-ctx-usage': async (page) => {
    await openLatestChat(page);
    await openPanel(page, 'context');
    await pause(page, 2500);
  },
  'live-ctx-log': async (page) => {
    await openLatestChat(page);
    await openPanel(page, 'context', 'Log');
    await pause(page, 1500);
  },

  // Live: a worktree chat on live-project's scratch
  // repository (a git repository with a commit), then its removal. Trust is asked twice:
  // for the project folder (git runs its hooks) and for the new worktree's own folder.
  // New worktree from New chat's branch plate, picked; the chat starts in it. A worktree that runs
  // what its trusted project runs asks nothing more.
  'live-worktree': async (page) => {
    await page.locator('[data-chip="start"]').click();
    await pause(page, 600);
    await page.getByRole('option', { name: 'New worktree' }).click();
    await pause(page, 1500);
    const review = page.getByRole('button', { name: /^Review folder/ });
    if (await review.isVisible()) {
      await review.click();
      await pause(page, 1200);
      await page.getByRole('button', { name: 'Trust', exact: true }).click();
      await pause(page, 1500);
    }
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await pause(page, 4000);
    await startFromHome(page, 'Hello from a worktree', 1500);
    const trust = page.getByRole('button', { name: 'Trust', exact: true });
    if (await trust.isVisible()) await trust.click();
    await pause(page, 5000);
  },

  // Live, after live-start: a rename while the CLI runs
  // (rename_session; the sidebar row follows), a queued message taken back
  // (cancel_async_message; the bubble goes after the receipt, its text returns). Export opens
  // the system save dialog, which CDP cannot drive: the scenario stops with the dialog open.
  'live-rename': async (page) => {
    await openLiveChat(page, false);
    await typeInComposer(page, 'lengthy story please');
    await pause(page, 800);
    await renameChat(page);
    await pause(page, 300);
    await page.keyboard.press('Control+KeyA');
    await page.keyboard.type('Renamed while running');
    await page.keyboard.press('Enter');
    await pause(page, 1500);
  },
  // Edit takes a queued message back into the composer, before what it holds.
  'live-queue-edit': async (page) => {
    await openLiveChat(page, false);
    await typeInComposer(page, 'lengthy story again');
    await pause(page, 800);
    await typeInComposer(page, 'and then take this back');
    await pause(page, 800);
    await page.locator('[data-queue-edit]').first().click();
    await pause(page, 1500);
  },

  // Live (fake-claude), after live-start: Fork in the chat menu runs on the click; the
  // new chat opens with the parent's history above the divider and takes a first message;
  // live-fork-top shows its start.
  'live-fork': async (page) => {
    await openLiveChat(page, false);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Fork/ }).click();
    await pause(page, 6000);
    await typeInComposer(page, 'hello from the fork');
    await pause(page, 3000);
  },
  'live-fork-top': async (page) => {
    await pause(page, 800);
    // The fork is the chat that answered last.
    await openLatestChat(page);
    await page.locator('[role="log"][aria-label="Conversation"]').evaluate((el) => el.scrollTo({ top: 0 }));
    await pause(page, 800);
  },
  'live-export': async (page) => {
    await openLiveChat(page, false);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Export/ }).click();
    await pause(page, 1500);
  },

  // New chat's Bypass, after live-project: picked and turned on in the draft, the chat its Send
  // starts comes up in Bypass (in a folder already trusted; otherwise the trust gate continues it).
  'live-new-bypass': async (page) => {
    await page.getByRole('button', { name: 'New chat', exact: true }).click();
    await homeBox(page).filter({ visible: true }).waitFor();
    await page.locator('[data-new-chat] [data-chip="mode"]:visible').click();
    await page.getByRole('menuitemradio', { name: /^Bypass/ }).click();
    await pause(page, 900);
    await page.locator('[data-bypass-confirm]').click();
    await pause(page, 400);
    await startFromHome(page, 'hello in bypass', 2500);
    const trust = page.getByRole('button', { name: 'Trust', exact: true });
    if (await trust.isVisible()) {
      await trust.click();
      await pause(page, 2500);
    }
    await page.locator('[data-new-chat]:visible').waitFor({ state: 'detached' });
    await pause(page, 2000);
    const plate = page.locator('[data-chip="mode"]:visible');
    same('the plate', await plate.getAttribute('data-mode-chip'), 'bypass');
  },
  // Bypass picked in a chat at work, after live-project: it shows at once with its dot, and once the
  // answer is done the chat restarts by itself with the flag, in Bypass. Writes
  // live-bypass-at-work-1-asked.png and -2-restarted.png.
  'live-bypass-at-work': async (page, { shot }) => {
    await page.getByRole('button', { name: 'New chat', exact: true }).click();
    await homeBox(page).filter({ visible: true }).waitFor();
    await startFromHome(page, 'hello there', 2500);
    const trust = page.getByRole('button', { name: 'Trust', exact: true });
    if (await trust.isVisible()) {
      await trust.click();
      await pause(page, 2500);
    }
    // Chats stay mounted beside the one on screen: its own box and plate.
    await chatBox(page).filter({ visible: true }).click();
    await page.keyboard.type('a lengthy answer please');
    await page.keyboard.press('Enter');
    await pause(page, 800);
    await page.locator('[data-chip="mode"]:visible').click();
    await pause(page, 300);
    await page.getByRole('menuitemradio', { name: /^Bypass/ }).click();
    await pause(page, 900);
    await page.locator('[data-bypass-confirm]').click();
    await pause(page, 600);
    const plate = page.locator('[data-chip="mode"]:visible');
    same('the plate at work', await plate.getAttribute('data-mode-chip'), 'bypass');
    same('applies after the answer', await plate.locator('.later').count(), 1);
    await shot('live-bypass-at-work-1-asked');
    await page.waitForFunction(
      () => document.querySelector('[data-chip="mode"][data-mode-chip="bypass"] .later') === null,
      undefined,
      { timeout: 40_000 },
    );
    await pause(page, 1500);
    same('the plate after', await plate.getAttribute('data-mode-chip'), 'bypass');
    await shot('live-bypass-at-work-2-restarted');
  },
  // Live (hard constraint 7: Bypass in any folder), after live-start: the plain project
  // chat's Bypass row asks Monolith's question at the plate, whose Turn on turns it on (a quiet
  // chat restarts on the click with --allow-dangerously-skip-permissions, in Bypass), and "Turn off
  // Bypass for this chat" drops the flag at the next launch.
  'live-bypass-plain': async (page) => {
    await openLiveChat(page, false);
    await openModeMenu(page);
  },
  'live-bypass-dialog': async (page) => {
    await openLiveChat(page, false);
    await openModeMenu(page);
    await page.getByRole('menuitemradio', { name: /^Bypass/ }).click();
    await pause(page, 600);
  },
  'live-bypass-on': async (page) => {
    await scenes['live-bypass-dialog'](page);
    // Turn on takes a click once the question was on screen for its settle time.
    await pause(page, 400);
    await page.locator('[data-bypass-confirm]').click();
    await pause(page, 1500);
  },
  'live-bypass-send': async (page) => {
    await openLiveChat(page, false);
    await typeInComposer(page, 'perm: run the tool in bypass');
    await pause(page, 5000);
  },
  'live-bypass-off': async (page) => {
    await openLiveChat(page, false);
    await openModeMenu(page);
    await page.getByRole('menuitemradio', { name: 'Turn off Bypass for this chat' }).click();
    await pause(page, 1500);
    await typeInComposer(page, 'perm: run the tool again');
    await pause(page, 5000);
  },

  // Live (fake-claude): the credits question asks once per chat; a mode change
  // during a launch; two sends of the same words each confirmed by their own prompt; the
  // chips after an app restart (run live-chips-stored after restarting the app).
  'live-fable': async (page) => {
    await openLatestChat(page);
    const asked = () => page.getByRole('alertdialog', { name: /^Use .*\?$/ }).count();
    await pickChip(page, 'Model', /^Fable/);
    const first = await asked();
    await page.getByRole('button', { name: 'Use it' }).click();
    await pause(page, 1200);
    await pickChip(page, 'Model', /^Opus/);
    await pause(page, 1200);
    await pickChip(page, 'Model', /^Fable/);
    await pause(page, 1200);
    const second = await asked();
    console.log(`ui-snapshot: Fable asked ${first} then ${second} time(s)`);
  },
  'live-mode-launch': async (page) => {
    await openLatestChat(page);
    // Archive ends the idle process, and Undo brings the chat back without one.
    await chatMenuItem(page, /^Archive/);
    await pause(page, 1500);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await pause(page, 2500);
    // The send resumes the chat; the mode is picked while that launch runs.
    await typeInComposer(page, 'hello again');
    await pickChip(page, 'Permission mode', /^Plan/);
    await pause(page, 5000);
    const chip = await page.getByRole('button', { name: /^Permission mode:/ }).getAttribute('aria-label');
    console.log(`ui-snapshot: after the launch the chip reads "${chip}"`);
  },
  'live-bubbles': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'slow story');
    await pause(page, 600);
    await typeInComposer(page, 'yes');
    await typeInComposer(page, 'yes');
    await pause(page, 9000);
    const yes = page.locator('[data-user-message]').filter({ hasText: /^\s*yes\s*$/ });
    const pending = page.locator('[data-user-message] .opacity-70');
    console.log(`ui-snapshot: "yes" bubbles ${await yes.count()}, pending ${await pending.count()}`);
  },
  'live-chips-stored': async (page) => {
    await openLatestChat(page);
    const chips = await page
      .locator('[aria-label^="Model:"], [aria-label^="Permission mode:"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    console.log(`ui-snapshot: chips ${JSON.stringify(chips)}`);
  },

  // Live: the CLI's catalog, effort and Ultracode, Auto, the scope picker, the live
  // thinking row, and the Working row after an approval.
  'live-model-menu': async (page) => {
    await openLatestChat(page);
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
  },
  // The effort is under the models, in the model plate's menu.
  'live-effort-high': async (page) => {
    await openLatestChat(page);
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
    await page.getByRole('menuitemradio', { name: 'High', exact: true }).click();
    await pause(page, 900);
  },
  'live-mode-menu': async (page) => {
    await openLatestChat(page);
    await page.getByRole('button', { name: /^Permission mode:/ }).click();
    await pause(page);
  },
  'live-thinking': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'ponder over it');
    await pause(page, 1500);
  },
  'live-perm-scope': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'perm: run the tool');
    await pause(page, 2500);
    await page.locator('[data-decision="permission"] [data-always]').click();
    await pause(page);
  },
  'live-perm-always-user': async (page) => {
    await openLatestChat(page);
    await page.locator('[data-decision="permission"] [data-always]').click();
    await pause(page);
    await page.getByRole('menuitem', { name: 'In all my projects' }).click();
    await pause(page, 2500);
  },
  'live-perm-working': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'perm ponder: run the tool, then think');
    await pause(page, 2500);
    await page.getByRole('button', { name: 'Allow once' }).click();
    await pause(page, 900);
  },
  'live-perm-allow': async (page) => {
    await openLatestChat(page);
    await page.getByRole('button', { name: 'Allow once' }).click();
    await pause(page, 3000);
  },
  'live-plan': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'Make a plan first');
    await pause(page, 3000);
  },
  'live-plan-approve': async (page) => {
    await openLatestChat(page);
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await pause(page, 3000);
  },
  'live-interrupt': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'slow please take your time');
    await page.locator('[data-stop]').click();
    await pause(page, 2500);
  },
  'live-crash': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'crash now');
    await pause(page, 3000);
  },
  'live-retry': async (page) => {
    await openLatestChat(page);
    await page.getByRole('button', { name: 'Try again' }).click();
    await pause(page, 5000);
  },

  // Live: a denial without a card (auto mode and a rule), the classifier notice, then
  // a reload that replays them from the log.
  'live-denied': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'autodeny ruledeny classifier: clean the build and read the env file');
    await pause(page, 3500);
  },
  'live-reload': async (page) => {
    await page.reload({ waitUntil: 'load' });
    await pause(page, 900);
    await openLatestChat(page);
  },
  'live-resume': async (page) => {
    await openLatestChat(page);
    await typeInComposer(page, 'Hello again after the stop');
    await pause(page, 5000);
  },
  'live-accounts': async (page) => openSettings(page, 'AI accounts'),
  'live-about': async (page) => openSettings(page, 'About'),

  // Live: a background agent beside a long reply. Ctrl+. stops
  // the reply only (perTaskStopAffordance) and the agent runs on (fake-claude then ends it after
  // its idle time, with a labelled notification turn); Started agents, while it still works,
  // opens it in the Agents panel. Writes live-bg-1-stop.png on the way.
  'live-bg': async (page, { shot }) => {
    await openLatestChat(page);
    await typeInComposer(page, 'background lengthy: map the crates while you explain');
    await pause(page, 2500);
    await page.keyboard.press('Control+Period');
    await pause(page, 200);
    await shot('live-bg-1-stop');
    // The line stands while the agent works; fake-claude may have ended it already.
    const agents = page.locator('[data-agents-line]').last();
    if (await agents.isVisible().catch(() => false)) await agents.click();
    await pause(page, 1500);
  },

  // Live (fake-claude with FAKE_CLAUDE_AGENT_STEP_MS=1500): two background agents, the first
  // with two of its own, a dev server and a cron. The Agents panel lists them as a tree and their
  // steps come in; Stop of the parent ends it and the two it started; the dev server runs on and
  // its output is read while its view shows. Writes live-agents-1-list.png, -2-one.png and
  // -3-stopped.png on the way.
  'live-agents': async (page, { shot }) => {
    await openLatestChat(page);
    await typeInComposer(page, 'agents bgshell cron: map the session runtime and start the dev server');
    await openPanel(page, 'agents');
    const working = page.locator('[data-agents-group="working"]');
    await working.locator('[data-agent-row]').nth(3).waitFor({ timeout: 20_000 });
    await pause(page, 1200);
    await shot('live-agents-1-list');
    const parent = await working.locator('[data-agent-row]').first().getAttribute('data-agent-row');
    await working.locator('[data-agent-row]').first().click();
    await page.locator('[data-agent-feed] [data-step]').first().waitFor({ timeout: 10_000 });
    await shot('live-agents-2-one');
    await page.locator('[data-agent-stop] button').click();
    await page.locator('[data-agent-view] [data-turn-line="stopped"]').waitFor({ timeout: 12_000 });
    await page.locator('[data-agents-back]').click();
    await pause(page, 600);
    await shot('live-agents-3-stopped');
    const finished = page.locator('[data-agents-group="finished"] [data-mark="stopped"]');
    if ((await finished.count()) < 3) throw new Error('the parent and the two it started did not all stop');
    if ((await page.locator(`[data-agents-group="finished"] [data-agent-row="${parent}"]`).count()) !== 1)
      throw new Error('the parent is not among the finished');
    await page.locator('[data-agents-group="commands"] [data-agent-row]').first().click();
    await page.locator('[data-agent-output]').waitFor();
    await pause(page, 4500);
  },

  // The setting Checklist on (Settings › General, on by default), then a new
  // chat whose prompt runs a workflow, makes a checklist and schedules a cron. The Workflow
  // card waits for the click; Allow once starts the run; the Agents panel lists the run and the
  // cron; the cron's view asks Claude to cancel it in a message of the user's own. Writes
  // live-workflows-1-card.png, -2-panel.png and -3-workflow.png on the way.
  'live-checklist-on': async (page) => {
    await openSettings(page, 'General');
    const toggle = page.locator('[data-setting-row="checklist"] [role="switch"]').first();
    await toggle.scrollIntoViewIfNeeded();
    if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
    await pause(page, 600);
  },
  'live-workflows': async (page, { shot }) => {
    // A reload brings back the chat's tab: Ctrl+N opens New chat.
    await page.locator('[data-tab-id]').first().waitFor({ timeout: 20_000 });
    await page.keyboard.press('Control+KeyN');
    await pause(page, 600);
    await startFromHome(
      page,
      'workflow todo cron: audit the routes, keep a checklist, check the deploy',
      3500,
    );
    await page.locator('[data-workflow-card]').waitFor({ timeout: 15_000 });
    await pause(page, 400);
    await shot('live-workflows-1-card');
    await page
      .getByRole('button', { name: /^Once|^Allow once/ })
      .first()
      .click();
    await pause(page, 2500);
    await openPanel(page, 'agents');
    await shot('live-workflows-2-panel');
    // The run may have ended by now: Working or Finished.
    await page.locator('[data-agent-row^="w"]').first().click();
    await page.locator('[data-agent-view]').waitFor();
    await pause(page, 800);
    await shot('live-workflows-3-workflow');
    await page.locator('[data-agents-back]').click();
    await page.locator('[data-agent-row^="cron:"]').click();
    await page.locator('[data-agent-cancel]').click();
    await pause(page, 800);
  },

  // Live (after live-project with UI_SNAPSHOT_PROJECT a scratch folder holding git
  // repositories): the project's first chat with the Changes panel.
  'live-git-panel': async (page) => {
    await openGitPanel(page);
    await redactUser(page);
  },

  // The Git tab of the project's repository with a commit picked: refs, graph, details.
  'live-git-tab': async (page) => {
    await openGitTab(page);
    await page.locator('[data-git-tab]:visible [data-git-rows] [data-git-row]').nth(2).click();
    await page.locator('[data-git-details] [data-file-row]').first().waitFor({ timeout: 20_000 });
    await pause(page, 800);
    await redactUser(page);
  },

  // A changed file from its row in the panel: it opens beside the chat, and the panel stays with the
  // row selected.
  'live-git-change': async (page) => {
    await openGitPanel(page);
    const first = page.locator('[data-git-pane="panel"] [data-file-row]').first();
    await first.locator('button').first().click();
    await page
      .locator('[data-center-view="file"]:not([inert]), [data-center-view="preview"]:not([inert])')
      .first()
      .waitFor({ timeout: 20_000 });
    await page.locator('[data-panel="changes"]').waitFor();
    if ((await first.getAttribute('aria-selected')) !== 'true') throw new Error('the row is not selected');
    await pause(page, 800);
    await redactUser(page);
  },

  // The writes on clicks in the Git tab of a local repository (a change in UI_SNAPSHOT_STAGE,
  // default src/render.rs): stage it, commit it, amend the commit, Undo and Redo the amend, stash a
  // new change and pop it, make a branch, go back to main. A repository with hooks asks first;
  // Allow is the user's click here. Each step writes a picture.
  'live-git': async (page, { shot }) => {
    const stage = process.env.UI_SNAPSHOT_STAGE ?? 'src/render.rs';
    const file = stage.split('/').pop();
    await openGitTab(page);
    const tab = gitAndColumn(page);
    const row = (subject) => tab.locator('[data-git-row]').filter({ hasText: subject });
    const changed = tab.locator('[data-git-pane="tab"] [data-file-row]', { hasText: file });
    const allow = (name) => allowPrograms(page, shot, name);
    await changed.first().getByRole('button', { name: 'Stage', exact: true }).click();
    await tab.locator('[data-git-files="Staged"] [data-file-row]', { hasText: file }).waitFor({ timeout: 20_000 });
    await tab.locator('textarea[data-git-message]').fill('feat(render): clear the frame');
    await tab.locator('[data-git-commit]').click();
    await allow('live-git-0-programs');
    await row('clear the frame').waitFor({ timeout: 20_000 });
    await pause(page, 800);
    await redactUser(page);
    await shot('live-git-1-committed');
    // Amend: the box takes the last message, the button says so.
    await tab.locator('[data-split-more]').click();
    await page.getByRole('menuitemcheckbox', { name: /^Amend last commit/ }).click();
    await page.keyboard.press('Escape');
    await tab.locator('textarea[data-git-message]').fill('feat(render): clear the frame once');
    await tab.locator('[data-git-commit]').click();
    await allow('live-git-1-programs');
    await row('clear the frame once').waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await shot('live-git-2-amended');
    // Undo takes the amend back, Redo does it again.
    await tab.locator('[data-git-tool="undo"]').click();
    await row('clear the frame once').waitFor({ state: 'detached', timeout: 20_000 });
    await row('clear the frame').waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await shot('live-git-3-undone');
    await tab.locator('[data-git-tool="redo"]').click();
    await row('clear the frame once').waitFor({ timeout: 20_000 });
    await pause(page, 600);
    // Stash a new change, then pop it.
    appendFileSync(join(process.env.UI_SNAPSHOT_PROJECT, ...stage.split('/')), '// one more line\n');
    await changed.first().waitFor({ timeout: 20_000 });
    await tab.locator('[data-git-tool="stash"]').click();
    await allow('live-git-4-programs');
    await changed.first().waitFor({ state: 'detached', timeout: 20_000 });
    await tab.locator('[data-ref-row^="stash"]').first().waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await shot('live-git-4-stashed');
    await tab.locator('[data-git-tool="pop"]').click();
    await allow('live-git-5-programs');
    await changed.first().waitFor({ timeout: 20_000 });
    await tab.locator('[data-ref-row^="stash"]').first().waitFor({ state: 'detached', timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await shot('live-git-5-popped');
    await tab.locator('[data-git-tool="branch"]').click();
    await page.locator('[data-git-new-branch] input').fill('feature/live-check');
    await page.keyboard.press('Enter');
    await allow('live-git-6-programs');
    await tab.locator('[data-ref-current]', { hasText: 'feature/live-check' }).waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await shot('live-git-6-branch');
    await tab.locator('[data-ref-row="local main"]').dblclick();
    await allow('live-git-7-programs');
    await tab.locator('[data-ref-current]', { hasText: 'main' }).waitFor({ timeout: 20_000 });
    await pause(page, 1200);
    await redactUser(page);
  },

  // Live (after live-project, the data root's one project: Ctrl+Shift+G opens its Git tab, no chat
  // needed). A file's diff in the Git tab (UI_SNAPSHOT_STAGE, default src/render.rs, changed in two
  // places), its first added line picked by its number and staged by real git, then the file's Blame and
  // history. What git staged is checked outside (`git diff --cached`).
  'live-git-lines': async (page, { shot }) => {
    const file = (process.env.UI_SNAPSHOT_STAGE ?? 'src/render.rs').split('/').pop();
    const tab = await gitTabOfOne(page);
    const row = (group) => tab.locator(`[data-git-files="${group}"] [data-file-row]`, { hasText: file });
    await row('Changes').first().click();
    const diff = tab.locator('[data-git-diff]');
    await diff.locator('[data-diff="add"]').first().waitFor({ timeout: 20_000 });
    await diff.locator('[data-diff="add"] [data-diff-number="new"]').first().click();
    await pause(page, 400);
    await redactUser(page);
    await shot('live-git-lines-0-picked');
    await tab.locator('[data-git-lines="stage"]').click();
    await row('Staged').waitFor({ timeout: 20_000 });
    // The file keeps its other change: it is in both groups.
    await row('Changes').waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await shot('live-git-lines-1-staged');
    // History opens the file's own tab in History; the Git tab stays as it was.
    await tab.locator('[data-git-centre="history"]').click();
    const body = page.locator('[data-center-view="file"]:not([inert]) [data-file-tab]');
    await body.locator('[data-file-history] [data-git-history-row]').first().waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await shot('live-git-lines-2-history');
    // Back in the Git tab, Blame opens the file's tab too: its editor with who wrote each run.
    await page.keyboard.press('Control+Shift+KeyG');
    await tab.locator('[data-git-centre="blame"]').click();
    await body.locator('[data-git-blame-who]').first().waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
  },

  // The same in the file's own tab: Open file from the row's menu in the Git tab, its row in the
  // Changes panel for its Diff, the first added line picked, the bar's Stage; then the Blame pill.
  'live-git-file-lines': async (page, { shot }) => {
    const file = (process.env.UI_SNAPSHOT_STAGE ?? 'src/render.rs').split('/').pop();
    const tab = await gitTabOfOne(page);
    const row = tab.locator('[data-git-files="Changes"] [data-file-row]', { hasText: file });
    await row.first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open file', exact: true }).click();
    const body = page.locator('[data-center-view="file"]:not([inert]) [data-file-tab]');
    await openPanel(page, 'changes');
    await page
      .locator('[data-git-pane="panel"] [data-git-files="Changes"] [data-file-row]', { hasText: file })
      .first()
      .locator('button')
      .first()
      .click();
    const diff = body.locator('[data-git-diff]');
    await diff.locator('[data-diff="add"]').first().waitFor({ timeout: 20_000 });
    await diff.locator('[data-diff="add"] [data-diff-number="new"]').first().click();
    await pause(page, 400);
    await redactUser(page);
    await shot('live-git-file-lines-0-picked');
    await body.locator('[data-git-lines="stage"]').click();
    await body.locator('[data-git-linebar-float]').waitFor({ state: 'detached', timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await shot('live-git-file-lines-1-staged');
    await body.getByRole('tab', { name: 'Blame' }).click();
    await body.locator('[data-git-blame-who]').first().waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
  },

  // The merge tool on real git (after live-project; UI_SNAPSHOT_CONFLICT a branch that changes two
  // places of src/render.rs and one of src/crlf.rs that main changed too): merge it into main; in
  // render.rs tick B's hunk of the first conflict, and A's then B's of the second (F7 goes there), Save;
  // crlf.rs opens next: B's hunk of its conflict, Ctrl+S; commit the merge with the button that says
  // so. The files' text is checked outside.
  'live-git-conflict-view': async (page, { shot }) => {
    const branch = process.env.UI_SNAPSHOT_CONFLICT ?? 'feature/conflict';
    const tab = await gitTabOfOne(page);
    await tab.locator(`[data-ref-row="local ${branch}"]`).click({ button: 'right' });
    await page.getByRole('menuitem', { name: `Merge ${branch} into main`, exact: true }).click();
    const conflict = (name) => tab.locator('[data-git-files="Conflicts"] [data-file-row]', { hasText: name });
    const tick = (side, n) => tab.locator(`[data-merge-pane="${side}"] [data-merge-hunk="${n}"] button`).first().click();
    await conflict('render.rs').first().waitFor({ timeout: 20_000 });
    await conflict('render.rs').first().locator('button').first().click();
    await tab.locator('[data-merge-head]').first().waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await shot('live-git-conflict-view-0-tool');
    await tick('b', 0);
    await page.keyboard.press('F7');
    await tick('a', 1);
    await tick('b', 1);
    await pause(page, 300);
    await tab.locator('[data-merge-save]').click();
    await tab.locator('[data-git-conflict$="crlf.rs"] [data-merge-head]').first().waitFor({ timeout: 20_000 });
    await tick('b', 0);
    await page.keyboard.press('Control+s');
    await conflict('crlf.rs').first().waitFor({ state: 'detached', timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await shot('live-git-conflict-view-1-resolved');
    // The box holds git's own message of the merge; the button says what it finishes.
    await tab.locator('[data-git-commit]', { hasText: 'Commit and merge' }).click();
    await tab.locator('[data-git-row]').filter({ hasText: `Merge branch '${branch}'` }).waitFor({ timeout: 20_000 });
    await pause(page, 800);
    await redactUser(page);
  },

  // A merge with a conflict, on clicks (UI_SNAPSHOT_CONFLICT: a branch of the project's repository
  // that changes a line main changed too; UI_SNAPSHOT_STAGE the file, default src/render.rs): merge
  // it into main, Abort; merge again, take the incoming side, commit the merge.
  'live-git-conflict': async (page, { shot }) => {
    const branch = process.env.UI_SNAPSHOT_CONFLICT ?? 'feature/conflict';
    const file = (process.env.UI_SNAPSHOT_STAGE ?? 'src/render.rs').split('/').pop();
    await openGitTab(page);
    const tab = gitAndColumn(page);
    const strip = tab.locator('[data-git-banner]');
    const conflict = tab.locator('[data-git-files="Conflicts"] [data-file-row]', { hasText: file });
    const merge = async () => {
      await tab.locator(`[data-ref-row="local ${branch}"]`).click({ button: 'right' });
      await page.getByRole('menuitem', { name: `Merge ${branch} into main`, exact: true }).click();
      await conflict.first().waitFor({ timeout: 20_000 });
      await strip.waitFor({ timeout: 20_000 });
    };
    await merge();
    await pause(page, 800);
    await redactUser(page);
    await shot('live-git-conflict-0-conflict');
    await strip.getByRole('button', { name: 'Abort', exact: true }).click();
    await strip.waitFor({ state: 'detached', timeout: 20_000 });
    await conflict.first().waitFor({ state: 'detached', timeout: 20_000 });
    await pause(page, 600);
    await merge();
    await conflict.first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^Take incoming/u }).click();
    await conflict.first().waitFor({ state: 'detached', timeout: 20_000 });
    await tab.locator('[data-git-files="Staged"] [data-file-row]', { hasText: file }).waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await shot('live-git-conflict-1-resolved');
    // The box holds git's own message of the merge.
    await tab.locator('[data-git-commit]').click();
    await strip.waitFor({ state: 'detached', timeout: 20_000 });
    await tab.locator('[data-git-row]').filter({ hasText: `Merge branch '${branch}'` }).waitFor({ timeout: 20_000 });
    await pause(page, 1200);
    await redactUser(page);
  },

  // Every kind of conflict on real git, on clicks (after live-project; UI_SNAPSHOT_PROJECT a repository
  // with one branch per kind against main: k/both-changed text.txt, k/deleted-by-us ours-gone.txt,
  // k/deleted-by-them theirs-gone.txt, k/added-by-both both.txt, k/rename-delete renamed.txt, k/binary
  // logo.bin). Each is merged into main, its file opened in the merge tool and settled there, and
  // the merge committed; one is aborted first. What git holds after each is checked outside.
  'live-git-conflict-kinds': async (page, { shot }) => {
    const project = process.env.UI_SNAPSHOT_PROJECT;
    if (!project) throw new Error('set UI_SNAPSHOT_PROJECT to the repository of the kinds');
    const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' }).trim();
    const tab = await gitTabOfOne(page);
    const strip = tab.locator('[data-git-banner]');
    const picture = async (name) => {
      await pause(page, 600);
      await redactUser(page);
      await shot(name);
    };
    // A control that waits for what runs says so and does nothing: it is clicked once it is on.
    const press = async (locator) => {
      await locator.and(page.locator(':not([aria-disabled="true"]):not(:disabled)')).waitFor({ timeout: 20_000 });
      await locator.click();
    };
    const merge = async (branch, file) => {
      await tab.locator(`[data-ref-row="local ${branch}"]`).click({ button: 'right' });
      await page.getByRole('menuitem', { name: `Merge ${branch} into main`, exact: true }).click();
      const row = tab.locator('[data-git-files="Conflicts"] [data-file-row]', { hasText: file }).first();
      await row.waitFor({ timeout: 20_000 });
      await strip.waitFor({ timeout: 20_000 });
      return row;
    };
    const settle = async (branch, file, how, check) => {
      const row = await merge(branch, file);
      await row.locator('button').first().click();
      const view = tab.locator('[data-git-conflict]');
      await view.waitFor({ timeout: 20_000 });
      await pause(page, 600);
      await picture(`live-git-conflict-kinds-${branch.slice(2)}-0-view`);
      if (how === 'text current' || how === 'text incoming') {
        await press(view.locator('[data-merge-take-all]'));
        await page.getByRole('menuitem', { name: how === 'text current' ? /All from A/u : /All from B/u }).click();
        await press(view.locator('[data-merge-save]'));
      } else await press(view.getByRole('button', { name: how, exact: true }));
      await row.waitFor({ state: 'detached', timeout: 20_000 });
      await press(tab.locator('[data-git-commit]'));
      await strip.waitFor({ state: 'detached', timeout: 20_000 });
      await tab.locator('[data-git-row]').filter({ hasText: `Merge branch '${branch}'` }).waitFor({ timeout: 20_000 });
      const left = git('status', '--porcelain');
      if (left !== '') throw new Error(`${branch}: the merge left ${left}`);
      check();
      await picture(`live-git-conflict-kinds-${branch.slice(2)}-1-merged`);
    };
    const text = (file) => git('show', `HEAD:${file}`);
    const gone = (file) => git('ls-tree', '--name-only', 'HEAD', '--', file) === '';
    // Aborted first: nothing of it stays.
    const before = git('rev-parse', 'HEAD');
    await merge('k/both-changed', 'text.txt');
    await picture('live-git-conflict-kinds-abort-0-stopped');
    await press(strip.getByRole('button', { name: 'Abort', exact: true }));
    await strip.waitFor({ state: 'detached', timeout: 20_000 });
    if (git('rev-parse', 'HEAD') !== before || git('status', '--porcelain') !== '')
      throw new Error('the abort left something');
    await settle('k/both-changed', 'text.txt', 'text current', () => {
      if (text('text.txt') !== 'mine') throw new Error('text.txt is not mine');
    });
    await settle('k/deleted-by-us', 'ours-gone.txt', 'Keep it', () => {
      if (text('ours-gone.txt') !== 'changed by them') throw new Error('ours-gone.txt was not kept');
    });
    await settle('k/deleted-by-them', 'theirs-gone.txt', 'Delete it', () => {
      if (!gone('theirs-gone.txt')) throw new Error('theirs-gone.txt is still there');
    });
    await settle('k/added-by-both', 'both.txt', 'text incoming', () => {
      if (text('both.txt') !== 'added by them') throw new Error('both.txt is not theirs');
    });
    await settle('k/rename-delete', 'renamed.txt', 'Delete it', () => {
      if (!gone('renamed.txt') || !gone('moved.txt')) throw new Error('the moved file is still there');
    });
    await settle('k/binary', 'logo.bin', 'Take B', () => {
      if (!text('logo.bin').endsWith('IHDRtheirs')) throw new Error('logo.bin is not theirs');
    });
    await pause(page, 800);
    await redactUser(page);
  },

  // Worktrees on real git, on clicks (after live-git-conflict-kinds; UI_SNAPSHOT_PROJECT the same
  // repository): New worktree from k/binary's row (the project folder's trust first: git runs its
  // hooks), its new branch opened in the Git tab, its removal refused while a file in it has changes
  // nobody committed, and removed once it has none; its branch stays.
  'live-git-worktrees': async (page, { shot }) => {
    const project = process.env.UI_SNAPSHOT_PROJECT;
    if (!project) throw new Error('set UI_SNAPSHOT_PROJECT to the repository of the kinds');
    const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
    const picture = async (name) => {
      await pause(page, 600);
      await redactUser(page);
      await shot(name);
    };
    const on = (locator) => locator.and(page.locator(':not([aria-disabled="true"]):not(:disabled)'));
    const listed = () =>
      git(project, 'worktree', 'list', '--porcelain')
        .split('\n')
        .filter((l) => l.startsWith('worktree '))
        .map((l) => l.slice('worktree '.length));
    const tab = await gitTabOfOne(page);
    const before = listed();
    await tab.locator('[data-ref-row="local k/binary"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'New worktree', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New worktree' });
    const review = dialog.getByRole('button', { name: 'Review folder…', exact: true });
    const create = dialog.getByRole('button', { name: 'Create', exact: true });
    // An untrusted project asks first; a trusted one goes on.
    await review.or(on(create)).first().waitFor({ timeout: 20_000 });
    if (await review.isVisible()) {
      await picture('live-git-worktrees-0-trust-first');
      await review.click();
      await page.getByRole('button', { name: 'Trust', exact: true }).click();
    }
    await on(create).waitFor({ timeout: 30_000 });
    await picture('live-git-worktrees-1-new');
    await create.click();
    await dialog.waitFor({ state: 'detached', timeout: 30_000 });
    const made = listed().find((p) => !before.includes(p));
    if (!made) throw new Error(`no worktree was made: ${listed().join(', ')}`);
    const branch = git(made, 'rev-parse', '--abbrev-ref', 'HEAD');
    if (git(made, 'rev-parse', 'HEAD') !== git(project, 'rev-parse', 'k/binary'))
      throw new Error('the worktree does not start at k/binary');
    // Made, it is open in the Git tab: its checkout, its branch.
    await tab.locator('[data-ref-current]', { hasText: branch }).waitFor({ timeout: 20_000 });
    await picture('live-git-worktrees-2-made');
    // Back in the project's checkout, its Worktrees open it again.
    await tab.locator('[data-git-repository]').click();
    await page.getByRole('menuitemradio', { name: /^conflicts main/u }).click();
    await tab.locator('[data-ref-current]', { hasText: 'main' }).waitFor({ timeout: 20_000 });
    const name = branch.split('/').at(-1);
    const row = tab.locator('[data-ref-group="worktrees"] [data-ref-row]').filter({ hasText: name }).first();
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open', exact: true }).click();
    await tab.locator('[data-ref-current]', { hasText: branch }).waitFor({ timeout: 20_000 });
    await picture('live-git-worktrees-3-open');
    await tab.locator('[data-git-repository]').click();
    await page.getByRole('menuitemradio', { name: /^conflicts main/u }).click();
    await tab.locator('[data-ref-current]', { hasText: 'main' }).waitFor({ timeout: 20_000 });
    // A change nobody committed refuses the removal, with the file.
    appendFileSync(join(made, 'README.md'), 'work in the worktree\n');
    const ask = page.locator('[data-worktree-remove]');
    const remove = page.getByRole('alertdialog').getByRole('button', { name: 'Remove', exact: true });
    const askRemoval = async () => {
      await row.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Remove…', exact: true }).click();
      await ask.locator('[data-worktree-check]').first().waitFor({ timeout: 20_000 });
      await pause(page, 600);
    };
    await askRemoval();
    await picture('live-git-worktrees-4-refused');
    if (await on(remove).count()) throw new Error('a worktree with changes could be removed');
    await page.keyboard.press('Escape');
    await ask.waitFor({ state: 'detached', timeout: 10_000 });
    git(made, 'checkout', '--', 'README.md');
    await askRemoval();
    // What Monolith cannot see is the user's to say.
    for (const tick of await ask.locator('[data-state="unknown"] [role="checkbox"]').all()) await tick.click();
    await picture('live-git-worktrees-5-ask');
    await on(remove).click();
    await row.waitFor({ state: 'detached', timeout: 30_000 });
    if (listed().includes(made)) throw new Error(`the worktree is still listed: ${made}`);
    if (git(project, 'branch', '--list', branch) === '') throw new Error(`${branch} went with it`);
    await pause(page, 800);
    await redactUser(page);
  },

  // Live: what reaches a remote, on clicks (UI_SNAPSHOT_PROJECT: a repository whose origin is a
  // bare repository on disk and whose main is one commit ahead of it; UI_SNAPSHOT_OTHER: another
  // clone of that bare repository, where somebody else pushes). Push main; fetch and pull what the
  // other clone pushed; push a new branch, which makes it there and follows it; delete it there after
  // the question; go back to main. Each step writes a picture, and git says what the remote holds.
  'live-git-remote': async (page, { shot }) => {
    const project = process.env.UI_SNAPSHOT_PROJECT;
    const other = process.env.UI_SNAPSHOT_OTHER;
    if (!project || !other) throw new Error('set UI_SNAPSHOT_PROJECT and UI_SNAPSHOT_OTHER (another clone)');
    const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
    const there = (ref) => git(other, 'ls-remote', 'origin', ref).split(/\s/)[0] ?? '';
    const allow = (name) => allowPrograms(page, shot, name);
    const picture = async (name) => {
      await pause(page, 600);
      await redactUser(page);
      await shot(name);
    };
    await openGitTab(page);
    const tab = gitAndColumn(page);
    const main = tab.locator('[data-ref-row="local main"]');
    const ahead = main.getByRole('img', { name: /^1 to push to / });
    const behind = main.getByRole('img', { name: / to pull from / });
    // Push: main's commit goes to origin.
    await ahead.waitFor({ timeout: 20_000 });
    await tab.locator('[data-git-tool="push"]').click();
    await allow('live-git-remote-0-programs');
    await ahead.waitFor({ state: 'detached', timeout: 30_000 });
    if (there('refs/heads/main') !== git(project, 'rev-parse', 'HEAD')) throw new Error('main is not on origin');
    await picture('live-git-remote-1-pushed');
    // Somebody else pushes: Fetch shows it, Pull brings it.
    git(other, 'pull', '-q', '--ff-only');
    appendFileSync(join(other, 'README.md'), 'One more line from elsewhere.\n');
    git(other, 'commit', '-q', '-am', 'docs: a line from elsewhere');
    git(other, 'push', '-q', 'origin', 'main');
    await tab.locator('[data-git-tool="fetch"]').click();
    await behind.waitFor({ timeout: 30_000 });
    await picture('live-git-remote-2-fetched');
    await tab.locator('[data-git-tool="pull"]').click();
    await allow('live-git-remote-3-programs');
    await tab.locator('[data-git-row]').filter({ hasText: 'a line from elsewhere' }).waitFor({ timeout: 30_000 });
    await behind.waitFor({ state: 'detached', timeout: 30_000 });
    if (git(project, 'rev-parse', 'HEAD') !== there('refs/heads/main')) throw new Error('main did not take theirs');
    await picture('live-git-remote-3-pulled');
    // A new branch: its first push makes it there and follows it.
    await tab.locator('[data-git-tool="branch"]').click();
    await page.locator('[data-git-new-branch] input').fill('feature/remote-check');
    await page.keyboard.press('Enter');
    await allow('live-git-remote-4-programs');
    await tab.locator('[data-ref-current]', { hasText: 'feature/remote-check' }).waitFor({ timeout: 20_000 });
    await tab.locator('[data-git-tool="push"]').click();
    const pushed = tab.locator('[data-ref-row="remote origin/feature/remote-check"]');
    await pushed.waitFor({ timeout: 30_000 });
    if (!there('refs/heads/feature/remote-check')) throw new Error('the branch is not on origin');
    if (git(project, 'rev-parse', '--abbrev-ref', '@{upstream}') !== 'origin/feature/remote-check')
      throw new Error('the branch does not follow what it made there');
    await picture('live-git-remote-4-branch');
    // Deleting it there asks first.
    await pushed.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete from origin', exact: true }).click();
    const ask = page.locator('[role="alertdialog"]');
    await ask.waitFor({ timeout: 5000 });
    await picture('live-git-remote-5-ask');
    await ask.getByRole('button', { name: 'Delete', exact: true }).click();
    await pushed.waitFor({ state: 'detached', timeout: 30_000 });
    if (there('refs/heads/feature/remote-check')) throw new Error('the branch is still on origin');
    await picture('live-git-remote-6-deleted');
    // Back to main.
    await main.dblclick();
    await allow('live-git-remote-7-programs');
    await tab.locator('[data-ref-current]', { hasText: 'main' }).waitFor({ timeout: 20_000 });
    await pause(page, 1200);
    await redactUser(page);
  },

  // Frame times while the graph of a big repository scrolls (UI_SNAPSHOT_PROJECT: a folder
  // with a 10k-commit repository). Writes live-git-perf.json next to the screenshot.
  'live-git-perf': async (page, { out }) => {
    await openGitPanel(page);
    const opened = Date.now();
    await page.keyboard.press('Control+Shift+KeyG');
    await page.locator('[data-git-tab]:visible [data-git-row]').nth(5).waitFor({ timeout: 60_000 });
    const firstRows = Date.now() - opened;
    await pause(page, 1500);
    const stats = await page.evaluate(async () => {
      const graph = document.querySelector('[data-git-graph]');
      const box = graph?.querySelector('[data-git-rows]');
      if (!graph || !box) return null;
      const run = (stepPx, frames) =>
        new Promise((resolve) => {
          const times = [];
          let last = performance.now();
          let n = 0;
          const tick = (now) => {
            times.push(now - last);
            last = now;
            box.scrollTop += stepPx;
            if (++n < frames) requestAnimationFrame(tick);
            else resolve(times.slice(2));
          };
          requestAnimationFrame(tick);
        });
      const sum = (t) => {
        const s = [...t].sort((a, b) => a - b);
        const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
        return {
          frames: t.length,
          meanMs: +(t.reduce((a, b) => a + b, 0) / t.length).toFixed(2),
          p50Ms: +q(0.5).toFixed(2),
          p95Ms: +q(0.95).toFixed(2),
          maxMs: +s[s.length - 1].toFixed(2),
          over20Ms: t.filter((x) => x > 20).length,
        };
      };
      box.scrollTop = 0;
      const wheel = await run(72, 300);
      box.scrollTop = 0;
      const fling = await run(2400, 120);
      return {
        rows: Number(graph.getAttribute('data-git-commits')),
        rowsInDom: document.querySelectorAll('[data-git-row]').length,
        wheel: sum(wheel),
        fling: sum(fling),
      };
    });
    const result = { firstRowsMs: firstRows, ...stats };
    console.log(`live-git-perf: ${JSON.stringify(result)}`);
    await redactUser(page);
    writeFileSync(out('live-git-perf.json'), JSON.stringify(result, null, 2));
  },

  // Live (fake-claude; after live-signin-done, live-project with a scratch folder that
  // holds the preview files, and live-start): the `previews` and `screenshot` prompt words.
  'live-previews': async (page) => {
    await openLiveChat(page);
    await chatBox(page).click();
    await page.keyboard.type('previews screenshot please');
    await page.keyboard.press('Enter');
    await pause(page, 6000);
  },

  // The `previews` turn's cards: the Read's excerpt and the Edit's patch, then (second
  // screenshot) the Write, the commit chips and the screenshot's image.
  'live-preview-cards': async (page, { shot }) => {
    await openLiveChat(page);
    await openWork(page);
    const read = await findInChat(page, step(page, 'read', 'main.rs'));
    await openStep(page, 'read', 'main.rs');
    await openStep(page, 'edit', 'README.md');
    await pause(page, 600);
    await read.scrollIntoViewIfNeeded();
    await pause(page, 600);
    await shot('live-preview-cards-1-read-edit');
    for (const kind of ['write', 'bash']) {
      await openStep(page, kind);
      await pause(page, 400);
    }
    await step(page, 'write').last().scrollIntoViewIfNeeded();
    await pause(page, 800);
    await shot('live-preview-cards-2-write-bash');
    const mcp = step(page, 'mcp').last();
    await mcp.scrollIntoViewIfNeeded();
    await openStep(page, 'mcp');
    await pause(page, 800);
  },

  // The `@` picker over the chat folder's index (a running chat too), then a PDF and a
  // JSON file attached (their chips), sent: the bubble lists them as documents.
  'live-preview-at': async (page, { shot }) => {
    await openLiveChat(page);
    await chatBox(page).click();
    await page.keyboard.type('Compare @dat');
    await page.locator('[data-mention-list] [role="option"]').first().waitFor({ timeout: 10000 });
    await pause(page, 600);
    await shot('live-preview-at-1-picker');
    await page.locator('[data-mention-list] [data-value="data/files.csv"]').click();
    await page.keyboard.type('with the spec');
    const folder = process.env.UI_SNAPSHOT_PROJECT;
    if (!folder) throw new Error('set UI_SNAPSHOT_PROJECT to the scratch folder');
    await page
      .locator('input[type="file"]')
      .setInputFiles([`${folder}\\docs\\spec.pdf`, `${folder}\\data\\package.json`]);
    await pause(page, 900);
    await shot('live-preview-at-2-chips');
    await page.keyboard.press('Enter');
    await pause(page, 3000);
  },

  // UI_SNAPSHOT_FILE names a file of the reply's list; writes live-preview-open-<name>.png and
  // the window title (an SVG's script must not have changed it).
  'live-preview-open': async (page, { shot }) => {
    await openLiveChat(page);
    const file = process.env.UI_SNAPSHOT_FILE ?? 'docs/chart.png';
    const span = await findInChat(page, page.locator('[data-path-link]').filter({ hasText: file }));
    await span.click();
    await page
      .locator('[data-file-preview]:not([data-file-preview="loading"])')
      .first()
      .waitFor({ timeout: 15000 });
    await pause(page, 2500);
    const name = file.split('/').pop();
    await shot(`live-preview-open-${name}`);
    console.log(`ui-snapshot: title after ${name}: ${await page.title()}`);
  },

  // Live (after live-previews in a folder that scripts/lib/model-fixtures.mjs filled):
  // one of each 3D format, opened from the reply and drawn; writes live-model-<name>.png.
  // UI_SNAPSHOT_MODELS names other files (comma-separated).
  'live-models': async (page, { shot }) => {
    const files = (process.env.UI_SNAPSHOT_MODELS ?? LIVE_MODELS.join(',')).split(',');
    for (const file of files) {
      await openLiveChat(page);
      await page.locator('[data-tab-kind="chat"]').first().click();
      const span = await findInChat(page, page.locator('[data-path-link]').filter({ hasText: file }));
      await span.click();
      const viewer = page.locator(`[data-tab-view$="|${file}"] [data-model-viewer]`);
      await page
        .locator(`[data-tab-view$="|${file}"] [data-model-viewer="shown"]`)
        .waitFor({ timeout: 60000 });
      await pause(page, 1500);
      const facts = (await viewer.locator('[data-model-facts]').innerText()).replace(/\s+/g, ' ');
      const noted = viewer.locator('[data-model-notes]');
      if ((await noted.count()) > 0) {
        await noted.click();
        await pause(page, 400);
      }
      const name = file.split('/').pop();
      await shot(`live-model-${name}`);
      console.log(`ui-snapshot: ${file}: ${facts}`);
    }
  },

  // Live: Settings › Browser profiles against the real core (a data root of its own: the list
  // starts with "Default"). A profile is made, kept, renamed, moved and removed; nothing says it
  // could not. Writes live-browser-profiles-<step>.png.
  'live-browser-profiles': async (page, { shot }) => {
    await openSettings(page, 'Browser profiles');
    const rows = page.locator('[data-profile-row]');
    await rows.first().waitFor();
    const names = () => rows.evaluateAll((all) => all.map((r) => r.querySelector('.truncate')?.textContent));
    const before = await names();
    await page.locator('[data-profile-add]').click();
    await page.keyboard.type('Live work');
    await page.keyboard.press('Enter');
    await page.getByText('Live work', { exact: true }).waitFor();
    const made = await page
      .locator('[data-profile-row]')
      .filter({ hasText: 'Live work' })
      .getAttribute('data-profile-row');
    await page.locator(`[data-profile-keep="${made}"]`).click();
    await pause(page, 500);
    if ((await page.locator(`[data-profile-keep="${made}"]`).getAttribute('aria-checked')) !== 'true')
      throw new Error('Stay signed in did not stay');
    await shot('live-browser-profiles-1-made');
    await page.locator(`[data-profile-menu="${made}"]`).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    await page.keyboard.press('Control+KeyA');
    await page.keyboard.type('Live job');
    await page.keyboard.press('Enter');
    await page.getByText('Live job', { exact: true }).waitFor();
    await page.locator(`[data-profile-handle="${made}"]`).focus();
    await page.keyboard.press('ArrowUp');
    await pause(page, 600);
    const moved = await names();
    if (moved.indexOf('Live job') !== before.length - 1)
      throw new Error(`not moved: ${moved.join(', ')}`);
    await shot('live-browser-profiles-2-moved');
    await page.locator(`[data-profile-menu="${made}"]`).click();
    await page.getByRole('menuitem', { name: 'Remove…' }).click();
    await pause(page, 800);
    await page.locator('[role="alertdialog"]').getByRole('button', { name: 'Remove', exact: true }).click();
    await page.locator(`[data-profile-row="${made}"]`).waitFor({ state: 'detached' });
    if ((await page.locator('[data-browser-profiles] [role="alert"]').count()) > 0)
      throw new Error('a change was refused');
    console.log(`ui-snapshot: profiles ${before.join(', ')} -> ${(await names()).join(', ')}`);
  },

  // Live: Settings › Browser against the real core: the search engine and what goes to
  // Microsoft are stored, and read back after a reload. Writes live-browser-settings-<step>.png.
  'live-browser-settings': async (page, { shot }) => {
    const open = async () => {
      await openSettings(page, 'Browser');
      await page.locator('[data-browser-search]').waitFor();
    };
    await open();
    await page.locator('[data-browser-search]').click();
    await page.getByRole('menuitemradio', { name: 'DuckDuckGo' }).click();
    await page.locator('[data-browser-choice="smartScreen"]').click();
    await pause(page, 800);
    await shot('live-browser-settings-1-changed');
    if ((await page.locator('[data-settings-page] [role="alert"]').count()) > 0)
      throw new Error('a change was refused');
    await page.reload({ waitUntil: 'load' });
    await open();
    const search = (await page.locator('[data-browser-search]').textContent())?.trim();
    const smart = await page.locator('[data-browser-choice="smartScreen"]').getAttribute('aria-checked');
    if (search !== 'DuckDuckGo' || smart !== 'true') throw new Error(`read back: ${search}, ${smart}`);
    // Back to the defaults (no engine before the user picks one; SmartScreen off).
    await page.locator('[data-browser-search]').click();
    await page.getByRole('menuitemradio', { name: 'Ask' }).click();
    await page.locator('[data-browser-choice="smartScreen"]').click();
    await pause(page, 800);
    await shot('live-browser-settings-2-back');
  },
};
