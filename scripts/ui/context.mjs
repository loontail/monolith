// Scenes of the Context panel (Loaded, Usage, Log) and of the rules in Settings.

import { mock, openSettings, pause, ref, typeInComposer } from './lib.mjs';

/** What the panel must measure (context-tools.md 2.0): its frame, the tabs, a group's label, a row. */
const FRAME = {
  panel: { w: 392, h: 856 },
  'panel-header': { h: 46 },
  'the tabs': { at: '[data-panel="context"] [role="tablist"]', h: 41 },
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
const USAGE = {
  'Compact now': { at: '[data-compact-now]', h: 26 },
  'a bar row': { at: '[data-where]', h: 36, pad: '0px 13px' },
};
const LOG = {
  'the filter': { at: '[data-log-filter] [role="radiogroup"]', h: 22 },
  'a log row': { at: '[data-log-row]', pad: '7px 13px' },
  Copy: { at: '[data-log-copy]', h: 26 },
};

export const scenes = {
  // W3-07: Settings › Permissions (rules from every scope, session grants), under a managed
  // allowManagedPermissionRulesOnly, with skipped settings files and a withheld answer, a refused
  // read, and without a chat.
  permissions: mock('demo,perm-rules,open:m1,settings:permissions', (page) => pause(page, 900)),
  'permissions-filtered': mock('demo,perm-rules,open:m1,settings:permissions', async (page) => {
    await pause(page, 900);
    await page.locator('[data-permissions-filter]').fill('git');
    await pause(page, 300);
  }),
  'permissions-managed': mock('demo,perm-managed,open:m1,settings:permissions', (page) => pause(page, 900)),
  'permissions-errors': mock('demo,perm-errors,open:m1,settings:permissions', (page) => pause(page, 900)),
  'permissions-refused': mock('demo,perm-refuse,open:m1,settings:permissions', (page) => pause(page, 900)),
  'permissions-settings-none': mock('empty', async (page) => {
    await openSettings(page, 'Permissions');
    await pause(page, 300);
  }),
  // CT-1, CT-2: the Context panel (context-tools.md 2.0 to 2.6) against the approved pictures, in
  // both themes, and the states the pictures do not show.
  ...ref('ctx', { sizes: PANEL }),
  ...ref('ctxm', {
    run: async (page) => {
      await page.locator('[data-item="server:issue-tracker"]').click();
      await pause(page, 300);
    },
    sizes: { ...PANEL, ...DETAIL },
  }),
  ...ref('ctxe', {
    run: async (page) => {
      await page.locator('[data-item="server:plugin:ui-kit:design-bridge"]').click();
      await pause(page, 300);
    },
    sizes: { ...PANEL, ...DETAIL },
  }),
  ...ref('ctxu', { sizes: { ...FRAME, ...USAGE } }),
  ...ref('ctxl', { sizes: { ...FRAME, ...LOG } }),
  // A chat with nothing of its own loaded, one before its first message, one whose process ended
  // (what it loaded stays), one that starts.
  'ctx-before': mock('demo,ext,open:m4,panel:context=loaded', (page) => pause(page, 900)),
  'ctx-empty': mock('demo,open:m2,panel:context=loaded', (page) => pause(page, 900)),
  'ctx-stopped': mock('demo,ext,ctx-exited,open:m1,panel:context=loaded', (page) => pause(page, 900)),
  'ctx-starting': mock('demo,ext,ctx-exited,ctx-starting,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 900);
    await page.locator('[data-wake]').click();
    await pause(page, 600);
  }),
  'ctx-no-chat': mock('demo,panel:context', (page) => pause(page, 600)),
  // The demo chat: servers in every state, the files' hooks with a failed run, a detail of each kind.
  'ctx-demo': mock('demo,ext,open:m1,panel:context=loaded', (page) => pause(page, 1200)),
  'ctx-pending': mock('demo,ext,ext-pending,open:m1,panel:context=loaded', (page) => pause(page, 900)),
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
  'ctx-usage': mock('demo,open:m1,panel:context=usage', (page) => pause(page, 900)),
  'ctx-usage-high': mock('demo,usage-high,open:m1,panel:context=usage', (page) => pause(page, 900)),
  'ctx-compact': mock('demo,open:m1,panel:context=usage', async (page) => {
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
      const body = document.querySelector('[data-context-tab]');
      return body ? body.scrollHeight - body.scrollTop - body.clientHeight : -1;
    });
    if (gap < 0 || gap > 24) throw new Error(`the log does not follow the bottom (${gap} px from it)`);
  }),
  // Started without a message (no init before it): what the launch reads told, no endless Reading.
  'ctx-woken': mock('demo,ext,ctx-no-init,open:m4,panel:context=loaded', async (page) => {
    await pause(page, 900);
    await page.locator('[data-wake]').click();
    await page.locator('[data-process]').waitFor({ state: 'detached' });
    await pause(page, 1500);
    if (await page.locator('[data-panel="context"]').getByText('Reading', { exact: true }).count())
      throw new Error('a group still reads');
  }),
  // Claude Code refuses the read of the context: the card says so and offers Try again.
  'ctx-usage-refused': mock('demo,usage-refuse,open:m1,panel:context=usage', async (page) => {
    await pause(page, 900);
    await page.locator('[data-group="where"]').getByRole('button', { name: 'Try again' }).waitFor();
  }),
  'ctx-log-long': mock('demo,ext,ctx-log-long,open:m1,panel:context=log', async (page) => {
    await pause(page, 1500);
    const rows = await page.locator('[data-log-row]').count();
    if (rows !== 2000) throw new Error(`the log keeps ${rows} rows`);
    await page.locator('[data-log-dropped]').waitFor({ state: 'attached' });
  }),
  // Keys only: arrows between the tabs, Tab to a group, Enter folds it, Tab and Enter open a row.
  'ctx-keys': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.getByRole('tab', { name: 'Loaded', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await pause(page, 200);
    if ((await page.locator('[data-context-tab]').getAttribute('data-context-tab')) !== 'log')
      throw new Error('the arrows did not reach Log');
    await page.keyboard.press('Home');
    await pause(page, 200);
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
  }),
};
