// Scenes of the cards in a chat: the permission card
// as the reference draws it, every kind of card in place of the composer, "Always allow…", a reason,
// a question walked through, a plan and its document, a server's form; the trust dialog; refusals.

import { mock, openInbox, pause, ref, scrollToTop, startFromHome, typeInComposer } from './lib.mjs';

/** Throws unless the window looks as `what` says. */
const expectThat = async (page, what, check, arg) => {
  const said = await page.evaluate(check, arg);
  if (said !== true) throw new Error(`${what}: ${said}`);
};

/** A card takes a click or a key only after it was on screen this long. */
const SETTLED = 800;
/** The card is there, and was on screen long enough to take an answer. */
const settled = async (page) => {
  await page.locator('[data-decision]').first().waitFor();
  await pause(page, SETTLED);
};

/** The card as drawn: 700 wide, 151 high for the drawn command. */
const DECISION = {
  'the column': {
    at: '[role="log"][aria-label="Conversation"] [data-key] > div',
    w: 700,
  },
  decision: { w: 700, h: 151, radius: 14 },
};

/**
 * Tab from the card's primary button through its controls goes the way the rows read: each stop is on
 * the row of the one before it or under it (narrow, the reason takes a row of its own).
 */
const expectTabRows = async (page, stops) => {
  await page.locator('[data-dock] [data-card-allow]').focus();
  const seen = [];
  for (let i = 0; i < stops; i++) {
    seen.push(
      await page.evaluate(() => {
        const el = document.activeElement;
        const box = el?.getBoundingClientRect();
        if (!el || !box) return { what: 'the page', middle: -1 };
        const what = el.hasAttribute('data-card-reason') ? 'the reason' : el.textContent?.trim();
        return { what, middle: Math.round(box.top + box.height / 2) };
      }),
    );
    await page.keyboard.press('Tab');
  }
  for (let i = 1; i < seen.length; i++)
    if (seen[i].middle < seen[i - 1].middle - 2)
      throw new Error(`Tab goes up from ${seen[i - 1].what} to ${seen[i].what}`);
  if (!seen.some((s) => s.what === 'the reason')) throw new Error('Tab never reached the reason');
};

/** The card "Review hook responses" waits on, by its flag, in both themes. */
const kinds = (flag) => ({
  [`card-${flag}`]: mock(`ref,chat-${flag},open:decide`, (page) => settled(page)),
  [`card-${flag}-light`]: mock(`ref,chat-${flag},open:decide,theme:light`, (page) => settled(page)),
});

/**
 * The permission card as the user picked it (62): Allow once in words alone, its keys in its tooltip;
 * no project in its corner, where the chat's own project is on screen.
 */
const plainAllow = async (page) => {
  await settled(page);
  await expectThat(page, 'Allow once', () => {
    const allow = document.querySelector('[data-dock] [data-card-allow]');
    if (!allow) return 'no Allow once';
    const words = allow.textContent?.replace(/\s+/gu, ' ').trim();
    if (words !== 'Allow once') return `it says "${words}"`;
    if (!/Ctrl[\s\S]*Enter/u.test(allow.getAttribute('data-tip-keys') ?? '')) return 'its tooltip has no keys';
    const head = document.querySelector('[data-dock] [data-decision]')?.firstElementChild?.textContent ?? '';
    return /atlas/u.test(head) ? `its head names the project: "${head.trim()}"` : true;
  });
};

