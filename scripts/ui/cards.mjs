// Scenes of the cards in a chat: permissions, questions, plans, elicitations, trust and refusals.

import { mock, pause, scrollToTop, startFromHome, typeInComposer } from './lib.mjs';

export const scenes = {
  // Interaction cards inline (spec 3, brief 8.4)
  'card-permission': mock('card-permission,open:m2', (page) => pause(page, 600)),
  'card-edit': mock('card-edit,open:m2', (page) => pause(page, 600)),
  'card-edit-json': mock('card-edit,open:m2', async (page) => {
    await page.getByRole('button', { name: 'JSON' }).click();
    await pause(page);
  }),
  'card-write': mock('card-write,open:m2', (page) => pause(page, 600)),
  'card-question': mock('card-question,open:m2', (page) => pause(page, 600)),
  'card-question-errors': mock('card-question,open:m2', async (page) => {
    await page.getByRole('button', { name: 'Submit answers' }).click();
    await pause(page);
  }),
  'card-plan': mock('card-plan,open:m2', (page) => pause(page, 600)),
  'card-elicitation': mock('card-elicitation,open:m2', (page) => pause(page, 600)),

  // W3-07: an elicitation on the chat's own channel (URL mode, the server's display copy),
  // with earlier ones answered, confirmed and completed while open; then "View rules…" on a
  // permission card, which opens the Permissions tab filtered to the card's tool.
  'card-elicitation-stdio': mock('card-elicitation-stdio,open:m2', (page) => pause(page, 700)),
  'card-elicitation-stdio-answered': mock('card-elicitation-stdio,open:m2', async (page) => {
    await pause(page, 700);
    await page.getByRole('button', { name: 'Open in browser' }).click();
    await pause(page, 500);
  }),
  'card-view-rules': mock('card-permission,perm-rules,open:m2', async (page) => {
    await pause(page, 700);
    await page.locator('[data-card-view-rules]').click();
    await pause(page, 900);
  }),
  'card-deny-reason': mock('card-permission,open:m2', async (page) => {
    await page.getByRole('button', { name: 'Deny with a note' }).click();
    await page
      .getByRole('textbox')
      .filter({ hasNot: page.locator('[aria-label="Message"]') })
      .first()
      .click();
    await page.keyboard.type('Run only the unit tests');
    await pause(page);
  }),
  'card-answered': mock('card-permission,open:m2', async (page) => {
    await page.getByRole('button', { name: 'Allow once' }).click();
    await pause(page, 2200);
  }),
  'card-answered-working': mock('card-permission,open:m2', async (page) => {
    await page.getByRole('button', { name: 'Allow once' }).click();
    await pause(page, 2400);
  }),
  'card-scope-picker': mock('card-permission,open:m2', async (page) => {
    await page.locator('[data-scope-picker]').click();
    await pause(page);
  }),
  'card-scope-confirm': mock('card-permission,open:m2', async (page) => {
    await page.locator('[data-scope-picker]').click();
    await pause(page);
    await page.locator('[data-scope="projectSettings"]').click();
    await pause(page);
    await page.locator('[data-always-option="always-0"] > button').first().click();
    await pause(page, 400);
  }),
  'card-read-scope': mock('card-read,open:m2', (page) => pause(page, 600)),
  'cards-closed': mock('cards-closed,open:m2', (page) => pause(page, 600)),
  'card-stack': mock('card-permission,card-question,open:m2', (page) => pause(page, 600)),
  'inbox-cards': mock('card-permission', async (page) => {
    await pause(page, 300);
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page);
  }),
  'inbox-open-card': mock('card-elicitation', async (page) => {
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page);
    await page.locator('[data-inbox-row]').filter({ hasText: 'issue-tracker' }).first().click();
    await pause(page, 1200);
  }),

  // W2-06: cards that say why they ask, show hidden characters, never stall on a big diff.
  'card-rule': mock('card-rule,open:m2', (page) => pause(page, 600)),
  'card-interaction': mock('card-interaction,open:m2', (page) => pause(page, 600)),
  'card-hidden': mock('card-hidden,open:m2', async (page) => {
    // Opened from the Inbox: the focus lands on Deny.
    await pause(page, 300);
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page);
    await page.locator('[data-inbox-row]').first().click();
    await pause(page, 1000);
  }),
  'card-write-big': mock('card-write-big,open:m2', async (page) => {
    await page.locator('[data-diff-open]').first().click();
    await pause(page, 500);
    await scrollToTop(page, '[data-card-kind="permission"]');
  }),
  'card-edit-huge': mock('card-edit-huge,open:m2', async (page) => {
    // The long-task check (CU-21): nothing on the main thread runs 50 ms or more while the
    // 5000 × 5000 card renders, opens its diff and shows all 10,000 rows.
    await page.evaluate(() => {
      window.__longTasks = [];
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__longTasks.push(Math.round(e.duration));
      }).observe({ type: 'longtask' });
    });
    await page.locator('[data-diff-open]').first().click();
    await pause(page, 400);
    await page.locator('[data-diff-show-all]').first().click();
    await pause(page, 2500);
    const tasks = await page.evaluate(() => window.__longTasks);
    const shown = await page.locator('section[data-diff-rows]').first().getAttribute('data-diff-shown');
    console.log(`card-edit-huge: rows shown ${shown}; long tasks (ms) ${JSON.stringify(tasks)}`);
  }),
  'card-plan-mode': mock('card-plan,open:m2', async (page) => {
    await page.locator('[data-plan-mode="acceptEdits"]').click();
    await pause(page, 300);
  }),
  'plan-tab': mock('plan-approved,open:m2,tabs:doc=m2', (page) => pause(page, 900)),
  'card-folder': mock('card-folder,open:m2', (page) => pause(page, 600)),
  'card-subagent': mock('card-subagent,open:m2', (page) => pause(page, 600)),

  // Trust gate (spec 1)
  'trust-dialog': mock('trust', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-changed': mock('trust-changed', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-empty': mock('trust-empty', (page) => startFromHome(page, 'Add a Usage pane', 900)),

  // W2-08: skills with hooks, injected commands and pre-approved tools, in both sections.
  'trust-extensions': mock('trust-extensions', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-extensions-skills': mock('trust-extensions', async (page) => {
    await startFromHome(page, 'Add a Usage pane', 900);
    await scrollToTop(page, '[data-trust-section="now"] [data-trust-group="skill"]');
  }),
  'trust-extensions-cli': mock('trust-extensions', async (page) => {
    await startFromHome(page, 'Add a Usage pane', 900);
    await scrollToTop(page, '[data-trust-section="cliTrust"]');
  }),

  // The one-time note when a new gate asks again (the fingerprint scheme changed).
  'trust-updated': mock('trust-updated', (page) => startFromHome(page, 'Add a Usage pane', 900)),

  // A send in a chat whose resume loads mods from its own mods folder (SDK-30).
  'trust-mods': mock('trust,trust-mods,open:m3', async (page) => {
    await typeInComposer(page, 'Continue');
    await pause(page, 400);
    await scrollToTop(page, '[data-trust-group="sessionMod"]');
  }),
  'trust-accepted': mock('trust', async (page) => {
    await startFromHome(page, 'Add a Usage pane', 900);
    await page.getByRole('button', { name: 'Trust this folder' }).click();
    await pause(page, 1800);
  }),

  // Refusals (chat.md 2.7): one line, at most one action
  'refusal-cli': mock('refusal-cli,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-gate': mock('refusal-gate,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-identity': mock('refusal-identity,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-bridge': mock('refusal-bridge,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-signin': mock('refusal-signin,open:m3', (page) => typeInComposer(page, 'Continue')),
  'home-refusal': mock('refusal-signin', (page) => startFromHome(page, 'Add a Usage pane', 700)),

  // The profile cap (W2-03, BT-10): idle chats of the same account to stop, or none; a chat
  // whose account signed in as someone else (T10); a card whose process ended (BT-16).
  'refusal-cap': mock('refusal-cap,open:m1', async (page) => {
    await typeInComposer(page, 'Continue');
    await pause(page, 400);
  }),
  // The cap's menu lists the account's idle chats; Stop all stops them and sends again.
  'refusal-cap-menu': mock('refusal-cap,open:m1', async (page) => {
    await typeInComposer(page, 'Continue');
    await pause(page, 400);
    await page.locator('[data-stop-idle]').click();
    await pause(page, 600);
  }),
  'refusal-cap-stopped': mock('refusal-cap,open:m1', async (page) => {
    await typeInComposer(page, 'Continue');
    await pause(page, 400);
    await page.locator('[data-stop-idle]').click();
    await pause(page, 600);
    await page.getByRole('menuitem', { name: 'Stop all' }).click();
    await pause(page, 1500);
  }),
  'home-refusal-cap': mock('refusal-cap', async (page) => {
    await startFromHome(page, 'Add a Usage pane', 700);
    await pause(page, 400);
  }),
  'refusal-busy': mock('refusal-busy,open:m1', (page) => typeInComposer(page, 'Continue')),
  'refusal-identity-changed': mock('refusal-identity-changed,open:m1', (page) =>
    typeInComposer(page, 'Continue'),
  ),
  'card-session-ended': mock('card-session-ended,open:m2', (page) => pause(page, 600)),
  'policy-card': mock('policy,card-permission,open:m2', (page) => pause(page, 700)),
  'policy-blocked': mock('policy-blocked,open:m3', (page) => typeInComposer(page, 'Continue')),
};
