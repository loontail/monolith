// Scenes of the chat: the transcript, the header and its menu, branches, banners, and the frame
// budget while it streams and scrolls.

import {
  framesP95,
  mock,
  openChatMenu,
  openFirstChat,
  pause,
  renameChat,
  scrollChat,
  typeInComposer,
} from './lib.mjs';

export const scenes = {
  chat: async (page) => openFirstChat(page),

  // Chat view on the structured transport (docs/design/chat-structured.md 5)
  'chat-demo': mock('demo,open:m1', (page) => pause(page, 900)),
  'chat-demo-top': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await scrollChat(page, 0);
  }),
  'chat-demo-mid': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await scrollChat(page, 0.42);
  }),
  'chat-expanded': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await scrollChat(page, 0);
    await page
      .getByRole('button', { name: /^Thought for/ })
      .first()
      .click();
    await page.locator('[data-tool-group] > button').first().click();
    await pause(page, 300);
  }),
  'chat-tools': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await scrollChat(page, 0.42);
    await page.locator('[data-tool-row="edit"] > button').first().click();
    await page.locator('[data-tool-row="bash"][data-phase="failed"] > button').first().click();
    await pause(page, 300);
    await page.locator('[data-tool-row="bash"][data-phase="failed"]').first().scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'chat-subagent': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-subagent]').first().scrollIntoViewIfNeeded();
    await page.locator('[data-subagent] > button').first().click();
    await pause(page, 300);
    await page.locator('[data-subagent]').first().scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'chat-streaming': mock('working,open:m1', (page) => pause(page, 2600)),
  'chat-send': mock('demo,open:m1', async (page) => {
    await typeInComposer(page, 'Move the status-line parsing into its own function.');
    await pause(page, 1600);
  }),
  'chat-done': mock('demo,open:m1', async (page) => {
    await typeInComposer(page, 'Move the status-line parsing into its own function.');
    await pause(page, 9000);
  }),
  'chat-interrupt': mock('working,open:m1', async (page) => {
    await pause(page, 1500);
    await page.getByRole('button', { name: 'Stop (Esc)' }).click();
    await pause(page, 700);
  }),
  'chat-thinking-live': mock('thinking,open:m1', (page) => pause(page, 4200)),

  // W2-04: the CLI-version notice, a notification, a refusal fallback, an interrupted
  // partial with its mark, a message Stop cancelled; Settings › Chats.
  // W2-05: a call waiting for approval, a streaming Write, the 2.1.330 tool rows, denials
  // without a card, the classifier notice, warning notes, an edit group, a failed attach.
  'chat-rows-waiting': mock('rows-waiting,open:m1', (page) => pause(page, 900)),
  'chat-rows-writing': mock('rows-writing,open:m1', (page) => pause(page, 2600)),
  'chat-rows-named': mock('rows-named,open:m1', (page) => pause(page, 900)),
  'chat-rows-named-open': mock('rows-named,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-tool-row="skill"] > button').first().click();
    await page.locator('[data-tool-row="web"] > button').first().click();
    await page.locator('[data-fetch-agent] > button').first().click();
    await pause(page, 500);
    await page
      .locator('[data-tool-row="skill"]')
      .first()
      .evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await pause(page, 400);
  }),
  'chat-rows-denied': mock('rows-denied,open:m1', (page) => pause(page, 900)),
  'chat-rows-denied-open': mock('rows-denied,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-status="denied"] > button').first().click();
    await pause(page, 400);
  }),
  'chat-rows-classifier': mock('rows-classifier,open:m1', (page) => pause(page, 900)),
  'chat-rows-warnings': mock('rows-warnings,open:m1', (page) => pause(page, 900)),
  'chat-rows-edits': mock('rows-edits,open:m1', (page) => pause(page, 900)),
  'chat-rows-edits-open': mock('rows-edits,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-tool-group="edit"] > button').first().click();
    await pause(page, 400);
  }),
  'chat-notices': mock('notices,open:m1', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
  }),
  'chat-action-error': mock('demo,action-error,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
    await page.getByRole('menuitem', { name: 'Haiku' }).click();
    await pause(page, 600);
  }),
  'chat-menu': mock('demo,open:m1', async (page) => {
    await openChatMenu(page);
  }),

  // W3-08: the chat lifecycle (docs/design/chat-structured.md 15).
  'chat-lifecycle-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
  }),
  'chat-delete': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Delete/ }).click();
    await pause(page, 500);
  }),
  'chat-compact': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Compact now/ }).click();
    await pause(page, 400);
    await page.locator('[data-compact-dialog] textarea').fill('the resize limits and the open questions');
    await pause(page, 300);
  }),
  'chat-goal': mock('demo,goal,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-goal-chip]').hover();
    await pause(page, 700);
  }),

  // W3-12: Branch chat (docs/design/chat-structured.md 20).
  'branch-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.locator('[data-branch-chat]').hover();
    await pause(page, 300);
  }),
  'branch-dialog': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.locator('[data-branch-chat]').click();
    await pause(page, 400);
    await page
      .locator('[data-branch-dialog] textarea')
      .fill('Try the other approach: keep the host, move the resize.');
    await pause(page, 300);
  }),
  'branch-here': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-branch-here]').scrollIntoViewIfNeeded();
    await page
      .locator('[data-user-message]')
      .filter({ has: page.locator('[data-branch-here]') })
      .hover();
    await pause(page, 400);
  }),
  'branch-here-dialog': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    await page
      .locator('[data-user-message]')
      .filter({ has: page.locator('[data-branch-here]') })
      .hover();
    await page.locator('[data-branch-here]').click();
    await pause(page, 500);
  }),
  'branch-refused': mock('demo,branch-busy,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.locator('[data-branch-chat]').click();
    await pause(page, 300);
    await page.locator('[data-branch-confirm]').click();
    await pause(page, 700);
  }),
  'branch-done': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.locator('[data-branch-chat]').click();
    await pause(page, 300);
    await page
      .locator('[data-branch-dialog] textarea')
      .fill('Now keep the host and move the resize into the view.');
    await page.locator('[data-branch-confirm]').click();
    await pause(page, 2600);
  }),
  'branch-chat': mock('demo,branched,open:m7', async (page) => {
    await pause(page, 1200);
  }),
  'branch-lineage-top': mock('demo,branched,open:m7', async (page) => {
    await pause(page, 1200);
    // The list is windowed: scroll it to the top, where the parent's divider is.
    await page.locator('[role="log"][aria-label="Conversation"]').evaluate((el) => el.scrollTo({ top: 0 }));
    await pause(page, 600);
  }),
  'branch-sidebar': mock('demo,branched,open:m7', async (page) => {
    await pause(page, 900);
    await page.locator('[data-chat-row-wrap="m7"]').hover();
    await pause(page, 900);
  }),
  'branch-terminal': mock('demo,open:m6', async (page) => {
    await pause(page, 900);
  }),
  'chat-rename': mock('demo,open:m1', async (page) => {
    await renameChat(page);
    await pause(page, 300);
  }),
  'chat-stopped': mock('demo,open:m1', async (page) => {
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop Claude Code/ }).click();
    await pause(page, 900);
  }),
  'chat-starting': mock('starting,open:m1', (page) => pause(page, 500)),
  'chat-not-running': mock('open:m3', (page) => pause(page, 500)),
  'chat-exited': mock('open:m4', (page) => pause(page, 500)),
  'chat-error': mock('error,open:m5', (page) => pause(page, 500)),
  'chat-retry': mock('error,open:m5', async (page) => {
    await page.getByRole('button', { name: 'Retry' }).click();
    await pause(page, 1300);
  }),
  'usage-footer': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-turn-footer]').first().scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),
  'usage-report': mock('demo,usage-report,open:m1', async (page) => {
    await pause(page, 700);
    await scrollChat(page, 1);
  }),
  'chat-narrow': mock('demo,open:m1,panel:changes', async (page, { resize }) => {
    await resize(900, 560);
    await pause(page, 600);
  }),
  'chat-long': mock('long,open:m1', (page) => pause(page, 900)),
  'chat-long-top': mock('long,open:m1', async (page) => {
    await pause(page, 600);
    await scrollChat(page, 0);
  }),

  // The frame budget while a long chat streams fast (brief 11: rAF p95 < 16 ms), and while
  // the user scrolls a 2,000-message history.
  perf: mock('perf,open:m1', async (page) => {
    await pause(page, 1200);
    const p95 = await framesP95(page, 300);
    console.log(`ui-snapshot: streaming rAF p95 ${p95.toFixed(1)} ms`);
  }),
  'perf-scroll': mock('long,open:m1', async (page) => {
    await pause(page, 800);
    const scroller = page.getByRole('log', { name: 'Conversation' });
    const box = await scroller.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const measuring = framesP95(page, 240);
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, -900);
      await page.waitForTimeout(16);
    }
    const p95 = await measuring;
    console.log(`ui-snapshot: scrolling rAF p95 ${p95.toFixed(1)} ms`);
  }),
  'banner-runtime-files': mock('demo,runtime-files,open:m1', (page) => pause(page, 1200)),
  'banner-internal-error': mock('demo,internal-error,open:m1', (page) => pause(page, 1200)),
  'chat-menu-closed': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await openChatMenu(page);
    // Stop with the mouse: the menu hands the focus back to its button (no tooltip then).
    await page.getByRole('menuitem', { name: /Stop Claude Code/ }).click();
    await page.mouse.move(700, 400);
    await pause(page, 900);
  }),
};
