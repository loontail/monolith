// Scenes of the Inbox: the page as
// the reference draws it (`inbox`), its states (empty, loading, error), "Stop all" and what it ends,
// the keys, a row of an agent, and the mark of a chat whose agents work after its turn. The walks fail
// the run when the Inbox does not do what it must.

import { mock, openInbox as openWhole, openPanel, pause, ref } from './lib.mjs';

// ---- What the page measures, as the reference does ----

const PAGE = '[data-inbox]';
const SIZES = {
  "the Inbox's title": { at: `${PAGE} h1`, h: 26 },
  "a group's label": {
    at: `${PAGE} [data-inbox-group="needsYou"] > :first-child`,
    h: 30,
  },
  'the column': {
    at: `${PAGE} [data-inbox-group="needsYou"] [data-card]`,
    w: 720,
    radius: 8,
  },
  // Its mark 14 px in (under glass the card has no border: the row's padding takes the pixel), its
  // words 10 past the mark, at 40; two lines of 20 and 18.
  'a chat that waits': {
    at: `${PAGE} [data-inbox-row="decide"]`,
    h: 56,
    pad: '9px 14px',
  },
  'its account': {
    at: `${PAGE} [data-inbox-row="decide"] [data-identity]`,
    w: 20,
    h: 20,
    // A circle.
    radius: 10,
  },
  'a chat that works': {
    at: `${PAGE} [data-inbox-run="working"]`,
    h: 56,
    pad: '9px 14px',
  },
  // Its mark on the words of the chat it hangs off.
  'an agent of it': {
    at: `${PAGE} [data-inbox-agent="ref_trace"]`,
    h: 34,
    pad: '0px 14px 0px 40px',
  },
  'the line to its agents': {
    at: `${PAGE} [data-inbox-agent="ref_trace"] .corner`,
    of: `${PAGE} [data-inbox-agent="ref_trace"]`,
    // From under the chat's mark to 3 px before its own mark's ring.
    w: 18,
    x: 21,
  },
  'Stop all': { at: `${PAGE} [data-inbox-stop-all]`, h: 26, radius: 8 },
};

const LIST = 'ref,open:working,tabs:git=atlas+inbox';

/** A scene in Dusk and in Fog (`-light`). */
const both = (name, flags, run = (page) => pause(page, 900)) => ({
  [name]: mock(flags, run),
  [`${name}-light`]: mock(`${flags},theme:light`, run),
});

const fail = (what) => {
  throw new Error(what);
};

const texts = (page, selector) =>
  page.locator(selector).evaluateAll((all) => all.map((el) => el.textContent.replace(/\s+/gu, ' ').trim()));

/** The whole Inbox, from the side bar's (a world whose lists may not come). */
const openInbox = async (page) => {
  await pause(page, 600);
  await openWhole(page);
  await pause(page, 500);
};

/** Each group's words, in order, as one line. */
const groupText = async (page, group) =>
  (await texts(page, `${PAGE} [data-inbox-group="${group}"] [data-card]`)).join(' ');