export const scenes = {
  ...ref('dec', { sizes: DECISION, run: plainAllow }),
  ...kinds('question'),
  ...kinds('plan'),
  ...kinds('elicitation'),
  ...kinds('diff-card'),
  // The change's head: its path starts as far from the card's left edge as its counts end from the right.
  'card-diff-card-head': mock('ref,chat-diff-card,open:decide', async (page) => {
    await settled(page);
    await expectThat(page, 'the head of the change', () => {
      const head = document.querySelector('[data-decision] [data-diff-head]');
      if (!head) return 'no head';
      const box = head.getBoundingClientRect();
      const words = [...head.children].filter((el) => el.textContent.trim() !== '');
      const first = words[0].getBoundingClientRect();
      const last = words.at(-1).getBoundingClientRect();
      const [left, right] = [first.left - box.left, box.right - last.right].map(Math.round);
      return Math.abs(left - right) <= 1 || `${left} px at its left, ${right} px at its right`;
    });
  }),
  ...kinds('mcp-card'),
  ...kinds('guard'),

  // "Always allow…": the scopes the request offered; "for everyone" asks once more.
  'card-always': mock('ref,open:decide', async (page) => {
    await settled(page);
    await page.locator('[data-always]').click();
    await pause(page);
  }),
  'card-always-everyone': mock('ref,open:decide', async (page) => {
    await settled(page);
    await page.locator('[data-always]').click();
    await pause(page);
    await page.getByRole('menuitem', { name: 'In this project, for everyone' }).click();
    await pause(page, 400);
  }),
  'card-reason': mock('ref,open:decide', async (page) => {
    await settled(page);
    await page.locator('[data-card-reason]').fill('Run only the unit tests of the bridge');
    await pause(page);
  }),
  // The chat beside a page in a window 1200 wide: the reason takes a row of its own under the
  // buttons, Deny beside it at the row's right: the refusal by the words it sends, no row for it alone.
  'card-narrow': mock('ref,open:decide,split,tabs:git=atlas+browser=localhost:5173', async (page, { resize }) => {
    await resize(1200, 800);
    await page.getByRole('tab', { name: /Sessions/u }).click();
    await settled(page);
    await expectThat(page, 'the reason has its own row with Deny at its right', () => {
      const card = document.querySelector('[data-dock] [data-decision]');
      const allow = card?.querySelector('[data-card-allow]');
      const deny = card?.querySelector('[data-card-deny]');
      const reason = card?.querySelector('[data-card-reason]');
      if (!card || !allow || !deny || !reason) return 'no card with its buttons';
      const width = card.getBoundingClientRect().width;
      if (width >= 520) return `the card is ${width} wide`;
      const a = allow.getBoundingClientRect();
      const d = deny.getBoundingClientRect();
      const r = reason.getBoundingClientRect();
      if (r.top < a.bottom) return "the reason shares the buttons' row";
      if (Math.abs(r.top + r.height / 2 - (d.top + d.height / 2)) > 1) return 'Deny stands on a row of its own';
      const right = card.querySelector('[data-card-reason-row]')?.parentElement?.getBoundingClientRect().right ?? 0;
      return Math.abs(d.right - right) <= 1 || `Deny ends at ${d.right}, its row at ${right}`;
    });
    await expectTabRows(page, 4);
  }),
  // A plan beside a page: its feedback has a row of its own too, Keep planning at its right.
  'card-plan-narrow': mock('ref,chat-plan,open:decide,split,tabs:git=atlas+browser=localhost:5173', async (page, { resize }) => {
    await resize(1200, 800);
    await page.getByRole('tab', { name: /Sessions/u }).click();
    await settled(page);
    await expectThat(page, 'Keep planning beside the feedback', () => {
      const card = document.querySelector('[data-dock] [data-decision]');
      const keep = card?.querySelector('[data-card-deny]')?.getBoundingClientRect();
      const feedback = card?.querySelector('[data-card-reason]')?.getBoundingClientRect();
      if (!keep || !feedback) return 'no feedback with Keep planning';
      return (
        Math.abs(feedback.top + feedback.height / 2 - (keep.top + keep.height / 2)) <= 1 ||
        'Keep planning stands on a row of its own'
      );
    });
    await expectTabRows(page, 4);
  }),
  'card-answered': mock('ref,open:decide', async (page) => {
    await settled(page);
    await page.locator('[data-card-allow]').click();
    await pause(page, 2400);
  }),
  // A question walked through: the user's own words go with Answer; a skipped one stays out.
  'card-question-own': mock('ref,chat-question,open:decide', async (page) => {
    await settled(page);
    await page.locator('[data-choice="Permission requests"] button').click();
    await page.locator('[data-question-own]').fill('Pre-compact hooks');
    await pause(page);
  }),
  'card-question-next': mock('ref,chat-question,open:decide', async (page) => {
    await settled(page);
    await page.locator('[data-choice="Elicitations"] button').click();
    await page.locator('[data-card-allow]').click();
    await pause(page, 400);
  }),
  // Ctrl+Enter, the hint of Next, also where the keys choose: on the check just chosen.
  'card-question-keys': mock('ref,chat-question,open:decide', async (page) => {
    await settled(page);
    const title = () => page.locator('[data-decision] h2').textContent();
    const first = await title();
    await page.locator('[data-choice="Elicitations"] button').click();
    await pause(page, 200);
    await page.keyboard.press('Control+Enter');
    await pause(page, 400);
    const next = await title();
    if (next === first) throw new Error(`Ctrl+Enter on a chosen check left the question at "${first}"`);
  }),
  'card-question-answered': mock('ref,chat-question,open:decide', async (page) => {
    await settled(page);
    await page.locator('[data-choice="Elicitations"] button').click();
    await page.locator('[data-card-allow]').click();
    await pause(page, 300);
    await page.locator('[data-question-own]').fill('Refuse it and log the field');
    await page.locator('[data-card-allow]').click();
    await pause(page, 2400);
  }),
  // A plan: its mode menu, feedback, and the document a click on it opens.
  'card-plan-mode': mock('ref,chat-plan,open:decide', async (page) => {
    await settled(page);
    await page.locator('[data-plan-mode]').click();
    await pause(page);
  }),
  'card-plan-feedback': mock('ref,chat-plan,open:decide', async (page) => {
    await settled(page);
    await page.locator('[data-card-reason]').fill('Check the Stop hook too');
    await pause(page);
  }),
  // The plan as a page, its card under it to answer: the card does not show the plan's first lines
  // and Open the plan again.
  'plan-document': mock('ref,chat-plan,open:decide', async (page) => {
    await settled(page);
    await page.locator('[data-plan-open]').click();
    await pause(page, 700);
    const card = page.locator('[data-doc="plan"] [data-decision="plan"]');
    await card.waitFor();
    const again = await card.locator('[data-plan-excerpt], [data-plan-open]').count();
    if (again > 0) throw new Error('the card under the plan shows its first lines again');
  }),
  'plan-document-light': mock('ref,chat-plan,open:decide,theme:light', async (page) => {
    await settled(page);
    await page.locator('[data-plan-open]').click();
    await pause(page, 700);
  }),
  'plan-document-approved': mock('plan-approved,open:m2,tabs:doc=m2', (page) => pause(page, 900)),
  // A server's form with its errors, and an address it waits on.
  'card-elicitation-errors': mock('ref,chat-elicitation,open:decide', async (page) => {
    await settled(page);
    await page.locator('[data-card-allow]').click();
    await pause(page);
  }),
  'card-elicitation-url': mock('card-elicitation-stdio,open:m2', (page) => settled(page)),
  // Open hands the address to the link dialog; the card is answered once the user opened it there.
  'card-elicitation-waiting': mock('card-elicitation-stdio,open:m2', async (page) => {
    await settled(page);
    await page.locator('[data-card-allow]').click();
    await page.locator('[data-link-pane]').click();
    // Back from the page to the chat, which waits for the server.
    await page.getByRole('tab', { name: /Review the bridge plugin/u }).click();
    await pause(page, 900);
  }),

  // Cards of the demo world: why they ask, hidden characters, big diffs, folders, subagents, two at
  // once, the Inbox.
  'card-rule': mock('card-rule,open:m2', (page) => settled(page)),
  'card-interaction': mock('card-interaction,open:m2', (page) => settled(page)),
  'card-hidden': mock('card-hidden,open:m2', async (page) => {
    // Opened from the Inbox: the focus lands on Deny.
    await pause(page, 300);
    await openInbox(page);
    await pause(page);
    await page.locator('[data-inbox-row]').first().click();
    await pause(page, 1000);
  }),
  'card-edit': mock('card-edit,open:m2', (page) => settled(page)),
  'card-write': mock('card-write,open:m2', (page) => settled(page)),
  'card-read-scope': mock('card-read,open:m2', (page) => settled(page)),
  'card-write-big': mock('card-write-big,open:m2', async (page) => {
    await settled(page);
    await scrollToTop(page, '[data-decision="permission"]');
  }),
  'card-edit-huge': mock('card-edit-huge,open:m2', async (page) => {
    // The long-task check: nothing on the main thread runs 50 ms or more while the
    // 5000 × 5000 card renders and shows all 10,000 rows.
    await page.evaluate(() => {
      window.__longTasks = [];
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__longTasks.push(Math.round(e.duration));
      }).observe({ type: 'longtask' });
    });
    await settled(page);
    const all = page.locator('[data-decision] [data-diff-show-all]').first();
    if ((await all.count()) > 0) await all.click();
    await pause(page, 2500);
    const tasks = await page.evaluate(() => window.__longTasks);
    console.log(`card-edit-huge: long tasks (ms) ${JSON.stringify(tasks)}`);
  }),
  'card-folder': mock('card-folder,open:m2', async (page) => {
    await settled(page);
    await page.locator('[data-always]').click();
    await pause(page);
  }),
  'card-subagent': mock('card-subagent,open:m2', (page) => settled(page)),
  'card-stack': mock('card-permission,card-question,open:m2', async (page) => {
    await settled(page);
    await page.getByRole('button', { name: 'Next request' }).click();
    await pause(page, 400);
  }),
  'cards-closed': mock('cards-closed,open:m2', (page) => pause(page, 600)),
  'card-session-ended': mock('card-session-ended,open:m2', (page) => pause(page, 600)),
  'inbox-cards': mock('card-permission', async (page) => {
    await pause(page, 300);
    await openInbox(page);
    await pause(page);
  }),
  'inbox-open-card': mock('card-elicitation', async (page) => {
    await openInbox(page);
    await pause(page);
    await page.locator('[data-inbox-row]').filter({ hasText: 'issue-tracker' }).first().click();
    await pause(page, 1200);
  }),
  'policy-card': mock('policy,card-permission,open:m2', (page) => settled(page)),

  // The trust gate: what the folder runs, and Trust after its settle time.
  'trust-dialog': mock('trust', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-dialog-light': mock('trust,theme:light', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-changed': mock('trust-changed', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-empty': mock('trust-empty', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-blocking': mock('trust-blocking', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-extensions': mock('trust-extensions', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-extensions-cli': mock('trust-extensions', async (page) => {
    await startFromHome(page, 'Add a Usage pane', 900);
    await scrollToTop(page, '[data-trust-section="cliTrust"]');
  }),
  // A send in a chat whose resume loads mods from its own mods folder.
  'trust-mods': mock('trust,trust-mods,open:m3', async (page) => {
    await typeInComposer(page, 'Continue');
    await pause(page, 400);
    await scrollToTop(page, '[data-trust-group="sessionMod"]');
  }),
  'trust-accepted': mock('trust', async (page) => {
    await startFromHome(page, 'Add a Usage pane', 900);
    await page.getByRole('button', { name: 'Trust', exact: true }).click();
    await pause(page, 1800);
  }),

  // Refusals: one line, at most one action
  'refusal-cli': mock('refusal-cli,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-gate': mock('refusal-gate,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-identity': mock('refusal-identity,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-bridge': mock('refusal-bridge,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-signin': mock('refusal-signin,open:m3', (page) => typeInComposer(page, 'Continue')),
  'home-refusal': mock('refusal-signin', (page) => startFromHome(page, 'Add a Usage pane', 700)),

  // The profile cap: idle chats of the same account to stop, or none; a chat
  // whose account signed in as someone else.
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
  'policy-blocked': mock('policy-blocked,open:m3', (page) => typeInComposer(page, 'Continue')),
};
