// Scenes of the browser pane on the dev mocks: its part of
// every browser screen of the reference, and the states the pictures do not draw. The mock page is a box
// over the app, as the engine's window is: it is frozen under a dialog and has holes for menus. The real
// engine needs a desktop.

import { mock, openFiles, openSettings, pause, ref } from './lib.mjs';

/** "Manage profiles" from a new tab's chip: the settings have the focus and show the profiles. */
async function manage(page) {
  await pause(page, 600);
  await page.keyboard.press('Control+Shift+KeyB');
  await pause(page, 600);
  await page.locator('[data-browser-identity]').first().click();
  await page.getByRole('menuitem', { name: 'Manage profiles' }).click();
  await page.locator('[data-browser-profiles]').waitFor();
  await pause(page, 500);
  if (!(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]'))))
    throw new Error('the settings do not have the focus');
  const section = await page.locator('#settings-page').getAttribute('data-settings-section');
  if (section !== 'browserProfiles') throw new Error(`the settings show ${section}`);
  const seen = await page.evaluate(() => {
    const list = document.querySelector('[data-browser-profiles]')?.getBoundingClientRect();
    const view = document
      .querySelector('[data-browser-profiles]')
      ?.closest('.overflow-y-auto')
      ?.getBoundingClientRect();
    return list && view ? Math.min(list.bottom, view.bottom) - Math.max(list.top, view.top) : 0;
  });
  // Its first rows at least.
  if (seen < 100) throw new Error(`the profiles are out of view (${seen} px seen)`);
}

// ---- What the pictures measure ----

const BAR = {
  'browser-bar': { h: 44 },
  'browser-field': { h: 32, radius: 8 },
  // 32 high, the first and the last in the island's corners, 6 px from its ends as from its top: the
  // island's 14 less 6 round, all of them.
  'a button of the bar': {
    at: '[data-browser-bar] > button:not([data-browser-identity])',
    w: 32,
    h: 32,
    radius: 8,
  },
};
const IDENTITY = { 'browser-identity': { h: 32, radius: 8 } };
const SITE_BUTTON = {
  'the site button': { at: '[data-browser-site]', w: 26, h: 24, radius: 4 },
};
const LIST = {
  // As wide as the address field, in the bar on the sheet's island: from the side bar's 256 to 8 px
  // short of the window's edge.
  'browser-list': { w: 861.1, radius: 14 },
  'a row of the list': {
    at: '[data-browser-list] [data-pick-row]',
    h: 30,
    radius: 6,
  },
};
const STRIP = { 'browser-strip': { h: 48 } };
const SITE = {
  'browser-site': { w: 330, radius: 14 },
  'a row of the site': { at: '[data-browser-site-row]', h: 30 },
};
const MORE = {
  'the More menu': {
    at: '[data-overlay="menu"]:has([data-browser-more])',
    w: 250,
    radius: 14,
  },
  'a row of More': {
    at: '[data-browser-more] [role="menuitem"]:not([aria-label])',
    h: 30,
    radius: 6,
  },
  'the zoom row': {
    at: '[data-browser-more] [role="menuitem"][aria-label]',
    h: 30,
    radius: 6,
  },
};
const PROFILES = {
  'the identity menu': {
    at: '[data-overlay="menu"]:has([data-browser-identities])',
    w: 230,
    radius: 14,
  },
  // Its mark in the menu's place for one (20): a plain row.
  'a profile': {
    at: '[data-browser-identities] [role="menuitemradio"]',
    h: 30,
    radius: 6,
  },
};

const SETTINGS = {
  'settings-window': { w: 1040, h: 720, radius: 22 },
  'setting-switch': { w: 34, h: 20 },
  'a settings card': {
    at: '[data-settings-page] [data-card]',
    w: 748,
    radius: 8,
  },
};
const LINK = {
  'the link dialog': { at: '[data-link-dialog]', w: 420, radius: 14 },
  'its address': { at: '[data-link-address]', h: 36, radius: 8 },
};
/** Beside the chat: 42 % of the content column, the sheet's 1176 px in the pictures. */
const BESIDE = {
  'the chat beside the page': {
    at: '[data-center-view="chat"]:not([inert])',
    w: 494,
  },
};

// ---- Steps ----

/** The yes of a question that deletes. */
const confirm = (page, name) =>
  page.locator('[role="alertdialog"]').getByRole('button', { name, exact: true }).click();
/** The page of the tab on screen has come. */
const arrived = (page) => page.locator('[data-mock-page]').waitFor({ state: 'visible', timeout: 10_000 });
/** Whose sign-ins the page uses, by the identity menu. */
const signInAs = async (page, name) => {
  await page.locator('[data-browser-identity]').click();
  await page.getByRole('menuitemradio', { name }).click();
  await page.locator('[data-browser-identity="profile:b2"]').waitFor();
  await arrived(page);
  await pause(page, 300);
};

/** The pointer leaves the bar for the page: what opened a menu shows as it does at rest. */
const awayFromBar = async (page) => {
  await page.mouse.move(760, 640);
  await pause(page, 300);
};

// ---- Checks ----

/** A scene that must get there: what it finds wrong fails the run. */
const checked = (name, mocks, run) =>
  mock(mocks, async (page, tools) => {
    try {
      await run(page, tools);
    } catch (e) {
      process.exitCode = 1;
      console.log(`ui-snapshot: FAIL ${name}`);
      console.log(
        `    ${String(e?.message ?? e)
          .split('\n')
          .slice(0, 4)
          .join('\n    ')}`,
      );
    }
  });

function same(what, is, should) {
  const [a, b] = [JSON.stringify(is), JSON.stringify(should)];
  if (a !== b) throw new Error(`${what}: ${a}, not ${b}`);
}

/** What has the focus, by its hook or name. */
const focused = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return 'nothing';
    if (el.hasAttribute('data-browser-address')) return 'address';
    if (el.hasAttribute('data-browser-find-text')) return 'find';
    return el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName;
  });
