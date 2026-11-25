// Scenes of the Context panel: what is loaded, usage, the folders, and the rules in Settings.

import { mock, openSettings, pause } from './lib.mjs';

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
  // W3-02a: the Extensions tab (servers in several states, plugins with a load error,
  // skills, agents), pending servers before the 5 s follow-up, a policy-restricted server,
  // a server's details, the sign-in in the browser and in the console.
  'ext-tab': mock('demo,ext,open:m1,panel:context=loaded', (page) => pause(page, 1200)),
  'ext-tab-pending': mock('demo,ext,ext-pending,open:m1,panel:context=loaded', (page) => pause(page, 900)),
  'ext-tab-connected': mock('demo,ext,ext-pending,open:m1,panel:context=loaded', (page) => pause(page, 5800)),
  'ext-tab-policy': mock('demo,ext,ext-policy,open:m1,panel:context=loaded', (page) => pause(page, 1200)),
  'ext-tab-details': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-server="issue-tracker"] [data-server-details-toggle]').click();
    await pause(page, 300);
  }),
  'ext-tab-lists': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-extensions-group="skills"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'ext-signin': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-server="docs"] [data-server-action="signIn"]').click();
    await pause(page, 700);
  }),
  'ext-signin-done': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-server="docs"] [data-server-action="signIn"]').click();
    await pause(page, 2800);
  }),

  // W4-07: a chat on the adopted default login asks once more before its MCP sign-in (D5).
  'ext-signin-own-setup': mock('demo,ext,ext-own-setup,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1500);
    const button = page.locator('[data-server="docs"] [data-server-action="signIn"]');
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await page.locator('[data-mcp-sign-in] [data-own-setup-run]').waitFor();
    await pause(page, 1200);
    if (!(await page.locator('[data-mcp-sign-in] [data-own-setup-run]').count()))
      throw new Error('the question did not stay');
  }),

  // The same for a server's switch (D5): the question stays, with the focus on Cancel, and "Change
  // it" turns the server off.
  'ext-toggle-own-setup': mock('demo,ext,ext-own-setup,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1500);
    const button = page.locator('[data-server="issue-tracker"] [data-server-action="turnOff"]');
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.dblclick(x, y);
    const question = page.locator('[data-mcp-toggle-ask] [data-own-setup-run]');
    await question.waitFor();
    await pause(page, 300);
    if (!(await page.evaluate(() => document.activeElement?.hasAttribute('data-safe') ?? false)))
      throw new Error('the focus is not on the safe button');
    await page.mouse.click(x, y);
    await pause(page, 1200);
    if (!(await question.count())) throw new Error('the question did not stay');
    if (await page.locator('[data-server="issue-tracker"][data-off-in-chat]').count())
      throw new Error('the server was turned off before the answer');
  }),
  'ext-toggle-own-setup-done': mock('demo,ext,ext-own-setup,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1500);
    await page.locator('[data-server="issue-tracker"] [data-server-action="turnOff"]').click();
    const question = page.locator('[data-mcp-toggle-ask] [data-own-setup-run]');
    await question.waitFor();
    // "Change it" once it was there to be read (its own click).
    await question.click();
    await page.locator('[data-server="issue-tracker"][data-off-in-chat]').waitFor();
  }),
  'ext-signin-failed': mock('demo,ext,ext-signin-fail,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-server="docs"] [data-server-action="signIn"]').click();
    await pause(page, 2200);
  }),
  'ext-signin-console': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-server="docs"] [data-server-action="signIn"]').click();
    await pause(page, 500);
    await page.locator('[data-mcp-sign-in-console]').click();
    await pause(page, 3000);
  }),

  // W3-02b: per-chat choices (dev mocks): the switches with the installed list, choices that
  // wait for the next start (the pending bar), the restart dialog, a held plugin reload, the
  // organization's policy (no switches).
  'ext-choices': mock('demo,ext,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1400);
    await page.locator('[data-extensions-group="plugins"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'ext-choices-pending': mock('demo,ext,ext-choices,open:m1,panel:context=loaded', (page) =>
    pause(page, 1400),
  ),
  'ext-choices-lists': mock('demo,ext,ext-choices,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1400);
    await page.locator('[data-extensions-group="agents"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'ext-restart': mock('demo,ext,ext-choices,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1400);
    await page.locator('[data-apply-now]').click();
    await pause(page, 500);
  }),
  'ext-held': mock('demo,ext,ext-held,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1400);
    await page.locator('[data-choice-switch="issue-kit@market"]').click();
    await pause(page, 800);
  }),
  'ext-choices-policy': mock('demo,ext,ext-policy,open:m1,panel:context=loaded', async (page) => {
    await pause(page, 1400);
    await page.locator('[data-extensions-group="plugins"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'usage-tab': mock('demo,open:m1,panel:context=usage', (page) => pause(page, 900)),
  'usage-tab-capped': mock('demo,usage-capped,open:m1,panel:context=usage', async (page) => {
    await pause(page, 900);
    await page.locator('[data-usage-tab] [data-effort-line]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'usage-tab-limits-past': mock('demo,usage-past,open:m1,panel:context=usage', async (page) => {
    await pause(page, 900);
    await page.locator('[data-usage-limits]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'usage-tab-limits-none': mock('demo,usage-none,open:m1,panel:context=usage', async (page) => {
    await pause(page, 900);
    await page.locator('[data-usage-limits]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'usage-tab-limits': mock('demo,open:m1,panel:context=usage', async (page) => {
    await pause(page, 900);
    await page.locator('[data-check-plan-usage]').scrollIntoViewIfNeeded();
    await page.locator('[data-check-plan-usage]').click();
    await pause(page, 1000);
  }),
  // The folders a chat was given besides its own.
  'context-folders': mock('folders,open:m2,panel:context', async (page) => {
    await page.locator('[data-panel="context"]').getByRole('tab', { name: 'Folders' }).click();
    await pause(page, 700);
  }),
};
