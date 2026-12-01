// Scenes of the Context panel: its home (how full, everything in it by size, Needs you, near the
// limit), Loaded, Log and Session.

import { mock, pause, ref, typeInComposer } from './lib.mjs';

/** The panel's frame. */
const PANEL_FRAME = {
  panel: { w: 392, h: 856 },
  'panel-header': { h: 46 },
};
/** What a page must measure: the frame and its "‹"; a group's label, a row. */
const FRAME = {
  ...PANEL_FRAME,
  'the back link': { at: '[data-panel="context"] [data-context-back]', h: 26 },
};
const PANEL = {
  ...FRAME,
  'a row': { at: '[data-panel="context"] [data-item]', h: 38, pad: '0px 13px' },
};
const DETAIL = {
  'a detail': {
    at: '[data-panel="context"] [data-detail]',
    pad: '11px 13px 12px 40px',
  },
  'a button of a detail': {
    at: '[data-panel="context"] [data-detail] [data-server-action]',
    h: 26,
  },
};
/**
 * The home: the header's Compact now, the bar and its mark where it compacts (as high as the bar),
 * a row of the list by size, the foot's buttons.
 */
const USAGE = {
  'Compact now': { at: '[data-compact-now]', h: 26 },
  'the bar': { at: '[data-panel="context"] [data-space-bar] [role="meter"]', h: 10, radius: 5 },
  'the mark where it compacts': { at: '[data-panel="context"] [data-space-tick]', w: 2, h: 10 },
  'a row of the list': { at: '[data-panel="context"] [data-size]', h: 30, pad: '0px 6px' },
  'a button of the foot': { at: '[data-panel="context"] [data-opens]', h: 26 },
};
/** The home with what needs the user: a line of Needs you too. */
const HOME = {
  ...USAGE,
  'a line of Needs you': { at: '[data-panel="context"] [data-attention]', h: 38, pad: '0px 6px' },
};
const LOG = {
  'the filter': { at: '[data-log-filter] [role="radiogroup"]', h: 22 },
  'a log row': { at: '[data-log-row]', pad: '7px 13px' },
  Copy: { at: '[data-log-copy]', h: 26 },
};

/**
 * The reference chat's settings files were read: the hooks have their scripts' names (a slow first
 * load of a dev server answers after the runner's own wait).
 */
const filesRead = async (page) => {
  await page
    .locator('[data-panel="context"]')
    .getByText('check-path.ps1')
    .first()
    .waitFor({ timeout: 15_000 });
  await pause(page, 200);
};

/** The page the Context panel shows. */
const pageOf = (page) => page.locator('[data-context-page]').getAttribute('data-context-page');