const highlighted = (page) =>
  page.locator('[data-browser-list] [data-pick-row][aria-selected="true"]').textContent();

export const scenes = {
  // ---- The screens of the reference ----

  // A blank tab: the address has the focus, the projects' servers are under it.
  ...ref('web0', {
    run: async (page) => {
      await page.locator('[data-browser-list] [data-pick-row]').first().waitFor();
      await pause(page, 300);
    },
    sizes: { ...BAR, ...LIST, ...IDENTITY },
  }),
  // Words: the engines, and nothing sent.
  ...ref('webq', {
    run: async (page) => {
      await page.locator('[data-browser-list] [data-pick-row]').first().waitFor();
      await page.keyboard.type('svelte runes');
      await page.getByRole('group', { name: 'Search with' }).waitFor();
      await pause(page, 300);
    },
    sizes: { ...BAR, ...LIST },
  }),
  ...ref('web', {
    run: arrived,
    sizes: { ...BAR, ...IDENTITY, ...SITE_BUTTON },
  }),
  ...ref('webs', { run: arrived, sizes: { ...BAR, ...BESIDE } }),
  // What is known of the site: what the page was refused.
  ...ref('webi', {
    run: async (page) => {
      await arrived(page);
      await signInAs(page, 'Work');
      await page.locator('[data-browser-blocked]').click();
      await page.locator('[data-browser-site-popover]').waitFor();
      await awayFromBar(page);
    },
    sizes: { ...BAR, ...SITE, ...SITE_BUTTON },
  }),
  // Whose sign-ins.
  ...ref('webp', {
    run: async (page) => {
      await arrived(page);
      await signInAs(page, 'Work');
      await page.locator('[data-browser-identity]').click();
      await page.getByRole('menuitemradio', { name: 'Work', checked: true }).waitFor();
      await awayFromBar(page);
    },
    sizes: { ...BAR, ...PROFILES },
  }),
  ...ref('webm', {
    run: async (page) => {
      await arrived(page);
      await page.locator('[data-browser-menu]').click();
      await page.locator('[data-browser-more]').waitFor();
      await awayFromBar(page);
    },
    sizes: { ...BAR, ...MORE },
  }),
  ...ref('weba', {
    flags: 'browser-ask',
    run: async (page) => {
      await page.locator('[data-browser-prompt="feature"]').waitFor();
      await pause(page, 700);
    },
    sizes: { ...BAR, ...STRIP },
  }),
  ...ref('webd', {
    flags: 'browser-save',
    run: async (page) => {
      await page.locator('[data-browser-prompt="download"]').waitFor();
      await pause(page, 700);
    },
    sizes: { ...BAR, ...STRIP },
  }),
  ...ref('webx', {
    flags: 'browser-runs',
    run: async (page) => {
      await page.locator('[data-download-runs]').waitFor();
      await pause(page, 700);
    },
    sizes: { ...BAR, ...STRIP },
  }),
  ...ref('weby', {
    flags: 'browser-confirm',
    run: async (page) => {
      await page.locator('[data-browser-prompt="confirm"]').waitFor();
      await pause(page, 700);
    },
    sizes: { ...BAR, ...STRIP },
  }),
  // A file of the project: offline, without whose sign-ins.
  ...ref('webl', {
    run: async (page) => {
      await page.locator('[data-browser-web="offline"]').waitFor();
      await arrived(page);
      await pause(page, 300);
    },
    sizes: { ...BAR, ...SITE_BUTTON },
  }),
  // What it wants from the web (writes ref-webn-1-on.png: allowed, and what it loads from).
  ...ref('webn', {
    run: async (page) => {
      await page.locator('[data-browser-web="offline"]').waitFor();
      await arrived(page);
      await page.locator('[data-browser-web]').click();
      await page.locator('[data-browser-site-group="wants"]').waitFor();
      await awayFromBar(page);
    },
    sizes: { ...BAR, ...SITE },
  }),
  ...ref('webe', {
    run: async (page) => {
      await page.locator('[data-browser-state="load-refused"]').waitFor();
      await pause(page, 300);
    },
    sizes: BAR,
  }),
  // A link from a chat: both browsers, Open here once the core allowed it, and with the focus.
  ...ref('webu', {
    flags: 'link:https://tracker.example.org/issues/214',
    run: async (page) => {
      await page.locator('[data-link-pane]:not([disabled])').waitFor();
      await pause(page, 300);
      // Open here, its Enter a cap beside its words.
      const focus = await page.evaluate(() =>
        document.activeElement?.matches('[data-link-pane]') ? 'Open here' : document.activeElement?.textContent?.trim(),
      );
      if (focus !== 'Open here') throw new Error(`the focus is on ${focus}`);
      // The dialog opens without input here; a click on a link opens it: the focus is not drawn then.
      await page.locator('[data-link-dialog] [data-dialog-title]').click();
      await page.locator('[data-link-pane]').focus();
      if (await page.locator('[data-link-pane]:focus-visible').count())
        throw new Error('after a click the focus of Open here is drawn');
      await pause(page, 200);
    },
    sizes: LINK,
  }),
  // Settings, Browser: the search, the sites, what goes to Microsoft.
  ...ref('sweb', {
    run: async (page) => {
      await page.locator('[data-browser-site]').first().waitFor();
      await page.locator('[data-settings-page] h3').click();
      await pause(page, 200);
    },
    sizes: SETTINGS,
  }),

  // ---- What the pictures do not draw ----

  // The file is let onto the web, and the popover says what it loads from.
  'browser-web-on': mock('ref,open:done,tabs:git=atlas+page=atlas/docs/report.html', async (page) => {
    await page.locator('[data-browser-web="offline"]').waitFor();
    await arrived(page);
    await page.locator('[data-browser-web]').click();
    await page.locator('[data-browser-allow-web]').click();
    // The popover stays, and says what the page loads from now.
    await page.locator('[data-browser-web="web"]').waitFor();
    await page.locator('[data-browser-site-group="loads"]').waitFor();
    await arrived(page);
    await pause(page, 300);
  }),
  // Find in page: the strip under the bar, the matches in the page, and the next one. `Next` from
  // the keyboard, then nothing found (writes browser-find-1-found.png).
  'browser-find': checked(
    'browser-find',
    'ref,open:done,tabs:git=atlas+browser=localhost:5173',
    async (page, { shot }) => {
      await arrived(page);
      await page.keyboard.press('Control+KeyF');
      await page.locator('[data-browser-find-text]').waitFor();
      same('the focus', await focused(page), 'find');
      await page.keyboard.type('running');
      await pause(page, 500);
      await page.keyboard.press('Enter');
      await pause(page, 400);
      same('found', await page.locator('[data-browser-find-count]').textContent(), '2 of 2');
      await shot('browser-find-1-found');
      await page.keyboard.type(' not there');
      await pause(page, 500);
      same('nothing', await page.locator('[data-browser-find-count]').textContent(), 'No results');
    },
  ),
  // The page's own prompt: an answer to type, and OK.
  'browser-prompt': mock(
    'ref,open:done,tabs:git=atlas+browser=localhost:5173,browser-dialog',
    async (page) => {
      await page.locator('[data-browser-prompt="prompt"]').waitFor();
      await pause(page, 700);
    },
  ),
  // A page asks before it is left.
  'browser-leave': mock('ref,open:done,tabs:git=atlas+browser=localhost:5173,browser-leave', async (page) => {
    await page.locator('[data-browser-prompt="beforeUnload"]').waitFor();
    await pause(page, 700);
  }),
  // A download is saved, with its hairline; one is done, one failed. Three at most, newest first.
  'browser-saving': mock(
    'ref,open:done,tabs:git=atlas+browser=localhost:5173,browser-download',
    async (page) => {
      await page.locator('[data-browser-download="running"]').waitFor();
      await pause(page, 500);
    },
  ),
  // The start guard: its reasons, each on a line of its own.
  'browser-guard': mock('ref,open:done,tabs:git=atlas+browser=localhost:5173,browser-guard', async (page) => {
    await page.locator('[data-browser-state="browserGuard"]').waitFor();
    await pause(page, 300);
  }),
  // A window too narrow for the page beside the chat: the page alone, the button says why.
  'browser-narrow-split': mock(
    'ref,open:done,tabs:git=atlas+browser=localhost:5173,split',
    async (page, { resize }) => {
      await resize(900, 560);
      await arrived(page);
      await page.locator('[data-browser-beside="narrow"]').waitFor();
      await pause(page, 500);
    },
  ),
  // The edge between the chat and the page beside it moves; a double click puts it back.
  'browser-beside-edge': checked(
    'browser-beside-edge',
    'ref,open:done,tabs:git=atlas+browser=localhost:5173,split',
    async (page, { shot }) => {
      // The reference's window: the sheet's content is 1176 px wide.
      await page.setViewportSize({ width: 1440, height: 900 });
      await arrived(page);
      const chat = page.locator('[data-center-view="chat"]:not([inert])');
      const wide = async () => Math.round((await chat.boundingBox()).width);
      same('the chat at first', await wide(), 494);
      const edge = await page.locator('[data-beside-edge]').boundingBox();
      // On the chat's side of the edge: the page is a window of its own over its slot.
      const [x, y] = [edge.x + 1, edge.y + edge.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 100, y, { steps: 8 });
      await page.mouse.up();
      await pause(page, 400);
      // The edge follows the pointer: 100 px to the right widens the chat by as much.
      same('the chat moved', await wide(), 594);
      await shot('browser-beside-edge-1-moved');
      const moved = await page.locator('[data-beside-edge]').boundingBox();
      await page.mouse.dblclick(moved.x + 1, y);
      await pause(page, 400);
      same('the chat put back', await wide(), 494);
    },
  ),
  // An address longer than the field beside the chat: the rest of it gives way
  // first, then the site, each with an ellipsis, in the field.
  'browser-long-address': checked(
    'browser-long-address',
    'ref,open:done,split,tabs:git=atlas+chat+browser=feature-branch-name-preview-1234-myteam.vercel.app/dashboard/settings',
    async (page) => {
      await arrived(page);
      await pause(page, 300);
      const parts = () =>
        page.locator('[data-browser-shown-address]').evaluate((shown) => {
          const end = shown.getBoundingClientRect().right;
          return [...shown.children].map((el) => ({
            cut: el.scrollWidth > el.clientWidth,
            // A cut text draws its own ellipsis against its words.
            ellipsis: getComputedStyle(el).textOverflow === 'ellipsis' || el.hasAttribute('data-cut'),
            inside: el.getBoundingClientRect().right <= end + 0.5,
            shown: el.clientWidth > 0,
          }));
        });
      const whole = { cut: false, ellipsis: true, inside: true, shown: true };
      const cut = { ...whole, cut: true };
      same('a long site', await parts(), [cut, { ...cut, shown: false }]);
      await page.locator('[data-browser-address]').fill(`localhost:5173/sessions/${'long/'.repeat(20)}`);
      await page.keyboard.press('Enter');
      await pause(page, 600);
      same('a long path', await parts(), [whole, cut]);
    },
  ),
  // A blank tab beside the chat in a small window: the servers' projects give way, every port stays
  // whole (a pick list's label is cut only after what follows it).
  'browser-list-narrow': checked(
    'browser-list-narrow',
    'ref,open:done,split,tabs:git=atlas+chat+browser',
    async (page, { resize }) => {
      await resize(1032, 700);
      await page.locator('[data-browser-list] [data-pick-row]').nth(1).waitFor();
      await pause(page, 300);
      const widths = await page.locator('[data-browser-list] [data-pick-row]').evaluateAll((rows) =>
        rows.flatMap((row) =>
          [...row.querySelectorAll('span')]
            // A label cut with its own ellipsis (CutText) holds the cut-off words in a part of its own.
            .filter(
              (s) =>
                (s.children.length === 0 || s.hasAttribute('data-cut-text')) &&
                /^(localhost:\d+|atlas|billing-api)$/u.test(s.textContent),
            )
            .map((s) => {
              if (s.hasAttribute('data-cut')) return [s.textContent, false];
              const copy = s.cloneNode(true);
              copy.style.cssText = 'position:absolute;visibility:hidden;width:max-content';
              document.body.append(copy);
              const whole = copy.getBoundingClientRect().width;
              copy.remove();
              return [s.textContent, s.getBoundingClientRect().width >= whole - 0.01];
            }),
        ),
      );
      same('whole', widths, [
        ['localhost:5173', true],
        ['atlas', true],
        ['localhost:8080', true],
        ['billing-api', false],
      ]);
    },
  ),
  // More over a live page: it is a hole, and Larger makes the page grow while the menu stays.
  'browser-holes': checked(
    'browser-holes',
    'ref,open:done,tabs:git=atlas+browser=localhost:5173',
    async (page, { shot }) => {
      await arrived(page);
      await page.locator('[data-browser-menu]').click();
      await page.locator('[data-browser-more]').waitFor();
      await pause(page, 300);
      const clip = () => page.locator('[data-mock-page]').evaluate((el) => el.style.clipPath);
      if (!(await clip()).startsWith('path(')) throw new Error('the menu is no hole in the page');
      await shot('browser-holes-1-menu');
      await page.getByRole('button', { name: 'Larger' }).click();
      await page.getByRole('button', { name: 'Larger' }).click();
      await pause(page, 300);
      same(
        'the zoom',
        await page.locator('[data-browser-more] [role="menuitem"][aria-label]').getAttribute('aria-label'),
        'Zoom 125%',
      );
      same('the page', await page.locator('[data-mock-page] > div').evaluate((el) => el.style.zoom), '125%');
      if (!(await page.locator('[data-browser-more]').isVisible())) throw new Error('the menu closed');
    },
  ),
  // The same without holes: a picture of the page under the menu, with the menu's shadow.
  'browser-flat': mock('ref,open:done,tabs:git=atlas+browser=localhost:5173,browser-flat', async (page) => {
    await arrived(page);
    await page.locator('[data-browser-menu]').click();
    await page.locator('[data-browser-frozen]').waitFor();
    await pause(page, 400);
  }),
  // The address, the menus and a strip by the keyboard alone.
  'browser-keys': checked(
    'browser-keys',
    'ref,open:done,tabs:git=atlas+browser=localhost:5173,browser-ask',
    async (page) => {
      await arrived(page);
      // Ctrl+L: the address, selected; words show the engines, Enter highlights the first, Down the next.
      await page.keyboard.press('Control+KeyL');
      same('the focus', await focused(page), 'address');
      await page.keyboard.type('svelte runes');
      await page.getByRole('group', { name: 'Search with' }).waitFor();
      await page.keyboard.press('Enter');
      same('after Enter', (await highlighted(page))?.trim(), 'DuckDuckGo');
      await page.keyboard.press('ArrowDown');
      same('after Down', (await highlighted(page))?.trim(), 'Google');
      // Esc closes the list, the next one puts the address back.
      await page.keyboard.press('Escape');
      await page.locator('[data-browser-list]').waitFor({ state: 'detached' });
      same('still typed', await page.locator('[data-browser-address]').inputValue(), 'svelte runes');
      await page.keyboard.press('Escape');
      same(
        'back',
        await page.locator('[data-browser-address]').inputValue(),
        'http://localhost:5173/sessions',
      );
      // More: Enter opens it, Down to the zoom, Right makes it larger, Esc closes it.
      await page.locator('[data-browser-menu]').focus();
      await page.keyboard.press('Enter');
      await page.locator('[data-browser-more]').waitFor();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await pause(page, 200);
      same('the zoom', await page.locator('[data-mock-page] > div').evaluate((el) => el.style.zoom), '110%');
      await page.keyboard.press('Escape');
      same('back on More', await focused(page), 'More');
      // The strip: Tab reaches its buttons; Allow takes the keys once it settled.
      await page.locator('[data-browser-more]').waitFor({ state: 'detached' });
      await pause(page, 200);
      await page.locator('[data-browser-prompt="feature"] [data-answer="refuse"]').focus();
      same('on Block', await focused(page), 'Block');
      await page.keyboard.press('Tab');
      await pause(page, 600);
      same('the focus', await focused(page), 'Allow');
      await page.keyboard.press('Enter');
      await page.locator('[data-browser-prompt]').waitFor({ state: 'detached' });
    },
  ),

  // ---- The pane's states and ways ----

  // A page in a tab of its own, and a second as a profile.
  'browser-page': mock('demo,open:m1,browser,browser-two', (page) => pause(page, 1600)),
  'browser-start': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.keyboard.press('Control+Shift+KeyB');
    await pause(page, 900);
  }),
  // Words over a page: the bar holds them with the engines under it (writes browser-search-1-page.png).
  'browser-search': mock('demo,open:m1,browser,browser-search', async (page, { shot }) => {
    await pause(page, 1600);
    await page.getByRole('tab', { name: 'Issue tracker' }).click();
    await pause(page, 500);
    await page.locator('[data-browser-address]').fill('accounts.example.com secure sign-in');
    await page.keyboard.press('Enter');
    await pause(page, 500);
    await shot('browser-search-1-page');
    await page.getByRole('tab', { name: 'New tab' }).click();
    await pause(page, 500);
  }),
  // What was typed stays while the profiles are read.
  'browser-pending': mock('demo,open:m1,browser-slow', async (page) => {
    await pause(page, 600);
    await page.keyboard.press('Control+Shift+KeyB');
    await pause(page, 600);
    await page.locator('[data-browser-address]').fill('localhost:3000/issues');
    await page.keyboard.press('Enter');
    await pause(page, 500);
  }),
  // A site that does not answer: the address stays, and can be copied.
  'browser-silent': mock('demo,open:m1,browser-silent', async (page) => {
    await pause(page, 600);
    await page.keyboard.press('Control+Shift+KeyB');
    await pause(page, 600);
    await page.locator('[data-browser-address]').fill('https://slow.example.org/report');
    await page.keyboard.press('Enter');
    await pause(page, 900);
    await page.locator('[data-browser-menu]').click();
    await pause(page, 300);
  }),
  // Larger by the keys; the page alone changes.
  'browser-zoom': mock('demo,open:m1,browser', async (page) => {
    await pause(page, 1600);
    for (let i = 0; i < 4; i++) await page.keyboard.press('Control+Equal');
    await pause(page, 500);
  }),
  'browser-error': mock('demo,open:m1,browser-error', (page) => pause(page, 1600)),
  // An address of an AI vendor, typed over a page: a note, with the system browser.
  'browser-vendor': mock('demo,open:m1,browser', async (page) => {
    await arrived(page);
    await page.locator('[data-browser-address]').fill('claude.ai');
    await page.keyboard.press('Enter');
    await page.locator('[data-browser-note="blockedVendor"]').waitFor();
    await pause(page, 300);
  }),
  // The browser did not answer.
  'browser-unread': mock('demo,open:m1,browser-unread', async (page) => {
    await pause(page, 600);
    await page.keyboard.press('Control+Shift+KeyB');
    await page.locator('[data-browser-state="unread"]').waitFor({ timeout: 15_000 });
    await pause(page, 300);
  }),
  // The profiles are not known: Private is all there is to pick.
  'browser-private': mock('demo,open:m1,browser,browser-none', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-browser-identity]').first().click();
    await pause(page, 500);
  }),
  // "Manage profiles", also from a new tab, whose address does not take the focus then; the
  // settings open at the profiles, also in the smallest window.
  'browser-manage': mock('demo,open:m1', async (page) => manage(page)),
  'browser-manage-narrow': mock('demo,open:m1', async (page, { resize }) => {
    await resize(900, 560);
    await manage(page);
  }),
  // A profile with a page open goes: its tab closes, and the focus is on the next row (writes
  // browser-remove-1-question.png).
  'browser-remove': mock('demo,open:m1,browser,browser-two', async (page, { shot }) => {
    await pause(page, 1600);
    await page.getByRole('tab', { name: /Conpty notes/u }).waitFor();
    await openSettings(page, 'Browser profiles');
    await pause(page, 600);
    await page.locator('[data-profile-menu="b2"]').click();
    await page.getByRole('menuitem', { name: 'Remove…' }).click();
    await pause(page, 400);
    await shot('browser-remove-1-question');
    await confirm(page, 'Remove');
    await pause(page, 700);
    const focused = await page.evaluate(() =>
      document.activeElement instanceof HTMLElement ? document.activeElement.dataset.profileMenu : null,
    );
    if (focused !== 'b3') throw new Error(`the focus is on ${focused ?? 'nothing of the list'}`);
    await page.keyboard.press('Escape');
    await pause(page, 500);
    if ((await page.getByRole('tab', { name: /Conpty notes/u }).count()) > 0)
      throw new Error('its page stayed');
  }),
  // A name of 40 letters in one word: the question breaks it and keeps its buttons in its box.
  'browser-profiles-long': mock('demo,open:m1', async (page, { resize }) => {
    await resize(900, 560);
    await openSettings(page, 'Browser profiles');
    await pause(page, 600);
    await page.locator('[data-profile-add]').scrollIntoViewIfNeeded();
    await page.locator('[data-profile-add]').click();
    await page.keyboard.type('W'.repeat(40));
    await page.keyboard.press('Enter');
    await pause(page, 400);
    await page.locator('[data-profile-menu^="new"]').click();
    await page.getByRole('menuitem', { name: 'Remove…' }).click();
    await pause(page, 400);
    const dialog = await page.locator('[role="alertdialog"]').boundingBox();
    for (const button of await page.locator('[role="alertdialog"] button').all()) {
      const box = await button.boundingBox();
      if (!dialog || !box || box.x < dialog.x || box.x + box.width > dialog.x + dialog.width)
        throw new Error('a button stands outside the question');
    }
  }),
  // From a page's own More menu the link dialog offers the system browser alone.
  'browser-link': checked('browser-link', 'demo,open:m1,browser', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-browser-menu]').click();
    await pause(page, 300);
    await page.getByRole('menuitem', { name: 'Open in system browser' }).click();
    await page.locator('[data-link-dialog]').waitFor();
    await pause(page, 400);
    same('the dialog', await page.locator('[data-link-dialog]').getAttribute('data-link-dialog'), 'system');
  }),
  // A link to an AI vendor's site: the core refuses it here, so only the system browser is offered.
  'browser-link-vendor': checked(
    'browser-link-vendor',
    'ref,open:done,link:https://claude.ai/settings',
    async (page) => {
      await page.locator('[data-link-dialog="system"]').waitFor();
      await pause(page, 400);
      // What each is called: its label, or its words without the caps of its keys (hidden from a
      // screen reader). No Open here.
      const words = await page.locator('[data-link-dialog] button').evaluateAll((all) =>
        all.map((el) => {
          if (el.hasAttribute('aria-label')) return el.getAttribute('aria-label');
          const copy = el.cloneNode(true);
          for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
          return copy.textContent.trim();
        }),
      );
      same('its buttons', words, ['Cancel', 'System browser', 'Close']);
    },
  ),
  // An address that is not encrypted, and a link that does not open at all.
  'browser-link-plain': mock('ref,open:done,link:http://plain.example:8080/report', async (page) => {
    await page.locator('[data-link-pane]:not([disabled])').waitFor();
    await pause(page, 300);
  }),
  'browser-link-refused': mock('ref,open:done,link:javascript:alert(1)', async (page) => {
    await page.locator('[data-link-dialog="refused"]').waitFor();
    await pause(page, 300);
  }),
  // The system browser opens the link, and the dialog goes; where it cannot start, the dialog says why.
  'browser-link-system': checked(
    'browser-link-system',
    'ref,open:done,tabs:git=atlas+chat,link:https://tracker.example.org/issues/214',
    async (page) => {
      await page.locator('[data-link-pane]:not([disabled])').waitFor();
      await page.locator('[data-link-system]').click();
      await page.locator('[data-link-dialog]').waitFor({ state: 'detached' });
      await pause(page, 300);
    },
  ),
  'browser-link-failed': checked(
    'browser-link-failed',
    'ref,open:done,tabs:git=atlas+chat,browser-system-fails,link:https://tracker.example.org/issues/214',
    async (page) => {
      await page.locator('[data-link-pane]:not([disabled])').waitFor();
      await page.locator('[data-link-system]').click();
      await page.locator('[data-link-dialog] [role="alert"]').waitFor();
      await pause(page, 300);
      same(
        'what it says',
        (await page.locator('[data-link-dialog] [role="alert"]').textContent())?.trim(),
        'The system browser could not be started: No application is associated with this address.',
      );
      same('what has the focus', await focused(page), 'System browser');
    },
  ),
  // Settings, Browser profiles in the reference's world, in both themes.
  'browser-profiles-section': mock(
    'ref,open:working,tabs:git=atlas+chat,panel:agents,settings:browserProfiles',
    async (page) => {
      await page.locator('[data-profile-row]').first().waitFor();
      await page.locator('[data-settings-page] h3').click();
      await pause(page, 300);
    },
  ),
  'browser-profiles-section-light': mock(
    'ref,open:working,tabs:git=atlas+chat,panel:agents,settings:browserProfiles,theme:light',
    async (page) => {
      await page.locator('[data-profile-row]').first().waitFor();
      await page.locator('[data-settings-page] h3').click();
      await pause(page, 300);
    },
  ),
  // Settings, Browser over the demo: the sites of a profile; open pages keep the old choice of what
  // goes to Microsoft.
  'browser-settings': mock('demo,open:m1,browser-stale', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser');
    await page.locator('[data-browser-site]').first().waitFor();
    await page.locator('[data-browser-choice="componentUpdates"]').click();
    await pause(page, 400);
  }),
  // A store that refuses: why stands under the row that was changed, not in a corner.
  'browser-settings-refused': mock('demo,open:m1,browser-refuse', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser');
    await page.locator('[data-browser-choice="smartScreen"]').click();
    await page.locator('[data-setting-row="browser-smartScreen"] [role="alert"]').waitFor();
    await pause(page, 300);
  }),
  // The browser profiles: a row with its menu, a row that is edited, and one that is made with a name
  // another has (writes browser-profiles-1-menu.png, -2-edit.png).
  'browser-profiles': mock('demo,open:m1', async (page, { shot }) => {
    await pause(page, 600);
    await openSettings(page, 'Browser profiles');
    await pause(page, 600);
    const list = page.locator('[data-browser-profiles]');
    // A profile's row is a setting's, 40 high; Add profile's words start where the names do.
    const said = await page.evaluate(() => {
      const row = document.querySelector('[data-profile-row="b2"]');
      const at = (el) => {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          return Math.round(range.getBoundingClientRect().x);
        }
        return null;
      };
      const name = at(row.querySelector('[data-cut-text]'));
      return { height: Math.round(row.getBoundingClientRect().height), off: at(document.querySelector('[data-profile-add]')) - name };
    });
    if (said.height !== 40 || said.off !== 0)
      throw new Error(`a profile's row ${said.height} high, Add profile's words ${said.off} px off its name`);
    await page.locator('[data-profile-row="b2"]').hover();
    await page.locator('[data-profile-menu="b2"]').click();
    await pause(page, 400);
    await shot('browser-profiles-1-menu');
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    await pause(page, 400);
    await shot('browser-profiles-2-edit');
    await page.keyboard.press('Escape');
    await pause(page, 300);
    // Escape closed the form alone.
    if (!(await list.isVisible())) throw new Error('the settings closed');
    if (await page.locator('[data-profile-form]').isVisible()) throw new Error('the form stayed');
    await page.locator('[data-profile-add]').click();
    await page.keyboard.type('work');
    await page.keyboard.press('Enter');
    await page.getByText('Another profile has this name').waitFor();
    await pause(page, 300);
  }),
  // A row's mark is the button of its icon editor: the pencil over it on hover
  // (browser-profile-look-1-pencil.png), the editor with its glyphs (browser-profile-look-2-editor.png);
  // Done, and the row shows the sign.
  'browser-profile-look': mock('demo,open:m1,browser', async (page, { shot }) => {
    await pause(page, 1600);
    await openSettings(page, 'Browser profiles');
    await pause(page, 600);
    await page.locator('[data-profile-row="b2"]').hover();
    await page.locator('[data-profile-look="b2"] [data-mark-pen]').hover();
    await pause(page, 300);
    await shot('browser-profile-look-1-pencil');
    await page.locator('[data-profile-look="b2"] [data-mark-pen]').click();
    const editor = page.locator('[data-icon-editor="browser"]');
    await editor.waitFor();
    await editor.locator('[data-sign-tabs] [role="radio"]', { hasText: 'Glyphs' }).click();
    await editor.locator('[data-tile="briefcase"]').click();
    await editor.locator('[data-tile="telescope"]').hover();
    await pause(page, 400);
    await shot('browser-profile-look-2-editor');
    await editor.locator('[data-editor-done]').click();
    await editor.waitFor({ state: 'detached' });
    await pause(page, 400);
    const sign = await page.locator('[data-profile-row="b2"] [data-identity]').getAttribute('data-glyph');
    if (sign !== 'briefcase') throw new Error(`the row shows ${sign}`);
  }),
  // A row that is dragged, then moved with the arrows (browser-profiles-order-1-drag.png); the
  // identity menu has the same order.
  'browser-profiles-order': mock('demo,open:m1,browser', async (page, { shot }) => {
    await pause(page, 1600);
    await openSettings(page, 'Browser profiles');
    await pause(page, 600);
    const order = () =>
      page.locator('[data-profile-row]').evaluateAll((rows) => rows.map((r) => r.dataset.profileRow).join());
    const handle = page.locator('[data-profile-handle="b1"]');
    await page.locator('[data-profile-row="b1"]').hover();
    const from = await handle.boundingBox();
    const to = await page.locator('[data-profile-row="b3"]').boundingBox();
    if (!from || !to) throw new Error('no handle');
    await page.mouse.move(from.x + 8, from.y + 12);
    await page.mouse.down();
    await page.mouse.move(from.x + 8, to.y + to.height - 4, { steps: 12 });
    await pause(page, 200);
    await shot('browser-profiles-order-1-drag');
    await page.mouse.up();
    await pause(page, 300);
    if ((await order()) !== 'b2,b3,b1') throw new Error(`dragged: ${await order()}`);
    await handle.focus();
    await page.keyboard.press('ArrowUp');
    await pause(page, 300);
    if ((await order()) !== 'b2,b1,b3') throw new Error(`moved: ${await order()}`);
    if (!(await handle.evaluate((el) => el === document.activeElement)))
      throw new Error('the handle lost the focus');
    await page.keyboard.press('Escape');
    await pause(page, 400);
    await page.locator('[data-browser-identity]').first().click();
    await pause(page, 500);
  }),
  // The first profile alone: it stays, and has nothing to be moved among.
  'browser-profiles-first': mock('demo,open:m1,browser-first', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser profiles');
    await pause(page, 600);
    await page.locator('[data-profile-menu]').click();
    await pause(page, 400);
  }),
  // Without the database they are not known.
  'browser-profiles-unknown': mock('demo,open:m1,browser-none', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser profiles');
    await pause(page, 600);
  }),
  // The questions before a profile is removed and before its data is cleared, and the row while its
  // data goes (writes browser-clear-1-remove.png, -2-question.png).
  'browser-clear': mock('demo,open:m1,browser-slow', async (page, { shot }) => {
    await pause(page, 600);
    await openSettings(page, 'Browser profiles');
    await pause(page, 5200);
    await page.locator('[data-profile-menu="b2"]').click();
    await page.getByRole('menuitem', { name: 'Remove…' }).click();
    await pause(page, 400);
    await shot('browser-clear-1-remove');
    await page.keyboard.press('Escape');
    await pause(page, 300);
    await page.locator('[data-profile-menu="b2"]').click();
    await page.getByRole('menuitem', { name: 'Clear data…' }).click();
    await pause(page, 400);
    await shot('browser-clear-2-question');
    await confirm(page, 'Clear data');
    await pause(page, 500);
  }),
  // A profile removed while another program holds a file of its folder: its row went, so the corner
  // says what is left behind.
  'browser-remove-held': checked('browser-remove-held', 'demo,open:m1,browser-held', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser profiles');
    await pause(page, 600);
    await page.locator('[data-profile-menu="b2"]').click();
    await page.getByRole('menuitem', { name: 'Remove…' }).click();
    await confirm(page, 'Remove');
    await page.locator('[data-overlay="notice"]').first().waitFor();
    await pause(page, 400);
    same(
      'the rows',
      await page.locator('[data-profile-row]').evaluateAll((rows) => rows.map((r) => r.dataset.profileRow)),
      ['b1', 'b3'],
    );
    same(
      'the notice',
      (await page.locator('[data-overlay="notice"]').first().textContent())?.includes(
        'Some files are still held. They go when Monolith starts again.',
      ),
      true,
    );
    // An error notice, not an info's check mark that goes by itself.
    same('its role', await page.locator('[data-overlay="notice"]').first().getAttribute('role'), 'alert');
  }),
  // A move by the keys that cannot be stored: the row goes back, says why, and keeps the focus.
  'browser-profiles-refused-move': checked(
    'browser-profiles-refused-move',
    'demo,open:m1,settings:browserProfiles,browser-refuse',
    async (page) => {
      await page.locator('[data-profile-handle="b2"]').focus();
      await page.keyboard.press('ArrowUp');
      await page.locator('[data-profile-row="b2"] [role="alert"]').waitFor();
      await pause(page, 300);
      same(
        'the rows',
        await page.locator('[data-profile-row]').evaluateAll((rows) => rows.map((r) => r.dataset.profileRow)),
        ['b1', 'b2', 'b3'],
      );
      same(
        'what has the focus',
        await page.evaluate(() => document.activeElement?.getAttribute('data-profile-handle')),
        'b2',
      );
    },
  ),
  // While the status is read: a spinner in the place of each row's control, and bars in each list.
  'browser-settings-loading': checked(
    'browser-settings-loading',
    'demo,open:m1,settings:browser,browser-slow',
    async (page) => {
      await page.locator('[data-settings-group="sites"] [data-browser-loading]').waitFor();
      await pause(page, 500);
      same(
        'the rows',
        await page.locator('[data-row-state]').evaluateAll((rows) => rows.map((r) => r.dataset.rowState)),
        ['busy', 'busy'],
      );
    },
  ),
  'browser-profiles-loading': checked(
    'browser-profiles-loading',
    'demo,open:m1,settings:browserProfiles,browser-slow',
    async (page) => {
      await page.locator('[data-browser-profiles] [data-browser-loading]').waitFor();
      await pause(page, 500);
      same('the rows', await page.locator('[data-browser-profiles] [data-row-state]').count(), 0);
    },
  ),

  // Writes browser-file-entry-1-tree.png; the screenshot is the page's source in Edit, with the
  // header's button that opens it in the browser.
  'browser-file-entry': mock('demo,open:m1', async (page, { shot }) => {
    await pause(page, 600);
    await openFiles(page);
    for (const dir of ['docs', 'docs/previews']) {
      await page.locator(`[data-file-row="${dir}"]`).click();
      await pause(page, 300);
    }
    // The tree draws the rows in sight and a few more: it is scrolled down to the page.
    const file = page.locator('[data-file-row="docs/previews/page.html"]');
    const tree = page.locator('[data-files-panel] [data-tree-top]');
    for (let i = 0; i < 20 && (await file.count()) === 0; i++) {
      await tree.evaluate((el) => (el.scrollTop += el.clientHeight / 2));
      await pause(page, 100);
    }
    await file.scrollIntoViewIfNeeded();
    await file.click({ button: 'right' });
    await pause(page, 500);
    await shot('browser-file-entry-1-tree');
    await page.keyboard.press('Escape');
    await page.locator('[data-file-row="docs/previews/page.html"]').click();
    await page
      .locator('[data-file-tab][data-file-mode="edit"] [data-file-page]')
      .waitFor({ timeout: 10_000 });
    await pause(page, 900);
  }),
};