export const scenes = {
  ...ref('inbox', { sizes: SIZES }),

  // The world of the picture: two chats wait, three work in three projects. One row per waiting
  // chat, as many as the side bar's number and the taskbar's.
  ...both('inbox-list', LIST, async (page) => {
    await pause(page, 900);
    const waiting = await texts(page, `${PAGE} [data-inbox-row]`);
    const want = ['Run cargo test -p bridge?', 'Two questions about currency'];
    for (const [i, line] of want.entries())
      if (!waiting[i]?.startsWith(line))
        fail(`row ${i + 1} of Needs you reads "${waiting[i]}", not "${line}"`);
    const badge = await page.locator('[data-side-row="inbox"]').getAttribute('aria-label');
    if (badge !== `Inbox, ${waiting.length} chats need you`)
      fail(`the side bar says "${badge}" with ${waiting.length} rows`);
    const told = await page.evaluate(() => window.__monolithDevAttention?.state?.needsYou);
    if (told !== waiting.length) fail(`the taskbar was told ${told}, the Inbox has ${waiting.length}`);
    const running = await page
      .locator(`${PAGE} [data-inbox-run]`)
      .evaluateAll((all) => all.map((el) => el.getAttribute('data-inbox-run')));
    if (running.join() !== 'working,tray,audit')
      fail(`Running lists ${running.join(', ')}, not the three working chats in the side bar's order`);
    const agents = await page
      .locator(`${PAGE} [data-inbox-agent]`)
      .evaluateAll((all) => all.map((el) => el.getAttribute('data-inbox-agent')));
    if (agents.join() !== 'ref_trace,ref_callers')
      fail(`the agents of the working chat are ${agents.join(', ')}, not its two at the top level`);
    // Hovered, the command's line says all of it.
    const whole = await page
      .locator(`${PAGE} [data-inbox-row="decide"] [data-tip-lines]`)
      .first()
      .getAttribute('data-tip');
    if (whole !== 'Run cargo test -p bridge -- --nocapture?')
      fail(`the tooltip of the command reads "${whole}"`);
  }),

  // Nothing waits and nothing works: each group says so in one row, without "Stop all".
  ...both('inbox-empty', 'tabs:inbox', async (page) => {
    await pause(page, 900);
    if ((await groupText(page, 'needsYou')) !== 'No chat needs you') fail('Needs you is not empty');
    if ((await groupText(page, 'running')) !== 'Nothing is running') fail('Running is not empty');
    if ((await page.locator(`${PAGE} [data-inbox-stop-all]`).count()) !== 0)
      fail('Stop all stands over nothing');
  }),

  // The chats are read again after they did not load (while the window itself loads there is no tab):
  // both groups say "Loading…" until they come, nothing else spins, and the focus of
  // Try again stays in the Inbox, on what the first group says.
  ...both('inbox-loading', 'lists-locked,reread-slow', async (page) => {
    await openInbox(page);
    await page.locator(PAGE).getByRole('button', { name: 'Try again' }).focus();
    await page.keyboard.press('Enter');
    await pause(page, 400);
    for (const group of ['needsYou', 'running'])
      if ((await groupText(page, group)) !== 'Loading…') fail(`${group} does not say the chats load`);
    if ((await page.locator(`${PAGE} [data-inbox-group] > :first-child .spinner`).count()) !== 0)
      fail('a label spins beside the rows that load');
    if ((await page.locator(`${PAGE} [role="status"]`).count()) !== 1) fail('"Loading…" is told twice');
    const at = await page.evaluate(() =>
      document.activeElement?.closest('[data-inbox-group]')?.getAttribute('data-inbox-group'),
    );
    if (at !== 'needsYou') fail(`the focus of Try again went to ${at ?? 'the page'}`);
  }),

  // The chats did not load: each group says so, once to a screen reader, with one Try again.
  ...both('inbox-error', 'lists-locked', async (page) => {
    await openInbox(page);
    for (const group of ['needsYou', 'running'])
      if (!(await groupText(page, group)).startsWith('The chats did not load'))
        fail(`${group} does not say the chats did not load`);
    if ((await page.locator(PAGE).getByRole('button', { name: 'Try again' }).count()) !== 1)
      fail('there is not one Try again');
    if ((await page.locator(`${PAGE} [role="alert"]`).count()) !== 1) fail('the failure is told twice');
  }),

  // Try again by the keyboard, and the chats come: the window keeps its Inbox, and the focus is on
  // its first row.
  'inbox-read-again': mock('ref,lists-locked', async (page) => {
    await openInbox(page);
    await page.evaluate(() => {
      window.__inboxBefore = document.querySelector('[data-inbox]');
    });
    await page.locator(PAGE).getByRole('button', { name: 'Try again' }).focus();
    await page.keyboard.press('Enter');
    await page.locator(`${PAGE} [data-inbox-row]`).first().waitFor({ timeout: 5000 });
    await pause(page, 300);
    const kept = await page.evaluate(() => window.__inboxBefore?.isConnected === true);
    if (!kept) fail('the Inbox was built anew when the chats came');
    const at = await page.evaluate(() => document.activeElement?.getAttribute('data-inbox-row'));
    if (at !== 'decide') fail(`the focus is on ${at ?? 'no row'}, not on the first row`);
  }),

  // "Stop all": the question lists each turn and each agent with its project; nothing is written
  // before the click.
  ...both('inbox-stop-all', LIST, async (page) => {
    await pause(page, 900);
    await page.locator(`${PAGE} [data-inbox-stop-all]`).click();
    await page.locator('[data-stop-all]').waitFor();
    const rows = await texts(page, '[data-stop-all-rows] > *');
    for (const want of [
      'Map the session runtimeatlas',
      'Trace how a session startsatlas',
      'Check resize callersatlas',
      'Port the tray menuloontail-launcher',
      'Nightly auditbilling-api',
    ])
      if (!rows.some((row) => row.replace(/\s+/gu, '') === want.replace(/\s+/gu, '')))
        fail(`the question does not list ${want}: ${rows.join(' | ')}`);
    if (rows.some((row) => row.includes('npm run dev') || row.includes('Start the dev server')))
      fail('the question lists the dev server');
    await pause(page, 400);
  }),

  // A group's label starts at its card's edge, and the words of its Stop all end there.
  'inbox-head-even': mock(LIST, async (page) => {
    await pause(page, 900);
    const group = `${PAGE} [data-inbox-group="running"]`;
    const ends = await page.locator(group).evaluate((section) => {
      const card = section.querySelector(':scope > [data-card]').getBoundingClientRect();
      const words = (el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect();
      };
      const label = words(section.querySelector(':scope > :first-child > *'));
      const stop = words(section.querySelector('[data-inbox-stop-all]'));
      return [Math.round(label.left - card.left), Math.round(card.right - stop.right)];
    });
    if (ends[0] !== 0 || ends[1] !== 0) fail(`the label and Stop all stand ${ends.join(' and ')} px from the edges`);
  }),

  // On the click every listed turn and agent ends; the dev server and the schedule run on.
  'inbox-stop-all-done': mock(LIST, async (page, { shot }) => {
    await pause(page, 900);
    await page.locator(`${PAGE} [data-inbox-stop-all]`).click();
    await page.locator('[data-stop-all-confirm]').click();
    await pause(page, 150);
    await shot('inbox-stop-all-done-1-stopping');
    await page.locator('[data-stop-all]').waitFor({ state: 'detached' });
    await pause(page, 1200);
    if ((await groupText(page, 'running')) !== 'Nothing is running')
      fail(`something still works after Stop all: ${await groupText(page, 'running')}`);
    // Stop all went with what it stopped; the focus stayed in the Inbox, on a row.
    const focused = await page.evaluate(
      () =>
        document.activeElement?.matches(
          '[data-inbox] :is([data-inbox-row], [data-inbox-run], [data-inbox-agent], [data-inbox-chat])',
        ) === true,
    );
    if (!focused) fail('the focus left the Inbox with Stop all');
    await page.locator('[data-chat-row="working"]').click();
    await pause(page, 500);
    await openPanel(page, 'agents');
    const panel = '[data-panel="agents"]';
    if (
      (await page.locator(`${panel} [data-agents-group="commands"] [data-agent-row="ref_dev"]`).count()) !==
      1
    )
      fail('Stop all took the dev server');
    if ((await page.locator(`${panel} [data-agent-row="cron:check-the-build"]`).count()) !== 1)
      fail('Stop all took the schedule');
  }),

  // Up and Down move along every row, waiting, working and agents; Enter opens one.
  'inbox-keys': mock(LIST, async (page) => {
    await pause(page, 900);
    await page.locator(`${PAGE} [data-inbox-row="invoice"]`).focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    const at = await page.evaluate(() => document.activeElement?.getAttribute('data-inbox-agent'));
    if (at !== 'ref_trace') fail(`Down twice from the last waiting chat is on ${at}, not on its first agent`);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await pause(page, 600);
    if ((await page.locator("[data-tab-kind='inbox']").count()) !== 0)
      fail('the Inbox stays after a row opened');
    const shown = await page
      .locator('[data-center-view="chat"]:not([inert]) section[aria-label]')
      .getAttribute('aria-label');
    if (!shown?.includes('Map the session runtime')) fail(`Enter opened ${shown}`);
  }),

  // A row of an agent opens its chat with that agent in the Agents panel.
  'inbox-agent': mock(LIST, async (page) => {
    await pause(page, 900);
    await page.locator(`${PAGE} [data-inbox-agent="ref_callers"]`).click();
    await page.locator('[data-panel="agents"] [data-agent-view="ref_callers"]').waitFor({ timeout: 5000 });
    await pause(page, 300);
  }),

  // A chat whose turn has ended while its agent works: it spins in the side bar, its tab and the
  // Inbox, with the agent under it.
  'inbox-idle-agent': mock('demo,bg-agent,bg-long,open:m1', async (page) => {
    // Its turn is over by then.
    await pause(page, 3000);
    if ((await page.locator('[data-chat-row="m1"] [data-chat-status="working"]').count()) !== 1)
      fail('the chat does not spin in the side bar');
    if ((await page.locator('[data-tab-kind="chat"][data-tab-mark="working"]').count()) !== 1)
      fail("the chat's tab does not spin");
    await openWhole(page);
    await pause(page, 500);
    if ((await page.locator(`${PAGE} [data-inbox-run="m1"]`).count()) !== 1)
      fail('the chat is not under Running');
    if ((await page.locator(`${PAGE} [data-inbox-agent]`).count()) !== 1) fail('its agent is not under it');
  }),
};
