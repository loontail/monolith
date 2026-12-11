// Scenes of Settings, Tools: as the reference draws
// it, every state of the page and of a row, Remove, the question before the user's own setup, and Add
// with each of its kinds.

import { checked, expectQuestionStays, expectSafeFocus, mock, pause, ref, same } from './lib.mjs';

const page_ = '[data-settings-page]';
const row = (id) => `[data-tool-row="${id}"]`;
const ADD = '[data-tools-add-dialog]';
const ASKS = '[role="alertdialog"]';

/** As after a click: the focus has no ring. */
const byPointer = async (page) => {
  await page.locator(`${page_} h3`).first().click();
  await pause(page, 150);
};
/** A row's menu, open. */
const menuOf = async (page, id) => {
  await page.locator(`${row(id)} [aria-haspopup="menu"]`).click();
  await pause(page, 250);
};
/** A paste into a field, as the clipboard gives it. */
const paste = (page, at, text) =>
  page.locator(at).evaluate((el, words) => {
    const data = new DataTransfer();
    data.setData('text/plain', words);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
/** The Add dialog on one of its kinds. */
const add = async (page, kind) => {
  await page.locator('[data-tools-add]').click();
  await page.locator(ADD).waitFor();
  if (kind) await page.locator(ADD).getByRole('radio', { name: kind, exact: true }).click();
  await pause(page, 400);
};

const SIZES = {
  'settings-window': { w: 1040, h: 720, radius: 22 },
  // Its words 14 px in; its menu button, 24 and 6 round, 8 from the card's edge as from the row's
  // top and foot.
  'tool-row': {
    at: `${page_} [data-tool-row]`,
    w: 748,
    h: 40,
    lines: true,
    pad: '4px 8px 4px 14px',
  },
  'a tools card': { at: `${page_} [data-card]`, w: 748, radius: 8 },
  'the account': { at: `${page_} [data-account-select]`, h: 26, radius: 8 },
  'the add button': { at: '[data-tools-add]', h: 32 },
  'the page head': { at: `${page_} [data-page-head]`, h: 32 },
  'a menu button': {
    at: `${page_} [data-tool-row] [aria-haspopup="menu"]`,
    w: 24,
    h: 24,
    radius: 6,
  },
  'a switch': { at: `${page_} [data-tool-switch]`, w: 34, h: 20 },
};

/** The page on the account that was adopted from the user's own login (the demo's accounts). */
const OWN = 'demo,accounts,acc-own-setup,open:m1,settings:tools';
const onOwnSetup = async (page) => {
  await page.locator(row('server:browser')).waitFor();
  await page.locator('[data-account-select]').click();
  await page.getByRole('menuitemradio').first().click();
  await page.locator(row('server:browser')).waitFor();
  await pause(page, 300);
};

/** A scene over the page in the reference's window, in both themes. */
const both = (name, flags = '', run = async () => {}, wait = row('server:browser')) => {
  const at = (theme) =>
    mock(
      `ref,open:working,tabs:git=atlas+chat,panel:agents,settings:tools${flags}${theme}`,
      async (page, tools) => {
        await page.locator(page_).waitFor();
        if (wait) await page.locator(wait).first().waitFor();
        await pause(page, 400);
        await run(page, tools);
      },
    );
  return { [name]: at(''), [`${name}-light`]: at(',theme:light') };
};

export const scenes = {
  ...ref('stools', {
    run: async (page) => {
      await page.locator(row('hook:format')).waitFor();
      await byPointer(page);
    },
    sizes: SIZES,
  }),

  // The states of the page: read for ever, not read, a file that is not JSON, servers never seen.
  ...both('stools-loading', ',stools-slow', async () => {}, '[data-state-view="loading"]'),
  ...both('stools-error', ',stools-refused', async () => {}, '[data-tools-error]'),
  ...both('stools-problem', ',stools-problem', async () => {}, '[data-file-problem]'),
  ...both('stools-unchecked', ',stools-unchecked', async () => {}, '[data-tools-unchecked]'),
  ...both(
    'stools-checking',
    ',stools-unchecked',
    async (page) => {
      await page.locator('[data-tools-check]').click();
      await pause(page, 300);
    },
    '[data-tools-unchecked]',
  ),
  ...both('stools-none', ',tools-none', async () => {}, '[data-tools-group] [data-state-view="empty"]'),

  // Rows without a switch or a menu keep their columns and their height.
  ...both('stools-locked', ',stools-locked', async () => {}, row('server:org-search')),

  // A row: its menu, a switch that failed and its Try again, Remove.
  ...both('stools-menu', '', (page) => menuOf(page, 'plugin:issue-kit')),
  ...both('stools-switch-failed', ',stools-set-fails', async (page) => {
    await page.locator(`[data-tool-switch="skill:pdf"]`).click();
    await pause(page, 500);
  }),
  ...both('stools-remove', '', async (page) => {
    await menuOf(page, 'skill:deploy');
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    await page.locator(ASKS).waitFor();
    await pause(page, 300);
  }),
  ...both('stools-remove-plugin', '', async (page) => {
    await menuOf(page, 'plugin:issue-kit');
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    await page.locator(ASKS).waitFor();
    await pause(page, 300);
  }),
  ...both('stools-options', '', async (page) => {
    await menuOf(page, 'plugin:issue-kit');
    await page.getByRole('menuitem', { name: 'Options' }).click();
    await page.locator('[data-tools-options]').waitFor();
    await pause(page, 500);
  }),

  // The user's own setup: asked once, a double-click does not answer, the focus on the safe button.
  'stools-own-setup': mock(OWN, async (page) => {
    await onOwnSetup(page);
    await page.locator('[data-tool-switch="skill:pdf"]').click();
    await page.locator(ASKS).waitFor();
    await pause(page, 900);
  }),
  'stools-own-setup-light': mock(`${OWN},theme:light`, async (page) => {
    await onOwnSetup(page);
    await page.locator('[data-tool-switch="skill:pdf"]').click();
    await page.locator(ASKS).waitFor();
    await pause(page, 900);
  }),
  'stools-own-setup-double-click': mock(OWN, async (page) => {
    await onOwnSetup(page);
    await expectQuestionStays(page, '[data-tool-switch="skill:pdf"]', ASKS);
  }),
  'stools-own-setup-focus': mock(OWN, async (page) => {
    await onOwnSetup(page);
    await expectSafeFocus(page, '[data-tool-switch="skill:pdf"]', ASKS);
  }),

  // Add, MCP server: the field; a pasted command; typed words; by hand; the plan; the first search;
  // its results; what is not sent to a registry.
  ...both('stools-add-server', '', (page) => add(page)),
  ...both('stools-add-server-paste', '', async (page) => {
    await add(page);
    await paste(page, '[data-tools-find] input', 'npx -y @example/tracker-mcp@2.0.1');
    await page.locator('[data-tools-server-form]').waitFor();
    await pause(page, 300);
  }),
  ...both('stools-add-server-typed', '', async (page) => {
    await add(page);
    // Key by key: the field stays, with the focus.
    await page.locator('[data-tools-find] input').pressSequentially('python tools', { delay: 20 });
    await page.locator('[data-tools-search]').waitFor();
    await pause(page, 300);
  }),
  ...both('stools-add-server-not-words', '', async (page) => {
    await add(page);
    await page.locator('[data-tools-find] input').fill('tracker --token abc');
    await page.keyboard.press('Enter');
    await page.locator('[data-tools-not-words]').waitFor();
    await pause(page, 300);
  }),
  ...both('stools-add-server-by-hand', '', async (page) => {
    await add(page);
    await page.locator('[data-tools-by-hand]').click();
    await page.locator('[data-tools-server-form]').waitFor();
    await pause(page, 300);
  }),
  ...both('stools-add-server-review', '', async (page) => {
    await add(page);
    await page.locator('[data-tools-find] input').fill('https://mcp.tracker.example.invalid/mcp');
    await page.keyboard.press('Enter');
    await page.locator('[data-tools-server-form]').waitFor();
    await page.locator('[data-tools-review]').click();
    await page.locator('[data-tools-mcp-plan]').waitFor();
    // Longer than the dialog's settle time: the Add button is armed.
    await pause(page, 800);
  }),
  // The server added asks for its sign-in: its dialog, while the browser is on its way.
  ...both('stools-server-sign-in', '', async (page) => {
    await add(page);
    await page.locator('[data-tools-find] input').fill('https://mcp.tracker.example.invalid/mcp');
    await page.keyboard.press('Enter');
    await page.locator('[data-tools-server-form]').waitFor();
    await page.locator('[data-tools-review]').click();
    await page.locator('[data-tools-mcp-plan]').waitFor();
    await pause(page, 800);
    await page.locator('[data-tools-server-add]').click();
    await page.locator('[data-tools-added-sign-in]').click();
    await page.locator('[data-tools-sign-in]').waitFor();
    await pause(page, 600);
  }),
  // A plugin's Update: what it runs, before it runs.
  ...both('stools-update', '', async (page) => {
    await menuOf(page, 'plugin:issue-kit');
    await page.getByRole('menuitem', { name: 'Update' }).click();
    await page.locator('[data-tools-update]').waitFor();
    await pause(page, 800);
  }),
  // The first registry that is on lists its servers as the dialog opens.
  ...both('stools-add-server-list', '', async (page) => {
    await add(page);
    await page.locator('[data-tools-entry]').first().waitFor();
    await pause(page, 300);
  }),
  ...both('stools-add-server-results', '', async (page) => {
    await add(page);
    await page.locator('[data-tools-entry]').first().waitFor();
    await page.locator('[data-tools-find] input').fill('weather');
    await page.keyboard.press('Enter');
    await page.locator('[data-tools-entry]').first().waitFor();
    await pause(page, 300);
  }),

  // The dialog is centred as it opens, then keeps its top: the segments stay under the pointer as
  // the kind changes, and the field under the caret as the first list and a search's results come.
  'stools-add-steady': checked(
    'stools-add-steady',
    'ref,open:working,tabs:git=atlas+chat,panel:agents,settings:tools',
    async (page) => {
      await page.locator(row('server:browser')).waitFor();
      await add(page);
      const top = (at) => page.locator(at).evaluate((el) => Math.round(el.getBoundingClientRect().top));
      const segments = `${ADD} [role="radiogroup"]`;
      const field = '[data-tools-find] input';
      const at = await top(segments);
      // The kinds share the dialog's width: their well ends where the dialog's words end.
      const ends = await page.locator(segments).evaluate((el) => {
        const dialog = el.closest('[role="dialog"]');
        const room = dialog.getBoundingClientRect().right - parseFloat(getComputedStyle(dialog).paddingRight);
        return Math.round(room - el.getBoundingClientRect().right);
      });
      same('the room after the kinds', ends, 0);
      for (const kind of ['Skill', 'Plugin', 'Hook', 'MCP server']) {
        await page.locator(ADD).getByRole('radio', { name: kind, exact: true }).click();
        await pause(page, 400);
        same(`the segments on ${kind}`, await top(segments), at);
      }
      const fieldAt = await top(field);
      await page.locator('[data-tools-entry]').first().waitFor();
      await pause(page, 300);
      same('the field with the first list', await top(field), fieldAt);
      await page.locator(field).fill('weather');
      await page.keyboard.press('Enter');
      await page.locator('[data-tools-entry]').first().waitFor();
      await pause(page, 300);
      same('the field with the results', await top(field), fieldAt);
      same('the segments with the results', await top(segments), at);
    },
  ),

  // Add, Skill and Hook: their forms.
  ...both('stools-add-skill', '', async (page) => {
    await add(page, 'Skill');
    await page.locator('[data-tools-skill-form] input').first().fill('changelog');
    await pause(page, 200);
  }),
  ...both('stools-add-hook', '', (page) => add(page, 'Hook')),

  // Add, Plugin: the marketplaces' plugins, a pick's plan, a declared command shown before it runs.
  ...both('stools-add-plugin', '', async (page) => {
    await add(page, 'Plugin');
    await page.locator('[data-tools-plugin]').first().waitFor();
    await pause(page, 200);
  }),
  ...both('stools-add-plugin-review', '', async (page) => {
    await add(page, 'Plugin');
    await page.locator('[data-tools-plugin="lint-kit@acme-tools"]').click();
    await page.locator('[data-tools-plugin-run]').waitFor();
    await pause(page, 800);
  }),
  ...both('stools-add-plugin-command', '', async (page) => {
    await add(page, 'Plugin');
    await page.locator('[data-tools-plugin="deploy-helper@acme-tools"]').click();
    await pause(page, 800);
    await page.locator('[data-tools-plugin-run]').click();
    await page.locator('[data-tools-shown]').waitFor();
    await pause(page, 800);
  }),
  ...both('stools-add-plugin-none', ',stools-no-markets', async (page) => {
    await add(page, 'Plugin');
    await page.locator('[data-tools-official]').waitFor();
    await pause(page, 200);
  }),
};
