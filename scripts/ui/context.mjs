// Scenes of the Context panel: its header, which names the page ("Context / Overview") and picks
// one in its menu, its home (how full with Compact now beside it, everything in it by size, Needs
// you, near the limit), Loaded, Log and Session.

import { mock, pause, ref, typeInComposer } from './lib.mjs';

/** The panel's frame; its height is the sheet's, which shell.mjs measures. */
const PANEL_FRAME = {
  panel: { w: 392 },
  'panel-header': { h: 44 },
};
/** The page menu's button in the panel's header. */
const PAGE_MENU = {
  // Under glass the crumb's border is its padding's pixel.
  'the page menu': { at: '[data-panel="context"] [data-context-pages]', h: 26, pad: '0px 7px 0px 10px' },
};
/** What a page of the reference must measure: the frame and the page menu. */
const FRAME = { ...PANEL_FRAME, ...PAGE_MENU };
const PANEL = {
  ...FRAME,
  // A panel's row, 8 px from its edges; the words of a folding card's rows on its label's, 42 px in.
  'a row': { at: '[data-panel="context"] [data-item]', h: 36, pad: '0px 8px 0px 34px' },
};
const DETAIL = {
  'a detail': {
    at: '[data-panel="context"] [data-detail]',
    pad: '11px 8px 12px 34px',
  },
  'a button of a detail': {
    at: '[data-panel="context"] [data-detail] [data-server-action]',
    h: 26,
  },
};
/**
 * The home: the page menu, Compact now beside the figure, the bar and its mark where it compacts (as
 * high as the bar), a row of the list by size.
 */