export const scenes = {
  // The Context panel against the approved pictures, in
  // both themes, and the states the pictures do not show.
  ...ref('ctx', { run: filesRead, sizes: PANEL }),
  ...ref('ctxm', {
    run: async (page) => {
      await filesRead(page);
      await page.locator('[data-item="server:issue-tracker"]').click();
      await pause(page, 300);
    },
    sizes: { ...PANEL, ...DETAIL },
  }),
  ...ref('ctxe', {
    run: async (page) => {
      await filesRead(page);
      await page.locator('[data-item="server:plugin:ui-kit:design-bridge"]').click();
      await pause(page, 300);
    },
    sizes: { ...PANEL, ...DETAIL },
  }),
  ...ref('ctxu', { sizes: { ...PANEL_FRAME, ...USAGE } }),
  ...ref('ctxl', { run: filesRead, sizes: { ...FRAME, ...LOG } }),
  // A chat with nothing of its own loaded, one before its first message, one whose process ended
  // (what it loaded stays; nothing says it does not run), one that a message starts.
  'ctx-before': mock('demo,ext,open:m4,panel:context=loaded', (page) => pause(page, 900)),
  'ctx-empty': mock('demo,open:m2,panel:context=loaded', (page) => pause(page, 900)),
  'ctx-stopped': mock('demo,ext,ctx-exited,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 900);
    const panel = page.locator('[data-panel="context"]');
    if (await panel.getByText(/not running/u).count())
      throw new Error('the panel says the chat does not run');
    if (await panel.locator('[data-process]').count())
      throw new Error('the panel has a line about the process');
  }),
  'ctx-starting': mock('demo,starting,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 900);
    await page.locator('[data-panel="context"] [data-process]').getByText('Starting').waitFor();
  }),
  'ctx-no-chat': mock('demo,panel:context', (page) => pause(page, 600)),
  // The demo chat: servers in every state, the files' hooks with a failed run, a detail of each kind.
  'ctx-demo': mock('demo,ext,open:m1,panel:context=loaded', (page) => pause(page, 1200)),
  'ctx-pending': mock('demo,ext,ext-pending,open:m1,panel:context=loaded', (page) => pause(page, 900)),
  // A connected server's detail: its state, since when, what it runs, its tools with this
  // conversation's calls, Reconnect and Turn off here.
  'ctx-server': {
    ...mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
      await pause(page, 1200);
      await page.locator('[data-item="server:issue-tracker"]').click();
      await page.locator('[data-detail="server:issue-tracker"] [data-server-action]').first().waitFor();
      await pause(page, 300);
    }),
    sizes: DETAIL,
  },
  'ctx-connected': mock('demo,ext,ext-pending,open:m1,panel:context=loaded', (page) => pause(page, 5800)),
  'ctx-hook': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-item="hook:h-format"]').click();
    await pause(page, 300);
  }),
  'ctx-problem': mock('demo,ext,ctx-problem,open:m1,panel:context=loaded', (page) => pause(page, 1200)),
  'ctx-files-fail': mock('demo,ext,ctx-files-fail,open:m1,panel:context=loaded', (page) => pause(page, 1200)),
  'ctx-plugin': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-group="plugins"] button[aria-expanded]').first().click();
    await page.locator('[data-item="plugin:broken-kit@market"]').click();
    await pause(page, 300);
  }),
  'ctx-skills': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-item="skill:release-notes"]').click();
    await pause(page, 300);
  }),
  // "Turn off here": the row turns off at once and says it applies at the next message.
  'ctx-turn-off': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-item="server:issue-tracker"]').click();
    await page.locator('[data-server-action="turnOffHere"]').click();
    await page
      .locator('[data-kv-row="State"]', {
        hasText: 'Off from the next message',
      })
      .waitFor();
  }),
  'ctx-turn-on': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-item="server:archive"]').click();
    await page.locator('[data-server-action="turnOn"]').click();
    await pause(page, 800);
  }),
  // Sign in, in place: the browser, Cancel, the failure with "In a console", the console.
  'ctx-signin': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-item="server:docs"]').click();
    await page.locator('[data-server-action="signIn"]').click();
    await page.locator('[data-sign-in="browser"]').waitFor();
  }),
  'ctx-signin-done': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-item="server:docs"]').click();
    await page.locator('[data-server-action="signIn"]').click();
    await pause(page, 2800);
  }),
  'ctx-signin-cancel': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-item="server:docs"]').click();
    await page.locator('[data-server-action="signIn"]').click();
    await page.locator('[data-sign-in-cancel]').click();
    await pause(page, 2500);
    if (await page.locator('[data-sign-in]').count()) throw new Error('the sign-in did not end');
  }),
  'ctx-signin-failed': mock('demo,ext,ext-signin-fail,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-item="server:docs"]').click();
    await page.locator('[data-server-action="signIn"]').click();
    await page.locator('[data-sign-in="failed"]').waitFor();
  }),
  'ctx-signin-console': mock('demo,ext,ext-signin-fail,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-item="server:docs"]').click();
    await page.locator('[data-server-action="signIn"]').click();
    await page.locator('[data-sign-in-console]').click();
    await pause(page, 1500);
  }),
  // On the adopted default login the own-setup question comes first, with the focus on Cancel.
  'ctx-own-setup': mock('demo,ext,ext-own-setup,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-item="server:docs"]').click();
    await page.locator('[data-server-action="signIn"]').click();
    await page.getByRole('alertdialog').waitFor();
    await pause(page, 300);
    if (!(await page.evaluate(() => document.activeElement?.hasAttribute('data-safe') ?? false)))
      throw new Error('the focus is not on the safe button');
  }),
  'ctx-compact': mock('demo,open:m1,panel:context', async (page) => {
    await pause(page, 900);
    await page.locator('[data-compact-now]').click();
    await page.locator('[data-compact-focus]').fill('the API decisions');
    await pause(page, 300);
  }),
  'ctx-log': mock('demo,ext,open:m1,panel:context=log', (page) => pause(page, 900)),
  'ctx-log-problems': mock('demo,ext,open:m1,panel:context=log', async (page) => {
    await pause(page, 900);
    await page.getByRole('radio', { name: 'Problems' }).click();
    await pause(page, 300);
  }),
  // Lines that arrive while the Log shows are drawn at once, and it follows the bottom.
  'ctx-log-live': mock('demo,ext,open:m4,panel:context=log', async (page) => {
    await pause(page, 900);
    const before = await page.locator('[data-log-row]').count();
    await typeInComposer(page, 'Run the tests again please');
    await page.waitForFunction((n) => document.querySelectorAll('[data-log-row]').length > n, before, {
      timeout: 15_000,
    });
    const gap = await page.evaluate(() => {
      const body = document.querySelector('[data-context-page]');
      return body ? body.scrollHeight - body.scrollTop - body.clientHeight : -1;
    });
    if (gap < 0 || gap > 24) throw new Error(`the log does not follow the bottom (${gap} px from it)`);
  }),
  // The CLI refuses the read of the context: the home says so and offers Try again.
  'ctx-home-refused': mock('demo,usage-refuse,open:m1,panel:context', async (page) => {
    await pause(page, 900);
    await page.locator('[data-panel="context"]').getByRole('button', { name: 'Try again' }).waitFor();
  }),
  'ctx-log-long': mock('demo,ext,ctx-log-long,open:m1,panel:context=log', async (page) => {
    await pause(page, 1500);
    const rows = await page.locator('[data-log-row]').count();
    if (rows !== 2000) throw new Error(`the log keeps ${rows} rows`);
    await page.locator('[data-log-dropped]').waitFor({ state: 'attached' });
  }),
  // Keys only: Enter on the home's Loaded opens it with the focus on "‹"; Tab to a group, Enter
  // folds it, Tab and Enter open a row; Esc goes back home, to the row that opened Loaded.
  'ctx-keys': mock('demo,ext,open:m1,panel:context', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-opens="loaded"]').focus();
    await page.keyboard.press('Enter');
    await pause(page, 200);
    if ((await pageOf(page)) !== 'loaded') throw new Error('Enter did not open Loaded');
    if (!(await page.evaluate(() => document.activeElement?.hasAttribute('data-context-back') ?? false)))
      throw new Error('the focus is not on the back link');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await pause(page, 200);
    if ((await page.locator('[data-group="mcp"] [data-card]').count()) !== 0)
      throw new Error('Enter did not fold the group');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.locator('[data-detail]').waitFor();
    await pause(page, 200);
    await page.keyboard.press('Escape');
    await pause(page, 200);
    if ((await pageOf(page)) !== 'home') throw new Error('Esc did not go back home');
    if (!(await page.evaluate(() => document.activeElement?.getAttribute('data-opens') === 'loaded')))
      throw new Error('the focus is not on the row that opened Loaded');
  }),
  // The home: how much of the window is used, the bar of three plain parts with where it compacts,
  // everything in it by size, then "Needs you" a line each with its button; Loaded, Log and Session
  // at the bottom. In both themes; near the limit the figure is amber with Compact now… under it.
  'ctx-home': { ...mock('demo,ext,open:m1,panel:context', (page) => pause(page, 1200)), sizes: HOME },
  // Nothing needs the user: the list by size and the foot.
  'ctx-home-calm': { ...mock('demo,open:m1,panel:context', (page) => pause(page, 900)), sizes: USAGE },
  'ctx-home-light': mock('demo,ext,theme:light,open:m1,panel:context', (page) => pause(page, 1200)),
  'ctx-home-low': mock('demo,usage-near,open:m1,panel:context', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-panel="context"] [data-space-compact]').waitFor();
  }),
  'ctx-home-low-light': mock('demo,usage-near,theme:light,open:m1,panel:context', (page) => pause(page, 1200)),
  // A window of 1M: it compacts near the bar's end, the tick as high as the bar and its name ending
  // at it.
  'ctx-home-million': {
    ...mock('demo,usage-million,open:m1,panel:context', async (page) => {
      await pause(page, 1200);
      await page.locator('[data-panel="context"] [data-space-used]').getByText('of 1M used').waitFor();
    }),
    sizes: USAGE,
  },
  // Past where it compacts: it does so with the next message.
  'ctx-home-past':mock('demo,usage-high,open:m1,panel:context', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-panel="context"] [data-space-compact]').waitFor();
  }),
  // A failed hook's Show opens it in Loaded with its detail; a server that needs a sign-in offers
  // it in place.
  'ctx-attention': mock('demo,ext,open:m1,panel:context', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-attention-sign-in]').first().waitFor();
    await page.locator('[data-attention^="hook:"] [data-attention-show]').first().click();
    await page.locator('[data-panel="context"] [data-detail^="hook:"]').waitFor();
    await pause(page, 300);
  }),
  'ctx-session': mock('demo,ext,open:m1,panel:context=session', (page) => pause(page, 900)),
  // The skills' row of the home's list shows Loaded's skills, the focus on their name.
  'ctx-home-skills': mock('demo,ext,open:m1,panel:context', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-panel="context"] [data-size="skills"]').click();
    await page.locator('[data-panel="context"] [data-group="skills"] [data-item]').first().waitFor();
    if ((await pageOf(page)) !== 'loaded') throw new Error('the skills’ row did not open Loaded');
    const on = await page.evaluate(() =>
      document.activeElement?.closest('[data-group]')?.getAttribute('data-group'),
    );
    if (on !== 'skills') throw new Error(`the focus is in ${on}, not on the skills' name`);
    await pause(page, 300);
  }),
};
