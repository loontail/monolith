// Scenes of the extension library of an account: plugins, marketplaces, MCP servers and registries
// (docs/design/extensions.md).

import {
  expectQuestionStays,
  expectSafeFocus,
  fillEntry,
  loadLibrary,
  mock,
  openLibrary,
  openRegistries,
  openServers,
  pause,
  reviewEntry,
  searchRegistry,
} from './lib.mjs';

export const scenes = {
  // W4-12: Settings › Language servers, a download in progress, and the first-open prompt.
  // W4-06 (docs/design/extensions.md "Library"): an account's library. Opened; loaded; the
  // review of an install; the declared command; done; options; the own-setup question; tabs.
  'library-open': mock('demo,library', (page) => openLibrary(page)),
  'library-loaded': mock('demo,library', (page) => loadLibrary(page)),
  'library-search': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.getByLabel('Search plugins').fill('review');
    await pause(page, 300);
  }),
  'library-install': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-install="lint-rules@acme-tools"]').click();
    await pause(page, 500);
  }),
  'library-command': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-install="deploy-helper@acme-tools"]').click();
    await page.locator('[data-library-run]').click();
    await pause(page, 700);
  }),
  'library-command-hostile': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-install="trojan@hostile-market"]').click();
    await page.locator('[data-library-run]').click();
    await pause(page, 700);
  }),
  'library-done': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-install="formatter@acme-tools"]').click();
    await page.locator('[data-library-run]').click();
    await pause(page, 700);
  }),
  'library-options': mock('demo,library', async (page) => {
    await scenes['library-done'].run(page);
    await page.locator('[data-configure-now]').click();
    await pause(page, 500);
  }),
  'library-own-setup': mock('demo,accounts,library', async (page) => {
    await openLibrary(page, 'Claude Code (existing)');
    await page.locator('[data-library-load]').click();
    await pause(page, 500);
    await page.locator('[data-install="lint-rules@acme-tools"]').click();
    await page.locator('[data-library-run]').click();
    await pause(page, 500);
  }),
  'library-own-setup-double-click': mock('demo,accounts,library', async (page) => {
    await openLibrary(page, 'Claude Code (existing)');
    await page.locator('[data-library-load]').click();
    await pause(page, 500);
    await page.locator('[data-install="lint-rules@acme-tools"]').click();
    await expectQuestionStays(page, '[data-library-run]', '[data-library-dialog="ownSetup"]');
  }),
  'library-own-setup-focus': mock('demo,accounts,library', async (page) => {
    await openLibrary(page, 'Claude Code (existing)');
    await page.locator('[data-library-load]').click();
    await pause(page, 500);
    await page.locator('[data-install="lint-rules@acme-tools"]').click();
    await expectSafeFocus(page, '[data-library-run]', '[data-library-dialog="ownSetup"]');
  }),
  'library-options-double-click': mock('demo,accounts,library', async (page) => {
    await openLibrary(page, 'Claude Code (existing)');
    await page.locator('[data-library-load]').click();
    await pause(page, 500);
    await page.locator('[data-library-tab="plugins"]').click();
    await page
      .locator('[data-plugin-row="notes@acme-tools"]')
      .getByRole('button', { name: 'Options' })
      .click();
    await page.locator('[data-option="api_token"] input').fill('not-a-real-value');
    await expectQuestionStays(page, '[data-options-save]', '[data-options-dialog="ownSetup"]');
  }),
  'library-plugins': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-library-tab="plugins"]').click();
    await pause(page, 300);
  }),
  'library-uninstall': mock('demo,library', async (page) => {
    await scenes['library-plugins'].run(page);
    await page.locator('[data-plugin-row="issue-kit@acme-tools"] [aria-label^="Actions"]').click();
    await page.getByRole('menuitem', { name: 'Uninstall' }).click();
    await pause(page, 500);
  }),
  'library-marketplaces': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-library-tab="marketplaces"]').click();
    await pause(page, 300);
  }),
  'library-servers': mock('demo,library', async (page) => {
    await openLibrary(page);
    await page.locator('[data-library-tab="servers"]').click();
    await page.locator('[data-mcp-probe]').click();
    await pause(page, 500);
    await page.locator('[data-mcp-list]').click();
    await pause(page, 500);
  }),
  'library-skills': mock('demo,library', async (page) => {
    await openLibrary(page);
    await page.locator('[data-library-tab="skills"]').click();
    await pause(page, 300);
  }),
  'library-hooks': mock('demo,library', async (page) => {
    await openLibrary(page);
    await page.locator('[data-library-tab="hooks"]').click();
    await pause(page, 300);
  }),
  'library-policy': mock('demo,library,ext-policy', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-library-tab="plugins"]').click();
    await pause(page, 300);
  }),
  'library-changed': mock('demo,library,library-changed', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-library-load]').click();
    await pause(page, 500);
    await page.locator('[data-library-tab="plugins"]').click();
    await pause(page, 300);
  }),

  // W4-07 (docs/design/extensions.md "MCP servers and registries"): the registries off and on;
  // a search; an entry's values; what would run; done; by hand; a removal whose sign-out failed.
  'mcp-registries-off': mock('demo,library', (page) => openRegistries(page)),
  'mcp-registries': mock('demo,library,mcplib', (page) => searchRegistry(page)),
  'mcp-entry': mock('demo,library,mcplib', (page) => fillEntry(page)),
  'mcp-review': mock('demo,library,mcplib', (page) => reviewEntry(page)),
  'mcp-review-container': mock('demo,library,mcplib', async (page) => {
    await searchRegistry(page);
    await page.locator('[data-mcp-entry-add="io.example/database"]').click();
    await page.locator('[data-mcp-input="run:0:host_path"] input').fill('C:/data');
    await page.locator('[data-mcp-input="run:1:dsn"] input').fill('not-a-real-value');
    await page.locator('[data-mcp-review]').click();
    await pause(page, 500);
  }),
  'mcp-done': mock('demo,library,mcplib', async (page) => {
    await reviewEntry(page);
    await page.locator('[data-mcp-run]').click();
    await pause(page, 700);
    await page.locator('[data-mcp-reconnect]').click();
    await pause(page, 400);
  }),
  'mcp-added': mock('demo,library,mcplib', async (page) => {
    await reviewEntry(page);
    await page.locator('[data-mcp-run]').click();
    await pause(page, 700);
    await page.locator('[data-mcp-cancel]').click();
    await page.locator('[data-mcp-back]').click();
    await pause(page, 300);
  }),
  'mcp-by-hand': mock('demo,library,mcplib', async (page) => {
    await openServers(page);
    await page.locator('[data-mcp-add-by-hand]').click();
    await page.locator('[data-mcp-name]').fill('tracker');
    await page.locator('[data-mcp-command]').fill('npx');
    await page.locator('[data-mcp-args]').fill('-y\n@example/tracker@2.0.1');
    await page.locator('[data-mcp-add-row="env"]').click();
    await page.locator('[data-mcp-row-name]').fill('TRACKER_TOKEN');
    await page.locator('[data-mcp-row-value]').fill('not-a-real-value');
    await pause(page, 300);
  }),
  'mcp-literal-secret': mock('demo,library,mcplib', async (page) => {
    await openServers(page);
    await page.locator('[data-library-project]').click();
    await page.locator('[data-overlay="menu"] [role="menuitemradio"]').nth(1).click();
    await pause(page, 400);
    await page.locator('[data-mcp-add-by-hand]').click();
    await page.locator('[data-mcp-kind="remote"]').check();
    await page.locator('[data-mcp-name]').fill('team-docs');
    await page.locator('[data-mcp-url]').fill('https://mcp.docs.example.invalid/mcp');
    await page.locator('[data-mcp-add-row="headers"]').click();
    await page.locator('[data-mcp-row-name]').fill('Authorization');
    await page.locator('[data-mcp-row-value]').fill('Bearer not-a-real-value');
    await page.locator('[data-scope="project"]').check();
    await page.locator('[data-mcp-review]').click();
    await pause(page, 500);
  }),
  'mcp-blocked': mock('demo,library,mcplib,mcplib-blocked', (page) => reviewEntry(page)),
  'mcp-own-setup': mock('demo,accounts,library,mcplib', async (page) => {
    await reviewEntry(page, 'Claude Code (existing)');
    await page.locator('[data-mcp-run]').click();
    await pause(page, 400);
  }),
  'mcp-own-setup-double-click': mock('demo,accounts,library,mcplib', async (page) => {
    await reviewEntry(page, 'Claude Code (existing)');
    await expectQuestionStays(page, '[data-mcp-run]', '[data-mcp-add-dialog="ownSetup"]');
  }),
  'mcp-own-setup-focus': mock('demo,accounts,library,mcplib', async (page) => {
    await reviewEntry(page, 'Claude Code (existing)');
    await expectSafeFocus(page, '[data-mcp-run]', '[data-mcp-add-dialog="ownSetup"]');
  }),
  'mcp-sign-in-double-click': mock('demo,accounts,library,mcplib', async (page) => {
    await openServers(page, 'Claude Code (existing)');
    await page.locator('[data-mcp-probe]').click();
    await pause(page, 500);
    await page.locator('[data-server-sign-in="docs"]').click();
    await expectQuestionStays(page, '[data-mcp-login-run]', '[data-mcp-login="ownSetup"]');
  }),
  'mcp-sign-in': mock('demo,library,mcplib', async (page) => {
    await openServers(page);
    await page.locator('[data-mcp-probe]').click();
    await pause(page, 500);
    await page.locator('[data-server-sign-in="docs"]').click();
    await pause(page, 400);
  }),
  'mcp-remove': mock('demo,library,mcplib,mcplib-signout', async (page) => {
    await openServers(page);
    await page.locator('[data-mcp-probe]').click();
    await pause(page, 500);
    await page.locator('[data-server-remove="docs"]').click();
    await pause(page, 800);
  }),
  'mcp-remove-sign-out-failed': mock('demo,library,mcplib,mcplib-signout', async (page) => {
    await scenes['mcp-remove'].run(page);
    await page.locator('[data-mcp-run]').click();
    await pause(page, 600);
  }),
};
