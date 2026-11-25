// Scenes of agents and background work: "Started agents" and the live line in the chat, the Agents
// panel, workflows, schedules and what Stop does to them (docs/design/activity.md).

import { framesP95, mock, openChatMenu, openSettings, pause, typeInComposer } from './lib.mjs';

export const scenes = {
  // A subagent launched in the background (W2-13, CU-05): "Started agents" while it runs after its
  // turn, gone from the finished turn once it is done.
  'chat-bg-agent': mock('demo,bg-agent,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-agents-line]').last().scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'chat-bg-agent-done': mock('demo,bg-agent,open:m1', (page) => pause(page, 9000)),

  // A turn that runs beside a background agent: Ctrl+. stops the turn, the agent runs on.
  'chat-bg-stop': mock('demo,bg-agent,bg-long,bg-turn,open:m1', async (page) => {
    await pause(page, 1800);
    await page.locator('[role="log"][aria-label="Conversation"]').click({ position: { x: 20, y: 20 } });
    await page.keyboard.press('Control+Period');
    await pause(page, 500);
  }),

  // The live line while things run: a foreground `cargo test` and "Run in background".
  'chat-live-line': mock('demo,act,act-turn,open:m1', (page) => pause(page, 5600)),

  // The Activity tab: a nested agent tree, a background shell, a scheduled wakeup, the
  // finished agent; then the shell's output tail (read on the click, refreshed while open).
  'activity-tab': mock('demo,act,open:m1,panel:agents', (page) => pause(page, 1500)),
  'activity-output': mock('demo,act,open:m1,panel:agents', async (page) => {
    await pause(page, 900);
    await page.locator('[data-task-row="bash_1"] [data-task-output-toggle]').click();
    await pause(page, 4500);
  }),

  // Show in chat: the conversation scrolls to the agent's block and stays there while its
  // progress keeps coming (the request is used once).
  'activity-show-in-chat': mock('demo,act,open:m1,panel:agents', async (page) => {
    await pause(page, 900);
    const scroller = page.getByRole('log', { name: 'Conversation' });
    await scroller.evaluate((el) => (el.scrollTop = 0));
    await pause(page, 400);
    await page.locator('[data-task-row="a7d03c9e5f21b8640"] [data-task-show]').click();
    await pause(page, 3000);
  }),

  // Per-item Stop: the agent's row asks first (it names the agent it started), then it ends.
  // Writes activity-stop-1-ask.png on the way.
  'activity-stop': mock('demo,act,open:m1,panel:agents', async (page, { shot }) => {
    await pause(page, 900);
    await page.locator('[data-task-row="a7d03c9e5f21b8640"] [data-task-stop]').first().click();
    await pause(page, 400);
    await shot('activity-stop-1-ask');
    await page.locator('[data-task-confirm-stop]').click();
    await pause(page, 1200);
  }),

  // Stop all in the tab: the confirm lists every background task; nothing is written yet.
  'activity-stop-all': mock('demo,act,open:m1,panel:agents', async (page) => {
    await pause(page, 900);
    await page.locator('[data-activity-stop-all]').click();
    await pause(page, 500);
  }),

  // W3-01c (docs/design/activity.md "Workflows, schedules and the checklist"): the Workflow
  // card (name, planned phases, the usage caution, Ultracode on); the Activity tab with a
  // running workflow and its phases, the cron and the wakeup with "Ask to cancel", and the
  // checklist with ids; "Ask to cancel" filling the composer (nothing is sent); the activity
  // line's checklist chip expanded; the hint while the account's switch is off; the switches.
  'workflow-card': mock('demo,wf,wf-card,open:m1', (page) => pause(page, 4200)),
  'activity-workflow': mock('demo,wf,open:m1,panel:agents', (page) => pause(page, 2600)),
  'activity-ask-to-cancel': mock('demo,wf,open:m1,panel:agents', async (page) => {
    await pause(page, 2600);
    await page.locator('[data-scheduled-job^="cron:"] [data-ask-to-cancel]').click();
    await pause(page, 500);
  }),
  'activity-checklist-line': mock('demo,wf,open:m1', async (page) => {
    await pause(page, 2600);
    await page.locator('[data-todo-line] button[aria-expanded]').click();
    await pause(page, 400);
  }),
  'activity-checklist-off': mock('demo,wf,wf-off,open:m2,panel:agents', (page) => pause(page, 1500)),
  'settings-checklist': mock('demo,wf', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Accounts');
    await page.locator('[data-setting="checklist"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),

  // Esc while background work runs: the turn stops, the note "… keep running · Stop all".
  'activity-esc': mock('demo,act,act-turn,open:m1', async (page) => {
    await pause(page, 3000);
    await page.keyboard.press('Escape');
    await pause(page, 700);
  }),

  // Stop chat while background work runs: what ends, with End process.
  'activity-stop-chat': mock('demo,act,open:m1', async (page) => {
    await pause(page, 900);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop/ }).click();
    await pause(page, 500);
  }),

  // The chat menu's Stop with a background agent and a pending wakeup.
  'chat-bg-stop-chat': mock('demo,bg-agent,bg-long,bg-held,open:m1', async (page) => {
    await pause(page, 900);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop/ }).click();
    await pause(page, 500);
  }),

  // A send to a chat whose CLI finishes background work: the refusal with Stop, then its confirm.
  'chat-bg-refusal': mock('demo,bg-agent,bg-long,bg-refusal,open:m1', async (page) => {
    await pause(page, 600);
    await typeInComposer(page, 'One more thing: run the linter.');
    await pause(page, 600);
  }),
  'chat-bg-refusal-confirm': mock('demo,bg-agent,bg-long,bg-refusal,open:m1', async (page) => {
    await pause(page, 600);
    await typeInComposer(page, 'One more thing: run the linter.');
    await pause(page, 600);
    await page.locator('[data-refusal="backgroundWork"]').getByRole('button', { name: 'Stop' }).click();
    await pause(page, 500);
  }),

  // The idle ceiling held by a wakeup (the note), and a chat closed to make room.
  'chat-idle-held': mock('demo,bg-agent,bg-long,bg-held,open:m1', (page) => pause(page, 1200)),
  'chat-evicted': mock('demo,bg-evicted,open:m2', (page) => pause(page, 1200)),

  // W3-01a Accept: 20 tasks reporting progress keep rAF p95 under 16 ms (Activity tab open).
  'perf-activity': mock('demo,act-perf,open:m1,panel:agents', async (page) => {
    await pause(page, 1500);
    const p95 = await framesP95(page, 300);
    console.log(`ui-snapshot: activity rAF p95 ${p95.toFixed(1)} ms`);
  }),
};