const USAGE = {
  ...PAGE_MENU,
  'Compact now': { at: '[data-panel="context"] [data-compact-now]', h: 26 },
  'the bar': { at: '[data-panel="context"] [data-space-bar] [role="meter"]', h: 10, radius: 5 },
  'the mark where it compacts': { at: '[data-panel="context"] [data-space-tick]', w: 2, h: 10 },
  // Rows of the panel, 8 px from its edges, 8 of their own.
  'a row of the list': { at: '[data-panel="context"] [data-size]', h: 30, pad: '0px 8px' },
};
/** The home with what needs the user: a line of Needs you too. */
const HOME = {
  ...USAGE,
  'a line of Needs you': { at: '[data-panel="context"] [data-attention]', h: 38, pad: '0px 8px' },
};
const LOG = {
  'the filter': { at: '[data-log-filter] [role="radiogroup"]', h: 22 },
  'a log row': { at: '[data-log-row]', pad: '7px 8px' },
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

/** A chat of a project with a repository: four panel buttons in the frame row. */
const REPO = 'ref,open:done,tabs:git=atlas+chat';

/** The page the Context panel shows. */
const pageOf = (page) => page.locator('[data-context-page]').getAttribute('data-context-page');
/** The page menu's button in the panel's header. */
const pagesButton = (page) => page.locator('[data-panel="context"] [data-context-pages]');
/** A row of the open page menu. */
const pageRow = (page, name) => page.getByRole('menuitemradio', { name, exact: true });

/** Picks a page in the header's menu by the pointer; the header then names it. */
async function pickPage(page, name, id) {
  await pagesButton(page).click();
  await pageRow(page, name).click();
  await pause(page, 300);
  if ((await pageOf(page)) !== id) throw new Error(`the menu's ${name} did not show ${id}`);
  const shown = (await pagesButton(page).innerText()).trim();
  if (shown !== name) throw new Error(`the header names ${shown}, not ${name}`);
}

/**
 * Every word of the header shows whole: the panel's name and the page's, uncut, and the page menu
 * inside the header. The panel buttons are the frame row's, none in the header.
 */
async function headerWhole(page) {
  const wrong = await page.evaluate(() => {
    const bar = document.querySelector('[data-panel="context"] [data-measure="panel-header"]');
    const pages = bar?.querySelector('[data-context-pages]');
    if (!bar || !pages) return ['a part of it is missing'];
    const out = [];
    for (const el of bar.querySelectorAll('[data-panel-title], [data-context-pages]'))
      if (el.scrollWidth > el.clientWidth + 0.5) out.push(`${el.textContent.trim()} is cut`);
    if (pages.getBoundingClientRect().right > bar.getBoundingClientRect().right)
      out.push('the page menu is outside');
    if (bar.querySelector('[data-panel-button]')) out.push('a panel button stands in it');
    return out;
  });
  if (wrong.length > 0) throw new Error(`the header: ${wrong.join('; ')}`);
}

/** The panel's width, px. */
const widthOf = (page) =>
  page.locator('[data-panel="context"]').evaluate((el) => Math.round(el.getBoundingClientRect().width));

/** The panel's edge: across the frame before its island, or at a floating panel's left. */
const EDGE = '[data-island-gap] [role="separator"], [data-panel="context"] > [role="separator"]';

/** The panel at its least width (340), by the keys on its edge, which then lets the focus go. */
async function narrowest(page) {
  await page.locator(EDGE).focus();
  await page.keyboard.press('Home');
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
  await pause(page, 300);
  const width = await widthOf(page);
  if (width !== 340) throw new Error(`the panel is ${width} px wide, not 340`);
}

/** The panel 520 px wide, its edge dragged. */
async function wide(page) {
  const box = await page.locator(EDGE).boundingBox();
  if (!box) throw new Error('the panel has no edge');
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 64, y, { steps: 4 });
  await page.mouse.move(x - 128, y, { steps: 4 });
  await page.mouse.up();
  await page.mouse.move(x - 400, y + 200);
  await pause(page, 300);
  const width = await widthOf(page);
  if (width !== 520) throw new Error(`the panel is ${width} px wide, not 520`);
}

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
  // Compact now beside the figure only opens its dialog, which asks for a focus first.
  'ctx-compact': mock('demo,open:m1,panel:context', async (page) => {
    await pause(page, 900);
    await page.locator('[data-panel="context"] [data-compact-now]').click();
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
  // Keys only: Enter on the header's page opens its menu on Overview, the arrow and Enter pick
  // Loaded, the focus back on the page menu; Tab into the page, Enter folds a group, Tab and Enter
  // open a row; Esc goes home, the focus on the page menu. A row of the home that shows a thing of
  // Loaded takes the focus back on Esc.
  'ctx-keys': mock('demo,ext,open:m1,panel:context', async (page) => {
    await pause(page, 1200);
    const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
    const onPages = () =>
      page.evaluate(() => document.activeElement?.hasAttribute('data-context-pages') ?? false);
    await pagesButton(page).focus();
    await page.keyboard.press('Enter');
    await pause(page, 200);
    if ((await focused()) !== 'Overview') throw new Error(`the menu opened on ${await focused()}`);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await pause(page, 300);
    if ((await pageOf(page)) !== 'loaded') throw new Error('Enter did not open Loaded');
    if (!(await onPages())) throw new Error('the focus is not on the page menu');
    // Past the panel buttons, into the page: the first group's name.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      if (await page.evaluate(() => Boolean(document.activeElement?.closest('[data-context-page]')))) break;
    }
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
    if (!(await onPages())) throw new Error('the focus is not on the page menu');
    await page.locator('[data-panel="context"] [data-size="skills"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-panel="context"] [data-group="skills"] [data-item]').first().waitFor();
    await page.keyboard.press('Escape');
    await pause(page, 200);
    if ((await pageOf(page)) !== 'home') throw new Error('Esc did not go home from the skills');
    if (!(await page.evaluate(() => document.activeElement?.getAttribute('data-size') === 'skills')))
      throw new Error('the focus is not on the row that opened Loaded');
  }),
  // The home: "Context / Overview" in the header; how much of the window is used with Compact now
  // beside it, the bar of three plain parts with where it compacts, everything in it by size, then
  // "Needs you" a line each with its button; nothing at the bottom. In both themes; near the limit
  // the figure is amber, and Compact now… under it is the one Compact.
  'ctx-home': { ...mock('demo,ext,open:m1,panel:context', (page) => pause(page, 1200)), sizes: HOME },
  // Nothing needs the user: the list by size, nothing under it.
  'ctx-home-calm': { ...mock('demo,open:m1,panel:context', (page) => pause(page, 900)), sizes: USAGE },
  'ctx-home-light': mock('demo,ext,theme:light,open:m1,panel:context', (page) => pause(page, 1200)),
  'ctx-home-low': mock('demo,usage-near,open:m1,panel:context', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-panel="context"] [data-space-compact]').waitFor();
    if (await page.locator('[data-panel="context"] [data-compact-now]').count())
      throw new Error('two Compact buttons on the home');
  }),
  'ctx-home-low-light': mock('demo,usage-near,theme:light,open:m1,panel:context', (page) => pause(page, 1200)),
  // A window of 1m: it compacts near the bar's end, the tick as high as the bar and its name ending
  // at it.
  'ctx-home-million': {
    ...mock('demo,usage-million,open:m1,panel:context', async (page) => {
      await pause(page, 1200);
      await page.locator('[data-panel="context"] [data-space-used]').getByText('of 1m used').waitFor();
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
  'ctx-session': { ...mock('demo,ext,open:m1,panel:context=session', (page) => pause(page, 900)), sizes: PAGE_MENU },
  'ctx-session-light': mock('demo,ext,theme:light,open:m1,panel:context=session', (page) => pause(page, 900)),
  'ctx-log-light': mock('demo,ext,theme:light,open:m1,panel:context=log', (page) => pause(page, 900)),
  // The header's page menu open over Session, in a project with a repository (four panel buttons):
  // the four pages with their icons, Session checked, the pointer on Log. In both themes.
  ...Object.fromEntries(
    ['', 'theme:light,'].map((look) => [
      look ? 'ctx-pages-menu-light' : 'ctx-pages-menu',
      {
        ...mock(`${REPO},${look}panel:context=session`, async (page) => {
          await pause(page, 900);
          await pagesButton(page).click();
          await pageRow(page, 'Log').hover();
          await pause(page, 300);
          const rows = (await page.getByRole('menuitemradio').allInnerTexts()).map((r) => r.trim());
          if (rows.join() !== 'Overview,Loaded,Log,Session') throw new Error(`the menu lists ${rows.join(', ')}`);
          if ((await pageRow(page, 'Session').getAttribute('aria-checked')) !== 'true')
            throw new Error('Session is not checked');
        }),
        sizes: {
          ...PAGE_MENU,
          'the page menu, open': { at: '[data-overlay="menu"]', w: 200, radius: 10, pad: '4px' },
          'a row of it': { at: '[data-overlay="menu"] [role="menuitemradio"]', h: 32 },
        },
      },
    ]),
  ),
  // Each page by the header's menu.
  'ctx-via-loaded': mock('demo,ext,open:m1,panel:context', async (page) => {
    await pause(page, 1200);
    await pickPage(page, 'Loaded', 'loaded');
  }),
  'ctx-via-log': mock('demo,ext,open:m1,panel:context', async (page) => {
    await pause(page, 1200);
    await pickPage(page, 'Log', 'log');
  }),
  'ctx-via-session': mock('demo,ext,open:m1,panel:context', async (page) => {
    await pause(page, 1200);
    await pickPage(page, 'Session', 'session');
  }),
  'ctx-via-overview': mock('demo,ext,open:m1,panel:context=log', async (page) => {
    await pause(page, 900);
    await pickPage(page, 'Overview', 'home');
  }),
  // The panel at its least width with the longest page's name, four panel buttons in the frame
  // row: every word of the header whole. In both themes; and Log at 520.
  'ctx-header-340': {
    ...mock(`${REPO},panel:context`, async (page) => {
      await pause(page, 1200);
      await narrowest(page);
      if ((await page.locator('[data-layout-group] [data-panel-button]').count()) !== 4)
        throw new Error('the frame row has not four panel buttons');
      await headerWhole(page);
    }),
    sizes: PAGE_MENU,
  },
  'ctx-header-340-light': mock(`${REPO},theme:light,panel:context`, async (page) => {
    await pause(page, 1200);
    await narrowest(page);
    await headerWhole(page);
  }),
  'ctx-log-520': mock(`${REPO},panel:context=log`, async (page) => {
    await pause(page, 900);
    await wide(page);
    await headerWhole(page);
  }),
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
