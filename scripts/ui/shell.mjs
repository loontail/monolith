// Scenes of the shell: the window, its strip, the + menu, the side
// bar, the right panel's frame and the Inbox's place (the terminal's are in terminal.mjs). The walks with
// the keyboard and the measurements fail the run (FAIL) when the window does not do what it must.

import { offCorners } from '../lib/corners.mjs';
import {
  checked,
  mock,
  openFirstChat,
  openInbox,
  openPanel,
  pause,
  pickProject,
  pixel,
  press,
  ref,
  same,
} from './lib.mjs';

/** Clone a repository… from the project switcher, its list read. */
const openClone = async (page) => {
  await pause(page, 900);
  await page.locator('[data-side-bar] [data-side-row="project"]').click();
  await pause(page, 400);
  await page.locator('[data-pick-add][data-value="clone"]').click();
  await page.locator('[data-remote-repo]').first().waitFor({ timeout: 5000 });
  await pause(page, 300);
};
/** A repository of the list, picked, and what stands where it goes asked. */
const pickRepo = async (page, key) => {
  await page.locator(`[data-remote-repo="${key}"]`).click();
  await pause(page, 500);
};

// ---- What the shell measures, as the reference does ----

// One column under the title bar on the frame: its own pane, 8 px in from the frame's edges as the
// islands stand: the project's switcher in its own row at its head (its square, the name over the
// branch), and the rows under that, 8 px in from the pane's edges. Folded, it is gone.
const SIDE_BAR = {
  'side-bar': { w: 256, h: 856 },
  // As wide as the rows under it and as round, 8 px into the pane's 14; its square 6 in from its
  // side, top and foot (8 round, its own: as far in as the row's corner reaches).
  'side-switch': { w: 224, h: 40, radius: 6, pad: '0px 8px 0px 6px' },
  'side-row': { w: 224, h: 30, radius: 6 },
};
// The window's whole width, the side bar's toggle at its head, open or folded, and the tabs 6 px
// after it, the gap between everything in the row.
const TITLE = {
  'title-bar': { w: 1440, h: 44 },
  'title-left': { w: 47, h: 44 },
  'title-toggle': { w: 30, h: 30, radius: 8 },
  'title-terminal': { w: 30, h: 30, radius: 8 },
  'window-control': { w: 46, h: 44 },
  // A tab is a plate of 32 in the middle of the row, its four corners round, the one on screen as
  // the others, joined to no island. The head is as wide as what it shows (`tabs-steady`) and keeps
  // 120 px of a longer title where the row is short (`frame-narrow`).
  tab: { at: '[data-measure="tab"][aria-selected="false"]', h: 32, radius: 8 },
  'tab-head': { h: 32, radius: 8 },
  'the tab on screen': { at: '[data-tab-strip] [role="tab"][aria-selected="true"]', h: 32, radius: 8 },
  'tab-plus': { w: 30, h: 30, radius: 8 },
};
/** The row of islands, set into the frame: flush with the side bar, 8 px from the window's other edges. */
const SHEET = { content: { w: 1176, h: 848 } };
/** The main island on screen: the view's one, or the one the terminal stands in. */
const MAIN = '[data-island-main]:visible';
const WINDOW = { ...TITLE, ...SIDE_BAR, ...SHEET };
/** Beside a file or a document: its head; the four buttons stand in the frame row. */
const HEADER = {
  header: { h: 44 },
  'panel-button': { w: 30, h: 30, radius: 8 },
};
/** A chat's head is its own (ChatHead): of the frame row, the buttons alone. */
const BUTTONS = { 'panel-button': HEADER['panel-button'] };
const PANEL = { panel: { w: 392, h: 848 }, 'panel-header': { h: 44 } };
const PLUS_ROW = {
  at: '[data-measure="plus-menu"] [data-pick-row]:not([data-pick-add])',
  h: 30,
  radius: 6,
};
// Under glass a menu has no border, its rim inside it: 14 round, its rows and field 8 px in. Every
// step is as wide: a step that leads to another never changes its width. Three rows, 2 apart, and
// 8 over and under them.
const PLUS = {
  'plus-menu': { w: 330, h: 110, radius: 14 },
  'a row of the + menu': { ...PLUS_ROW, w: 314 },
};
const PLUS_FILE = {
  'plus-menu': { w: 330, radius: 14 },
  'plus-field': { w: 314, h: 30, radius: 6 },
  'a row of the + menu': { ...PLUS_ROW, w: 314 },
};
// A repository's row has a second line where it says what is wrong with it.
const PLUS_GIT = {
  'plus-menu': { w: 330, radius: 14 },
  'a row of the + menu': { at: PLUS_ROW.at, radius: PLUS_ROW.radius, w: 314 },
};

// ---- A strip with more tabs than fit ----

// One project's: another project's tab would bring that project's tabs.
const FILES = [
  'crates/pty/src/lib.rs',
  'crates/runtime/src/session.rs',
  'crates/runtime/src/lifecycle.rs',
  'crates/runtime/tests/resize.rs',
  'crates/bridge/src/hooks.rs',
  'README.md',
  'Cargo.toml',
];
const MANY = [
  'git=atlas',
  ...FILES.map((path) => `file=atlas/${path}`),
  'browser=localhost:5173',
  'browser=localhost:3000',
].join('+');

// ---- Checks ----

const tabIds = (page) =>
  page.locator('[role="tablist"] [data-tab-id]').evaluateAll((all) => all.map((el) => el.dataset.tabId));
export const activeTab = (page) =>
  page.locator('[data-tab-strip] [role="tab"][aria-selected="true"]').getAttribute('data-tab-id');
/** What has the focus: a tab, a row of the side bar, a panel's button, else its name. */
export const focus = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const { tabId, sideRow, panelButton } = el?.dataset ?? {};
    if (tabId) return `tab ${tabId}`;
    if (sideRow) return `row ${sideRow}`;
    if (panelButton) return `panel ${panelButton}`;
    return el?.getAttribute('aria-label') ?? el?.tagName ?? '';
  });
/** The room a tab's name has beyond its words, px: none at all, as a tab is never wider than what it shows. */
const spare = (page, selector) =>
  page.locator(selector).evaluate((tab) => {
    const name = tab.querySelector('[data-tab-name]');
    const texts = [...name.querySelectorAll(':scope > [data-cut-text]')];
    const range = document.createRange();
    let words = 8 * Math.max(0, texts.length - 1);
    for (const text of texts) {
      range.selectNodeContents(text);
      words += range.getBoundingClientRect().width;
    }
    return name.getBoundingClientRect().width - words;
  });
export const box = async (page, selector) => {
  const at = await page.locator(selector).first().boundingBox();
  if (!at) throw new Error(`${selector} is not on the page`);
  return at;
};
/**
 * What a click costs, from the event to the layout after it, ms: the middle of seven times. Between
 * them the window is put back by a click on `back`.
 */
const cost = (page, selector, back) =>
  page.evaluate(
    async ([to, from]) => {
      const rest = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 60)));
      const took = [];
      for (let i = 0; i < 7; i++) {
        document.querySelector(from).click();
        await rest();
        const start = performance.now();
        document.querySelector(to).click();
        await Promise.resolve();
        void document.body.offsetHeight;
        took.push(performance.now() - start);
        await rest();
      }
      return took.sort((a, b) => a - b)[3];
    },
    [selector, back],
  );

/**
 * Opens each chat, checks that its head is a pill with the chat's title and, where its tile has a
 * status, that status in the icon's place (else the chat's icon), and takes the head.
 */
async function heads(page, out, ids) {
  for (const id of ids) {
    await page.locator(`[data-side-list] [data-chat-row="${id}"]`).click();
    await pause(page, 700);
    const head = page.locator('[data-tab-head]');
    same(`${id}: the head`, await head.getAttribute('data-tab-id'), 'chat');
    const width = Math.round((await box(page, '[data-tab-head]')).width);
    same(`${id}: a tab of up to 320 px`, width <= 320, true);
    same(`${id}: no wider than its title`, (await spare(page, '[data-tab-head]')) < 0.5, true);
    // Its title, which its tooltip says whole.
    same(
      `${id}: its title`,
      (await page.locator('[data-tab-head] [data-tab-name]').innerText()).trim(),
      await head.getAttribute('data-tip'),
    );
    // One chat, one colour: the tile's status stands in the head's icon's place.
    const status = await page
      .locator(`[data-chat-row="${id}"] [data-chat-status]`)
      .getAttribute('data-chat-status');
    const mark = page.locator('[data-tab-head] [data-mark]');
    same(`${id}: as its tile`, (await mark.count()) ? await mark.getAttribute('data-mark') : 'none', status);
    same(
      `${id}: the chat's icon at rest`,
      await page.locator('[data-tab-head] svg.lucide-message-square').count(),
      status === 'none' ? 1 : 0,
    );
    await head.screenshot({
      path: out(`tabs-heads-${id}-${status}.png`),
      animations: 'disabled',
    });
  }
}

/** The focus is in an open card of the chat on screen, and stays there. */
const expectFocusInCard = async (page, what) => {
  const card = '[data-center-view="chat"]:not([inert]) [data-card-dock]';
  await page.locator(card).first().waitFor({ timeout: 10_000 });
  // What else wants the focus of a chat that opens has taken it by now.
  await pause(page, 700);
  const at = await page.evaluate(
    (sel) => (document.activeElement?.closest(sel) ? null : (document.activeElement?.outerHTML ?? 'nothing')),
    card,
  );
  if (at !== null) throw new Error(`${what}: the focus is not in the card but on ${at.slice(0, 120)}`);
};
/** The chat of the first tab. */
const shownChat = (page) =>
  page.locator('[data-center-view="chat"]:not([inert]) section[aria-label]').getAttribute('aria-label');
/** New folder… from the project switcher: Create waits for a name, then beacon: where it goes. */
const newFolder = async (page, shot) => {
  await pause(page, 900);
  await page.locator('[data-side-bar] [data-side-row="project"]').click();
  await pause(page, 400);
  await page.locator('[data-pick-add][data-value="new-folder"]').click();
  await pause(page, 500);
  // Without a name Create waits and says for what in its tooltip; the foot has no words of it.
  const create = page.locator('[role="dialog"] button[type="submit"]');
  same('what Create waits for', await create.getAttribute('data-tip'), 'Type a name');
  same('no words at the foot', await page.locator('[data-dialog-why]').count(), 0);
  if (shot) {
    await create.hover();
    await pause(page, 700);
    await shot('side-new-folder-empty');
  }
  await page.locator('[data-new-folder-name]').fill('beacon');
  await pause(page, 200);
  same(
    'where it goes',
    await page.locator('[data-new-folder-place] [data-folder-hint]').innerText(),
    'Makes C:\\src\\beacon',
  );
};

/**
 * The database could not be opened: its strip is an island of its own over the row, as wide as the
 * row, 8 px of the frame between it and the islands under it; the tab on screen, the chosen plate on
 * the frame, is lighter than the frame and meets none of them.
 */
const problemTab = (name, look) =>
  checked(name, `ref,open:done,tabs:git=atlas+chat,storage-failed${look}`, async (page) => {
    await pause(page, 900);
    const strip = await box(page, '[data-problems]');
    const row = await box(page, '[data-islands]');
    const main = await box(page, MAIN);
    const tab = await box(page, '[data-tab-strip] [role="tab"][aria-selected="true"]');
    same(
      'the strip over the row',
      { top: Math.round(strip.y), width: Math.round(strip.width - row.width), gap: Math.round(main.y - strip.y - strip.height) },
      { top: 44, width: 0, gap: 8 },
    );
    const frame = await pixel(page, tab.x + tab.width / 2, 2);
    const plate = await pixel(page, tab.x + tab.width / 2, tab.y + 3);
    if (!plate.every((c, i) => c > frame[i] + 4))
      throw new Error(`the tab on screen: ${plate}, not lighter than the frame's ${frame}`);
    near('between the tab and the strip, the frame', await pixel(page, tab.x + tab.width / 2, strip.y - 2), frame);
  });

/** Two colours within a few steps of each other (a shadow's last tint, a rounding). */
const near = (what, at, want, by = 6) => {
  if (at.some((c, i) => Math.abs(c - want[i]) > by)) throw new Error(`${what}: ${at}, not ${want}`);
};

/** A colour's relative luminance, 0 to 1, as WCAG measures it. */
const luminance = (rgb) => {
  const linear = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
};

export const scenes = {
  ...ref('work', { sizes: { ...WINDOW, ...BUTTONS, ...PANEL } }),
  ...ref('plus', { sizes: { ...WINDOW, ...BUTTONS, ...PLUS } }),
  ...ref('plusf', { sizes: { ...WINDOW, ...BUTTONS, ...PLUS_FILE } }),
  ...ref('plusg', { sizes: { ...WINDOW, ...BUTTONS, ...PLUS_GIT } }),
  ...ref('tabs', { sizes: WINDOW }),
  // Folded: no side bar, its toggle at the head of the title bar; the sheet 8 px from all three edges.
  ...ref('bare', { sizes: { ...TITLE, content: { w: 1424, h: 848 }, ...BUTTONS } }),
  ...ref('inbox', { sizes: WINDOW }),
  ...ref('new', { sizes: WINDOW }),
  ...ref('files', { sizes: { ...WINDOW, ...BUTTONS, ...PANEL } }),
  ...ref('term', { sizes: { ...WINDOW, ...BUTTONS, ...PANEL } }),

  // The running app.
  home: async () => {},
  inbox: async (page) => {
    await page.locator('[data-side-row="inbox"]').click();
    await pause(page);
  },
  tooltip: async (page) => {
    await page.locator('[data-measure="title-toggle"]').hover();
    await pause(page, 700);
  },
  narrow: async (page, { resize }) => {
    await resize(900, 560);
    await pause(page, 400);
  },
  'narrow-chat': async (page, { resize }) => {
    await resize(900, 560);
    await openFirstChat(page);
    await openPanel(page, 'agents');
  },

  // The side bar's lists and states.
  'side-chats': mock('card-permission,open:m2', (page) => pause(page, 700)),
  // Folded: no side bar; its toggle heads the title bar, the tabs right after it.
  'side-collapsed': mock('card-permission,open:m6', async (page) => {
    await pause(page, 500);
    await page.locator('[data-side-toggle]').click();
    await pause(page, 300);
    same('no side bar', await page.locator('[data-side-bar]').count(), 0);
    same('the toggle in the title bar', await page.locator('header [data-side-toggle]').count(), 1);
  }),
  // Folded or not, wide or narrow: a file's head's first thing (its path) stands 18 px in from its
  // island's edge, over the editor's gutter, the head at the island's top. A chat's head is glass over
  // its transcript, which runs under it to the island's top; its account's mark stands over the
  // column's first letter (the chip a pill's 4 px before it), wide or narrow.
  'header-under-tabs': checked(
    'header-under-tabs',
    'ref,open:done,bare,tabs:file=atlas/crates/runtime/src/session.rs+chat',
    async (page, { resize }) => {
      await pause(page, 900);
      const sheet = () => box(page, MAIN);
      const inside = async (what) => {
        await pause(page, 400);
        const first = await page
          .locator('[data-measure="header"]:visible')
          .first()
          .evaluate((el) => el.firstElementChild.getBoundingClientRect().x);
        same(`${what}: 18 px in from the island, on the gutter`, Math.round(first - (await sheet()).x), 18);
      };
      const headed = async (what) => {
        await pause(page, 400);
        const chat = '[data-center-view="chat"]:not([inert])';
        const head = await box(page, `${chat} [data-chat-head]`);
        const chip = await box(page, `${chat} [data-chat-head] [data-account-chip]`);
        const log = await box(page, `${chat} [role="log"]`);
        const island = await sheet();
        // The column's first letter: a row's start past its own padding.
        const letter = await page.locator(`${chat} [role="log"] [data-key]`).first().evaluate((row) => {
          return row.getBoundingClientRect().x + parseFloat(getComputedStyle(row).paddingLeft);
        });
        same(
          `${what}: its head at the island's top and over the transcript, which runs under it to the island's top, its account's mark over the column's first letter`,
          [
            Math.round(head.y - island.y),
            await page.locator(`${chat} [data-chat-head]`).getAttribute('data-over'),
            Math.round(log.y - island.y),
            Math.round(letter - (chip.x + 4)),
          ],
          [0, '', 0, 0],
        );
      };
      same('no side bar', await page.locator('[data-side-bar]').count(), 0);
      same('the island 8 px from the window’s left', Math.round((await sheet()).x), 8);
      await headed('a chat');
      await page.locator('[data-tab-kind="file"]').click();
      await inside('a file');
      await resize(900, 560);
      await inside('a file, narrow');
      await page.locator('header [data-side-toggle]').click();
      await inside('with the side bar');
      same('the island flush with the side bar', Math.round((await sheet()).x), 256);
      await page.locator('[data-tab-head]').click();
      await headed('a chat, narrow, with the side bar');
    },
  ),
  'side-marks': mock('sidebar-states,unseen:m3', (page) => pause(page, 500)),
  // The rhythm of the side bar: its pane right under the band, level with the islands' top and foot
  // edges and 8 px in from the window's left; the switcher's two lines in their own row at the
  // pane's head, its square where the rows' icons stand; more room between its blocks and its groups
  // than inside them (8 under the switcher, 14 over the list, 12 over a group's name after another
  // group, Settings 8 over the pane's foot), a group's name nearer its rows than what is over it, and
  // every chat's title where its group's name starts, with a status or without (a status follows the
  // title, before the account).
  'side-rhythm': checked('side-rhythm', 'ref,open:done', async (page) => {
    await pause(page, 900);
    const side = '[data-side-bar]';
    const at = (selector) => box(page, `${side} ${selector}`);
    const bar = await box(page, side);
    const gap = (over, under) => Math.round(under.y - (over.y + over.height));
    const band = await box(page, 'header [data-measure="title-left"]');
    const pane = await at('[data-side-pane]');
    const head = await at('[data-measure="side-switch"]');
    const first = await at('[data-side-row="new"]');
    const inbox = await at('[data-side-row="inbox"]');
    const pinned = await at('[data-side-label="pinned"]');
    const chats = await at('[data-side-label="chats"]');
    const settings = await at('[data-side-row="settings"]');
    const rows = await page
      .locator(`${side} [data-side-list] [data-chat-row]`)
      .evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map((r) => ({ y: r.y, height: r.height })));
    const lastPinned = rows.filter((r) => r.y < chats.y).at(-1);
    const sheet = await box(page, MAIN);
    same(
      'the pane under the band, level with the islands, 8 px in from the frame’s edges',
      {
        top: gap(band, pane),
        level: [Math.round(pane.y - sheet.y), Math.round(pane.y + pane.height - (sheet.y + sheet.height))],
        sides: [Math.round(pane.x - bar.x), Math.round(bar.x + bar.width - (pane.x + pane.width))],
        foot: Math.round(bar.y + bar.height - (pane.y + pane.height)),
      },
      { top: 0, level: [0, 0], sides: [8, 8], foot: 8 },
    );
    same(
      'the room between the blocks',
      {
        band: gap(head, first),
        list: gap(inbox, pinned),
        group: lastPinned ? gap(lastPinned, chats) : null,
        settings: Math.round(pane.y + pane.height - (settings.y + settings.height)),
      },
      { band: 8, list: 12, group: 12, settings: 8 },
    );
    // The switcher at the pane's head, 8 px in from its top and sides as the rows under it are; its
    // square in its 14 round corner, 6 in from its side as from its top and foot, 4 px before the
    // rows' icons; the name over the branch.
    const square = await at('[data-side-row="project"] [data-project-mark]');
    const icon = await at('[data-side-row="new"] svg');
    same(
      'the switcher at the pane’s head',
      {
        top: Math.round(head.y - pane.y),
        height: Math.round(head.height),
        left: Math.round(head.x - pane.x),
        width: Math.round(head.width),
        square: Math.round(square.x - icon.x),
      },
      { top: 8, height: 40, left: 8, width: 224, square: -4 },
    );
    const name = await at('[data-side-row="project"] [data-project-name]');
    const branch = await at('[data-side-row="project"] [data-project-branch]');
    same('the branch under the name', Math.round(branch.y - (name.y + name.height)) >= 0 && branch.x <= name.x + 1, true);
    // A group's words: 6 px over its first row (4 under them, the gap 2).
    const under = await page
      .locator(`${side} [data-side-label="chats"]`)
      .evaluate((el) => getComputedStyle(el).paddingBottom);
    const firstChat = rows.find((r) => r.y > chats.y);
    same(
      'a group’s words over its rows',
      { under, gap: firstChat ? gap(chats, firstChat) : null },
      { under: '4px', gap: 2 },
    );
    /** Where a row's words start, px from the edge of the side bar's pane. */
    const startOf = (selector) =>
      page.locator(`${side} ${selector}`).evaluateAll(
        (all, left) =>
          all.map((el) => {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
              acceptNode: (node) => (node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
            });
            const text = walker.nextNode();
            const range = document.createRange();
            if (text) range.selectNodeContents(text);
            return Math.round(range.getBoundingClientRect().x - left);
          }),
        pane.x,
      );
    const titles = await startOf('[data-chat-row] [data-chat-status]');
    // 10 px after its icon, as every row's words are.
    same('New chat’s words', await startOf('[data-side-row="new"]'), [44]);
    same('the groups’ names', await startOf('[data-side-label]'), [18, 18]);
    same('every chat’s title', titles, titles.map(() => 18));
    const marked = await page.locator(`${side} [data-chat-row][data-chat-mark]`).count();
    const plain = await page.locator(`${side} [data-chat-row]:not([data-chat-mark])`).count();
    if (marked === 0 || plain === 0) throw new Error(`${marked} titles with a status, ${plain} without`);
    // A status stands after its title, in one column at the row's end: the account takes no room (at
    // rest it is clipped away whole and only read out, never only made clear, which would draw it in
    // a layer of its own over a working chat's spinner); under the pointer it stands over the status,
    // ⋯ before it, over the title's end, which fades there: nothing in the line moves or is cut again.
    const ends = await page.locator(`${side} [data-chat-row][data-chat-mark]`).evaluateAll((all) =>
      all.map((row) => {
        const title = row.querySelector('[data-tile-title]')?.getBoundingClientRect();
        const mark = row.querySelector('[data-mark]')?.getBoundingClientRect();
        const account = row.querySelector('[data-chat-account]');
        const style = account && getComputedStyle(account);
        return title &&
          mark &&
          style &&
          title.right <= mark.left &&
          style.position === 'absolute' &&
          style.clipPath !== 'none' &&
          style.opacity === '1'
          ? Math.round(row.getBoundingClientRect().right - mark.right)
          : null;
      }),
    );
    same(
      'each status at its row’s end, its account clipped away at rest',
      ends,
      ends.map(() => ends[0] ?? 0),
    );
    if ((ends[0] ?? 99) > 12) throw new Error(`the status stands ${ends[0]} px from its row's end`);
    const withMark = page.locator(`${side} [data-chat-row][data-chat-mark]`).first();
    /** The title's and the status's boxes, and where the account stands from the status. */
    const parts = () =>
      withMark.evaluate((row) => {
        const box = (el) => {
          const b = el?.getBoundingClientRect();
          return b ? [b.left, b.width, b.top, b.height].map((v) => Math.round(v * 4) / 4) : null;
        };
        const mark = row.querySelector('[data-mark]');
        const account = row.querySelector('[data-account-avatar]')?.getBoundingClientRect();
        return {
          title: box(row.querySelector('[data-tile-title]')),
          mark: box(mark),
          row: box(row),
          account: account && mark ? Math.round(account.left - mark.getBoundingClientRect().left) : null,
        };
      });
    const rest = await parts();
    await withMark.hover();
    await pause(page, 200);
    const hovered = await parts();
    same('under the pointer, the account over the status', hovered.account, 0);
    same('under the pointer, the title, the status and the row as at rest', { ...hovered, account: 0 }, {
      ...rest,
      account: 0,
    });
    await page.mouse.move(0, 0);
  }),
  // The switcher's list: the pinned projects, then the others by use, each once.
  'side-switch': mock('ref,open:done', async (page) => {
    await pause(page, 900);
    await page.locator('[data-side-bar] [data-side-row="project"]').click();
    await pause(page, 400);
  }),
  // A folder that holds several repositories says where it stands, not a branch of one of them.
  'side-switch-repos': checked('side-switch-repos', 'ref,open:done,git-repos', async (page) => {
    await pause(page, 900);
    const switcher = page.locator('[data-side-bar] [data-side-row="project"]');
    same('the folder it stands in', await switcher.locator('[data-project-folder]').innerText(), 'C:\\src');
    same('no branch', await switcher.locator('[data-project-branch]').count(), 0);
  }),
  'side-switch-many': mock('many,proj-pins', async (page) => {
    await pause(page, 600);
    await page.locator('[data-side-bar] [data-side-row="project"]').click();
    await pause(page, 400);
  }),
  // The switcher on macOS (the window as WKWebView names it): the traffic lights take the band's
  // left before the toggle, and the switcher keeps its own whole row at the head of the side bar's
  // pane under the band, as on Windows (before): the square, the name over the branch, the count of
  // the other projects' waiting chats and the sign that it opens a list.
  'side-switch-mac': checked('side-switch-mac', 'ref,open:working,tabs:git=atlas+chat', async (page) => {
    await pause(page, 900);
    const switcher = '[data-side-row="project"]';
    const sign = `${switcher} [data-switch-sign]`;
    const whole = async () => {
      const bar = await box(page, '[data-side-bar]');
      const band = await box(page, '[data-measure="title-left"]');
      const at = await box(page, switcher);
      return {
        under: Math.round(at.y - (band.y + band.height)),
        row: [Math.round(at.x - bar.x), Math.round(at.width)],
        sign: await page.locator(sign).isVisible(),
        count: await page.locator(`${switcher} [data-switch-others]`).isVisible(),
      };
    };
    const want = { under: 8, row: [16, 224], sign: true, count: true };
    same('Windows: the switcher’s own row', await whole(), want);
    // The scenes after it are Windows' again: the page's own name comes back before their reload.
    const own = await page.evaluate(() => navigator.userAgent);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Emulation.setUserAgentOverride', {
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      });
      await page.reload({ waitUntil: 'load' });
      await page.locator(switcher).waitFor();
      await pause(page, 900);
      same('no caption buttons', await page.locator('[data-measure="window-control"]').count(), 0);
      const toggle = await box(page, '[data-measure="title-left"] [data-side-toggle]');
      same('the toggle after the traffic lights', Math.round(toggle.x), 96);
      same('the switcher’s own row', await whole(), want);
      const at = await box(page, switcher);
      const name = await box(page, `${switcher} [data-project-name]`);
      const branch = await box(page, `${switcher} [data-project-branch]`);
      const count = await box(page, `${switcher} [data-switch-others]`);
      same(
        'the name over the branch, both before the count',
        {
          under: branch.y >= name.y + name.height - 0.5 && branch.y + branch.height <= at.y + at.height + 0.5,
          before: Math.max(name.x + name.width, branch.x + branch.width) <= count.x + 0.5,
        },
        { under: true, before: true },
      );
    } finally {
      await cdp.send('Emulation.setUserAgentOverride', { userAgent: own });
      await cdp.detach();
    }
  }),
  // A project added: Open a folder… takes the system's picker (the mocks answer at once), then the
  // new project's card over its New chat; the pencil on its square opens the icon editor over it.
  'side-project-added': checked('side-project-added', 'ref,open:done', async (page, { shot }) => {
    await pause(page, 900);
    await page.locator('[data-side-bar] [data-side-row="project"]').click();
    await pause(page, 400);
    same('three ways to add one', await page.locator('[data-switch-adds] [data-pick-add]').count(), 3);
    await page.locator('[data-pick-add][data-value="add-project"]').click();
    await pause(page, 700);
    same('its card', await page.locator('[data-added-project]').count(), 1);
    same('named as its folder', await page.locator('[data-added-name]').inputValue(), 'picked');
    same('the side bar shows it', await page.locator('[data-side-bar] [data-project-name]').innerText(), 'picked');
    await shot('side-project-added-card');
    await page.locator('[data-added-icon] [data-mark-pen]').click();
    await pause(page, 600);
    same('the icon editor over the card', await page.locator('[data-icon-editor="project"]').count(), 1);
    await shot('side-project-added-icon');
  }),
  // New folder…: beside the project shown, a name (side-new-folder); Create makes it, shows it and
  // its card (side-new-folder-made).
  'side-new-folder': checked('side-new-folder', 'ref,open:done', (page, { shot }) => newFolder(page, shot)),
  'side-new-folder-made': checked('side-new-folder-made', 'ref,open:done', async (page) => {
    await newFolder(page);
    await page.locator('[data-new-folder-name]').press('Enter');
    await pause(page, 700);
    same('its card', await page.locator('[data-added-name]').inputValue(), 'beacon');
  }),
  // Clone a repository…: Your repositories of the Git profile beside the tabs, a pick, where it goes
  // (In, beside the project shown, and the repository's name); the same of a typed address.
  'side-clone': checked('side-clone', 'ref,open:done', async (page, { shot }) => {
    await openClone(page);
    await pickRepo(page, 'h-personal-github:atlas-dev/atlas-docs');
    // The picked row is a plate 8 px in from the list's border on each side, as a list's rows stand
    // (the list's inset), 6 round as a menu's row.
    same(
      'the picked row in the list',
      await page.locator('[data-remote-list]').evaluate((list) => {
        const row = list.querySelector('[data-remote-repo][aria-pressed="true"]');
        if (!row) return null;
        const [l, r] = [list.getBoundingClientRect(), row.getBoundingClientRect()];
        const border = parseFloat(getComputedStyle(list).borderLeftWidth);
        const radius = (el) => parseFloat(getComputedStyle(el).borderTopLeftRadius);
        return {
          inset: [Math.round(r.left - l.left - border), Math.round(l.right - border - r.right)],
          round: radius(row) === 6,
        };
      }),
      { inset: [8, 8], round: true },
    );
    same('the name', await page.locator('[data-clone-name]').inputValue(), 'atlas-docs');
    same('where it goes', await page.locator('[data-clone-into]').innerText(), 'Makes C:\\src\\atlas-docs');
    same('Clone', await page.locator('[data-clone-do]').isDisabled(), false);
    await shot('side-clone-form');
  }),
  // A folder of that name has files in it: Clone waits, the next free name is one click.
  'side-clone-taken': checked('side-clone-taken', 'ref,open:done', async (page, { shot }) => {
    await openClone(page);
    await pickRepo(page, 'h-personal-github:loontail-labs/launcher');
    await page.locator('[data-clone-taken]').waitFor({ timeout: 3000 });
    const why = await page.locator('[data-clone-do]').getAttribute('data-tip');
    same('why in Clone’s tooltip', why, 'Pick another name');
    same('no words at the foot', await page.locator('[data-dialog-why]').count(), 0);
    same('the free name', (await page.locator('[data-clone-free]').innerText()).trim(), 'Use launcher-2');
    await shot('side-clone-taken');
    await page.locator('[data-clone-free]').click();
    await pause(page, 500);
    same('taken', await page.locator('[data-clone-name]').inputValue(), 'launcher-2');
    same('where it goes', await page.locator('[data-clone-into]').innerText(), 'Makes C:\\src\\launcher-2');
  }),
  'side-clone-address': checked('side-clone-address', 'ref,open:done', async (page) => {
    await openClone(page);
    await page.locator('[data-clone-tabs]').getByText('Address', { exact: true }).click();
    await page.locator('input[data-git-address]').fill('https://github.com/team/lighthouse.git');
    await pause(page, 500);
    same('the name', await page.locator('[data-clone-name]').inputValue(), 'lighthouse');
    same('where it goes', await page.locator('[data-clone-into]').innerText(), 'Makes C:\\src\\lighthouse');
    // An empty folder of that name takes the clone.
    await page.locator('input[data-git-address]').fill('https://github.com/team/harbor.git');
    await pause(page, 500);
    same(
      'into the empty one',
      await page.locator('[data-clone-into]').innerText(),
      'C:\\src\\harbor, an empty folder: the clone goes into it',
    );
    same('Clone', await page.locator('[data-clone-do]').isDisabled(), false);
  }),
  // In: the folders the projects live in, and Choose another folder….
  'side-clone-in': mock('ref,open:done', async (page) => {
    await openClone(page);
    await page.locator('[data-clone-place]').click();
    await pause(page, 400);
  }),
  // A Git profile without an integration: how to connect one, and the address instead.
  'side-clone-none': checked('side-clone-none', 'ref,open:done', async (page) => {
    await openClone(page);
    await page.locator('[data-clone-profile] [data-identity-picker]').click();
    await page.getByRole('menuitemradio', { name: /^Work/u }).click();
    await page.locator('[data-clone-nothing]').waitFor({ timeout: 3000 });
    await pause(page, 300);
    same('the kind', await page.locator('[data-clone-nothing]').getAttribute('data-clone-nothing'), 'noHosts');
  }),
  // The menu of the project, on the switcher and on a row of its list, and of a chat.
  'side-menus': mock('ref,open:done', async (page, { shot }) => {
    await pause(page, 900);
    await page.locator('[data-side-bar] [data-side-row="project"]').click({ button: 'right' });
    await pause(page, 400);
    await shot('side-menus-project');
    await press(page, 'Escape');
    await page.locator('[data-side-bar] [data-side-row="project"]').click();
    await page.locator('[data-project-switch] [data-value="billing-api"]').click({ button: 'right' });
    await pause(page, 400);
    await shot('side-menus-switch');
    await press(page, 'Escape', 'Escape');
    await page.locator('[data-chat-tile="decide"]').hover();
    await pause(page, 300);
    await shot('side-menus-hover');
    await page.locator('[data-chat-tile="decide"] [data-chat-menu]').click();
    await pause(page, 400);
  }),
  // A pinned project moved above the other with Alt and Up: the keys stay on it, the list stays.
  'side-move': checked('side-move', 'ref,open:done', async (page) => {
    await pause(page, 900);
    await page.locator('[data-side-bar] [data-side-row="project"]').click();
    await pause(page, 300);
    const pinned = () =>
      page
        .locator('[data-project-switch] [role="group"][aria-labelledby]')
        .first()
        .locator('[data-pick-row]')
        .evaluateAll((all) => all.map((el) => el.dataset.value));
    same('the pinned first', (await pinned()).slice(0, 2), ['atlas', 'billing-api']);
    await press(page, 'ArrowDown', 'Alt+ArrowUp');
    await pause(page, 400);
    same('moved above', (await pinned()).slice(0, 2), ['billing-api', 'atlas']);
    same(
      'the keys stay on it',
      await page.locator('[data-project-switch] [aria-selected="true"]').getAttribute('data-value'),
      'billing-api',
    );
    await press(page, 'Escape');
    same(
      'the list it showed',
      await page.locator('[data-project-head]').getAttribute('data-project-head'),
      'atlas',
    );
  }),
  // Renaming in place: a project's name in the switcher (Rename of a row's menu in its list, F2; never
  // a double click), a chat's title on its tile and, by F2 on its head tab, there. The
  // text itself takes the caret, all of it selected and the caret at its start, so a long one stays
  // where its label stood; Esc and Enter give the keys back to what started it.
  'side-rename': checked('side-rename', 'ref,open:done', async (page, { shot }) => {
    await pause(page, 900);
    const caret = (selector) =>
      page
        .locator(selector)
        .evaluate((el) => [el.value, el.selectionStart, el.selectionEnd, document.activeElement === el]);
    const end = (text) => [text, 0, text.length, true];
    const switcher = page.locator('[data-side-bar] [data-side-row="project"]');
    await switcher.click();
    await page.locator('[data-project-switch] [data-value="billing-api"]').click({ button: 'right' });
    await pause(page, 300);
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await pause(page, 500);
    same('the menu’s Rename', await caret('[data-project-name-field]'), end('billing-api'));
    same(
      'in the switcher, which shows it',
      await page.locator('[data-project-head]').getAttribute('data-project-head'),
      'billing-api',
    );
    same('no list, no dialog', await page.locator('[data-project-switch], [data-project-look]').count(), 0);
    await shot('side-rename-project');
    await press(page, 'Escape');
    same('Esc gives the keys to the switcher', await focus(page), 'row project');
    await press(page, 'F2');
    await pause(page, 300);
    same('F2 on the switcher', await caret('[data-project-name-field]'), end('billing-api'));
    await press(page, 'Escape');
    // A double click is no rename: no name turns into a field under the pointer.
    await page.locator('[data-project-name]').dblclick();
    await pause(page, 400);
    same('a double click on the name', await page.locator('[data-project-name-field]').count(), 0);
    await press(page, 'Escape');
    // A chat's tile: ⋯ › Rename, then Enter.
    const tile = page.locator('[data-side-list] [data-chat-tile]').first();
    const id = await tile.getAttribute('data-chat-tile');
    const title = (await tile.locator('[data-chat-row] .truncate').first().innerText()).trim();
    await tile.hover();
    await page.locator(`[data-chat-tile="${id}"] [data-chat-menu]`).click();
    await pause(page, 300);
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await pause(page, 500);
    same('a tile’s Rename', await caret('[data-chat-title-field]'), end(title));
    await shot('side-rename-chat');
    // Typed past the tile's width after End, the caret at the end stays in view; the long title
    // renamed again (F2 on the tile) opens at its start, where its label stood.
    const more = ' 2, with words enough to run past the tile';
    const atEnd = () =>
      page
        .locator('[data-chat-title-field]')
        .evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollLeft + el.clientWidth >= el.scrollWidth - 1);
    const atStart = () =>
      page
        .locator('[data-chat-title-field]')
        .evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollLeft === 0);
    await press(page, 'End');
    await page.keyboard.type(more);
    same('the caret in view while typed', await atEnd(), true);
    await press(page, 'Enter');
    await pause(page, 500);
    same('saved', (await tile.locator('[data-chat-row] .truncate').first().innerText()).trim(), `${title}${more}`);
    same('Enter gives the keys back', await focus(page), `row chat:${id}`);
    await press(page, 'F2');
    await pause(page, 400);
    same('F2 on the tile', await caret('[data-chat-title-field]'), end(`${title}${more}`));
    same('a long title opens at its start', await atStart(), true);
    await shot('side-rename-long');
    await press(page, 'Escape');
    // The chat's head tab is its title: F2 on it renames the chat there, a double click does not.
    const head = page.locator('[data-tab-strip] [data-tab-id="chat"]');
    const named = (await head.getAttribute('aria-label')).split(',')[0];
    await head.dblclick();
    await pause(page, 300);
    same('a double click on the head', await page.locator('[data-tab-head] [data-chat-title] input').count(), 0);
    same('the head has the keys', await focus(page), 'tab chat');
    await press(page, 'F2');
    await pause(page, 300);
    same('F2 on the head', await caret('[data-tab-head] [data-chat-title] input'), end(named));
    await shot('side-rename-header');
    await press(page, 'Escape');
  }),
  // The icon of a project: its dialog from the switcher's menu, and from a row's. The editor stands as
  // far in from both of its edges, and nothing scrolls sideways.
  'side-look': checked('side-look', 'ref,open:done', async (page) => {
    await pause(page, 900);
    await page.locator('[data-side-bar] [data-side-row="project"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Change icon…' }).click();
    await pause(page, 500);
    const dialog = await box(page, '[data-project-look]');
    const editor = await box(page, '[data-project-look] [data-icon-editor]');
    same(
      'the editor’s room at both sides',
      [Math.round(editor.x - dialog.x), Math.round(dialog.x + dialog.width - editor.x - editor.width)],
      [21, 21],
    );
    same(
      'no sideways scroll',
      await page
        .locator('[data-project-look] [data-dialog-body]')
        .evaluate((el) => el.scrollWidth - el.clientWidth),
      0,
    );
  }),
  'side-look-letters': mock('ref,open:done', async (page) => {
    await pause(page, 900);
    await page.locator('[data-side-bar] [data-side-row="project"]').click();
    await page.locator('[data-project-switch] [data-value="billing-api"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Change icon…' }).click();
    await pause(page, 500);
  }),
  // The side bar's Inbox row opens the Inbox's page in the centre: what needs the user, what runs,
  // what stopped and what finished unread, over every project. The column keeps the project's chats.
  'side-inbox': checked('side-inbox', 'ref,open:done', async (page, { shot }) => {
    await pause(page, 900);
    const tiles = await page.locator('[data-side-list] [data-chat-row]').count();
    await page.locator('[data-side-row="inbox"]').click();
    await page.locator('[data-inbox]').first().waitFor({ timeout: 5000 });
    await pause(page, 500);
    same('its row', await page.locator('[data-side-row="inbox"]').getAttribute('aria-current'), 'page');
    same('the Inbox tab', await page.locator('[data-tab-strip] [data-tab-id="inbox"]').count(), 1);
    same('the switcher stays', await page.locator('[data-project-head]').count(), 1);
    same('the column keeps its chats', await page.locator('[data-side-list] [data-chat-row]').count(), tiles);
    const groups = await page
      .locator('[data-inbox] [data-inbox-group]')
      .evaluateAll((all) => all.map((el) => el.dataset.inboxGroup));
    same('its groups start', groups.slice(0, 2), ['needsYou', 'running']);
    if (!groups.includes('stopped')) throw new Error(`no Stopped among ${groups.join(', ')}`);
    await shot('side-inbox-page');
  }),
  // A project's archived chats, under "Archived N" at the end of its list.
  'side-archived': mock('archived,open:m1', async (page) => {
    await pause(page, 700);
    await page.locator('[data-side-row^="archived:"]').first().click();
    await pause(page, 400);
  }),
  // Nothing is concluded before the lists are read: no tab, an empty centre with its spinner.
  'window-loading': checked('window-loading', 'chats-slow', async (page) => {
    await page.locator('[data-center-loading]').waitFor();
    same('tabs', await tabIds(page), []);
    same('views', await page.locator('[data-tab-view]').count(), 0);
    same('rows that show it', await page.locator('[data-side-row][aria-current]').count(), 0);
    same(
      'the side bar',
      await page.locator('[data-measure="side-bar"] [role="status"]').innerText(),
      'Loading…',
    );
    // Its layout box: the one on screen turns, a page's size, in the middle of the centre.
    const spinner = await page
      .locator('[data-center-loading] [data-spinner]')
      .evaluate((el) => {
        const box = el.getBoundingClientRect();
        const room = el.closest('[data-center-loading]').getBoundingClientRect();
        const off = Math.hypot(
          box.x + box.width / 2 - (room.x + room.width / 2),
          box.y + box.height / 2 - (room.y + room.height / 2),
        );
        return [el.offsetWidth, el.offsetHeight, off <= 1];
      });
    same('its size, and in the middle', spinner, [16, 16, true]);
  }),
  'side-failed': mock('lists-locked', (page) => pause(page, 500)),
  'side-keys': checked('side-keys', 'ref,open:done', async (page) => {
    await pause(page, 900);
    await page.locator('[data-side-row="search"]').focus();
    await press(page, 'ArrowDown');
    same('the row under Search', await focus(page), 'row inbox');
    await press(page, 'ArrowDown');
    const first = await page.locator('[data-side-list] [data-side-row]').first().getAttribute('data-side-row');
    same('the first chat under Inbox', await focus(page), `row ${first}`);
    await press(page, 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp');
    same('the switcher over New chat', await focus(page), 'row project');
    await press(page, 'Enter');
    same('Enter opens it', await page.locator('[data-project-switch]').count(), 1);
    // The pinned ones first, then the most recently used: 3 picks the third.
    await press(page, '3');
    await pause(page, 300);
    same(
      'its digit picks a project',
      await page.locator('[data-project-head]').getAttribute('data-project-head'),
      'loontail-launcher',
    );
    same('and shows its chats', await page.locator('[data-side-list] [data-chat-row]').count(), 1);
    await page.locator('[data-side-row="inbox"]').focus();
    await press(page, 'ArrowDown', 'Enter');
    same(
      'Enter on a chat',
      await page.locator('[data-chat-row][aria-current]').getAttribute('data-chat-row'),
      'tray',
    );
    await page.locator('[data-side-row="inbox"]').focus();
    await press(page, 'End');
    same('End', await focus(page), 'row settings');
    // The pane's head: its toggle is the title row's.
    await press(page, 'Home');
    same('Home', await focus(page), 'row project');
    // One tab stop in the list, whatever its length.
    const stops = await page.locator('[data-side-list] [tabindex="0"]').evaluateAll((all) => all.length);
    same('the list’s tab stops', stops, 1);
  }),

  // The strip.
  // Scrolled to the document on screen at its end, the row fades at its start as it does at its end
  // (tabs-narrow-more): its room there clear, then the fade, so what is cut beside the head is gone
  // before it shows.
  'tabs-many': checked('tabs-many', `ref,open:done,tabs:${MANY},narrow`, async (page) => {
    await pause(page, 900);
    const start = await page
      .locator('[data-tab-docs]')
      .evaluate((el) => getComputedStyle(el).maskImage.split(/, (?=linear-gradient)/u)[0]);
    same(
      'its fade at the start',
      start,
      'linear-gradient(to left, rgb(0, 0, 0) calc(100% - 30px), rgba(0, 0, 0, 0) calc(100% - 6px))',
    );
  }),
  'tabs-all': mock(`ref,open:done,tabs:${MANY},narrow`, async (page) => {
    await pause(page, 900);
    await page.locator('[data-tab-overflow]').click();
    await pause(page, 400);
  }),
  'tabs-menu': mock('ref,open:done,tabs:git=atlas+file=atlas/Cargo.toml', async (page) => {
    await pause(page, 900);
    await page.locator('[data-tab-kind="file"]').click({ button: 'right' });
    await pause(page, 400);
  }),
  // Every project has its own tabs: every chat of it and its New chat show them at the head, a chat
  // of another project shows that project's, and the first one's come back with its chats.
  'tabs-per-project': checked(
    'tabs-per-project',
    'ref,open:done,tabs:git=atlas+file=atlas/Cargo.toml',
    async (page) => {
      await pause(page, 900);
      const kinds = async () => (await tabIds(page)).map((id) => id.split(/[:|]/)[0]);
      const head = () => page.locator('[data-tab-head]').getAttribute('data-tab-id');
      same('the project’s tabs', await kinds(), ['chat', 'git', 'file']);
      await page.locator('[data-side-list] [data-chat-row="working"]').click();
      await pause(page, 600);
      same('another chat of the project', await kinds(), ['chat', 'git', 'file']);
      same('at the head', await page.locator('[data-tab-head][data-tab-kind="chat"]').count(), 1);
      await page.locator('[data-side-row="new"]').click();
      await pause(page, 600);
      same('its New chat', await kinds(), ['new', 'git', 'file']);
      same('New chat at the head', await head(), 'new');
      same('no close mark', await page.locator('[data-tab-id="new"] [data-tab-close]').count(), 0);
      // Another project: picked in the switcher it shows its chats and its tabs, with its New chat
      // while none of its chats was open.
      await pickProject(page, 'billing-api');
      await pause(page, 400);
      same('a project never open', await kinds(), ['new']);
      await page.locator('[data-side-list] [data-chat-row="invoice"]').click();
      await pause(page, 600);
      same('another project’s tabs', await kinds(), ['chat']);
      // Picked again, a project comes on its New chat with its tabs.
      await pickProject(page, 'atlas');
      await pause(page, 400);
      same('the first project’s tabs', await kinds(), ['new', 'git', 'file']);
      await page.locator('[data-side-list] [data-chat-row="done"]').click();
      await pause(page, 600);
      same('the first project’s again', await kinds(), ['chat', 'git', 'file']);
      // Picked, a project always comes on its New chat, though one of its chats was open last.
      await pickProject(page, 'billing-api');
      await pause(page, 400);
      same('its New chat again', await kinds(), ['new']);
      // A chat of another project opened from Search brings that project in the switcher.
      await page.keyboard.press('Control+KeyK');
      await page.keyboard.type('Clamp terminal');
      await pause(page, 400);
      await page.keyboard.press('Enter');
      await pause(page, 600);
      same(
        'its project in the switcher',
        await page.locator('[data-project-head]').getAttribute('data-project-head'),
        'atlas',
      );
      // The project on screen picked again behind the Inbox page brings its New chat back.
      await openInbox(page);
      await pickProject(page, 'atlas');
      await pause(page, 400);
      same('from the Inbox, its New chat', await head(), 'new');
    },
  ),
  // Git of another project, from its row's menu in the switcher's list and from + › Git, opens
  // among that project's tabs.
  'tabs-other-git': checked('tabs-other-git', 'ref,open:done,tabs:git=atlas', async (page) => {
    await pause(page, 900);
    const kinds = async () => (await tabIds(page)).map((id) => id.split(/[:|]/)[0]);
    await page.locator('[data-side-bar] [data-side-row="project"]').click();
    await page.locator('[data-project-switch] [data-value="billing-api"]').click({ button: 'right' });
    await pause(page, 300);
    await page.getByRole('menuitem', { name: 'Open Git' }).click();
    await pause(page, 600);
    same('its tabs', await tabIds(page), ['new', 'git:billing-api']);
    // Back in the first project, its chat comes with its Git.
    await pickProject(page, 'atlas');
    await page.locator('[data-side-list] [data-chat-row="done"]').click();
    await pause(page, 600);
    same('back to the chat before', await kinds(), ['chat', 'git']);
    same('with its Git', (await tabIds(page))[1], 'git:atlas');
    // The + menu's Git is the project's in view, never another's: no project to pick there.
    await page.locator('[data-measure="tab-plus"]').click();
    await pause(page, 300);
    await page.locator('[data-pick-row][data-value="git"]').click();
    await pause(page, 600);
    same('no other project', await page.locator('[data-pick-row][data-value="billing-api"]').count(), 0);
    same('from the + menu', [await kinds(), await activeTab(page)], [['chat', 'git'], 'git:atlas']);
  }),
  // In Git each repository is a tab of its own: another one picked at the graph's head's start opens its
  // tab, named by it, and the first one stays with its own; going back to it shows its repository.
  'tabs-git-repos': checked(
    'tabs-git-repos',
    'ref,open:working,tabs:git=atlas,column:changes,git-repos',
    async (page) => {
      await page.locator('[data-git-tab]').first().waitFor({ timeout: 10_000 });
      await pause(page, 900);
      const named = async () => {
        const tabs = await page
          .locator('[data-tab-docs] [role="tab"][data-tab-kind="git"]')
          .evaluateAll((all) => all.map((el) => el.querySelector('[data-tab-name]')?.textContent?.trim()));
        const on = await page.locator('[data-tab-strip] [role="tab"][aria-selected="true"] [data-tab-name]').innerText();
        const crumb = await page.locator('[data-git-toolbar]:visible [data-git-repo-name]').first().innerText();
        return { tabs, on: on.trim(), crumb: crumb.trim() };
      };
      same('one tab', await named(), { tabs: ['atlas'], on: 'atlas', crumb: 'atlas' });
      const pick = async (name) => {
        await page.locator('[data-git-toolbar]:visible [data-git-repository="picker"]').click();
        await page.locator('[role="menu"]').getByRole('menuitemradio', { name: new RegExp(`^${name}(\\s|$)`, 'u') }).click();
        await pause(page, 700);
      };
      await pick('web');
      same('a tab of its own', await named(), { tabs: ['atlas', 'web'], on: 'web', crumb: 'web' });
      await pick('infra');
      same('a third', await named(), { tabs: ['atlas', 'web', 'infra'], on: 'infra', crumb: 'infra' });
      await page.locator('[data-tab-docs] [role="tab"][data-tab-kind="git"]').first().click();
      await pause(page, 700);
      same('back to the first', await named(), { tabs: ['atlas', 'web', 'infra'], on: 'atlas', crumb: 'atlas' });
      await pick('web');
      same('web again, no other tab', await named(), { tabs: ['atlas', 'web', 'infra'], on: 'web', crumb: 'web' });
    },
  ),
  'tabs-other-project': mock('ref,open:invoice,tabs:file=billing-api/README.md', async (page) => {
    await pause(page, 900);
  }),
  // The head in each state: the chat's title, its status in the icon's place; New chat's icon and
  // name, and no close mark.
  'tabs-heads': checked('tabs-heads', 'ref,open:sketch,tabs:file=atlas/README.md', async (page, { out }) => {
    await pause(page, 900);
    await heads(page, out, ['sketch', 'working', 'decide', 'done']);
    await page.locator('[data-side-row="new"]').click();
    await pause(page, 700);
    // New chat's icon where a document has its own and its name; as the chat, it never closes.
    const head = await box(page, '[data-tab-head]');
    same('New chat at the head', await page.locator('[data-tab-head]').getAttribute('data-tab-id'), 'new');
    const icon = await box(page, '[data-tab-head] svg.lucide-message-square-plus');
    same('its icon where a document has its own', Math.round(icon.x - head.x), 10);
    same('its name', (await page.locator('[data-tab-head] [data-tab-name]').innerText()).trim(), 'New chat');
    same('no wider than its name', (await spare(page, '[data-tab-head]')) < 0.5, true);
    same('no close mark', await page.locator('[data-tab-head] [data-tab-close]').count(), 0);
    await page.locator('[data-tab-head]').screenshot({
      path: out('tabs-heads-new.png'),
      animations: 'disabled',
    });
  }),
  // The head is the chat's one title: at 1440 px beside a document an ordinary title stands whole,
  // with the frame row's room to spare.
  // At the narrowest window the chat on screen leaves the Git tab a sliver: "+1" counts it, and the
  // row's fade ends where its room at the end starts, so nothing of the tab shows against "+1".
  'tabs-narrow-more': checked('tabs-narrow-more', `ref,open:done,narrow,tabs:${MANY}+chat`, async (page) => {
    await pause(page, 900);
    if (!/^\+\d+$/u.test((await page.locator('[data-tab-overflow]').innerText()).trim()))
      throw new Error('no "+N"');
    const row = await page.locator('[data-tab-docs]').evaluate((el) => {
      const more = document.querySelector('[data-tab-overflow]')?.getBoundingClientRect();
      return {
        apart: more ? Math.round(more.left - el.getBoundingClientRect().right) >= 0 : false,
        clear: getComputedStyle(el).maskImage.includes('calc(100% - 6px)'),
      };
    });
    same('the row, its end room clear before "+1"', row, { apart: true, clear: true });
  }),
  'tabs-head-whole': checked('tabs-head-whole', 'ref,open:working,tabs:git=atlas+chat', async (page, { resize }) => {
    await resize(1440, 900);
    await pause(page, 900);
    same('the title', (await page.locator('[data-tab-head] [data-tab-name]').innerText()).trim(), 'Map the session runtime');
    same('whole', await page.locator('[data-tab-head] [data-cut]').count(), 0);
  }),
  // At the narrowest window the head keeps each chat's title whole as it switches between them, the
  // documents scrolling; one that is cut is cut at its room's end: what the last title left (its
  // room, what canvas widths missed) never cuts the next shorter.
  'tabs-head-cut': checked(
    'tabs-head-cut',
    'ref,open:done,tabs:git=atlas+file=atlas/Cargo.toml+file=atlas/README.md+browser=localhost:5173+chat,narrow',
    async (page) => {
      await pause(page, 900);
      for (const id of ['working', 'done', 'decide', 'sketch', 'done']) {
        await page.locator(`[data-side-list] [data-chat-row="${id}"]`).click();
        await pause(page, 400);
        // The room left after the ellipsis is less than the next letter would take.
        const left = await page.locator('[data-tab-head] [data-cut-text]').evaluate((text) => {
          const mark = text.querySelector('.mark');
          const hidden = text.querySelector('.hidden-part')?.firstChild;
          if (!mark || !hidden) return text.hasAttribute('data-cut') ? 'cut, nothing hidden' : 'at its end';
          const range = document.createRange();
          range.setStart(hidden, 0);
          range.setEnd(hidden, 1);
          const next = range.getBoundingClientRect().width;
          const ellipsis = getComputedStyle(mark, '::before');
          const probe = document.createElement('canvas').getContext('2d');
          probe.font = `${ellipsis.fontWeight} ${ellipsis.fontSize} ${ellipsis.fontFamily}`;
          const end = mark.getBoundingClientRect().left + probe.measureText('…').width;
          return text.getBoundingClientRect().right - end < next ? 'at its end' : `${text.getBoundingClientRect().right - end} px short`;
        });
        same(`${id}: the title cut`, left, 'at its end');
      }
    },
  ),
  // A tab is as wide as what it shows, on screen as behind another: a document brought on screen, or
  // the head switched between a chat and New chat, widens nothing and moves no other tab, nor the +.
  'tabs-steady': checked(
    'tabs-steady',
    'ref,open:done,tabs:git=atlas+file=atlas/Cargo.toml+file=atlas/crates/pty/src/lib.rs+chat',
    async (page) => {
      await pause(page, 900);
      /** Each tab's place and width, and the +'s place, to a tenth of a px. */
      const strip = () =>
        page.locator('[data-tab-strip] [role="tab"], [data-measure="tab-plus"]').evaluateAll((all) =>
          all.map((el) => {
            const at = el.getBoundingClientRect();
            return `${el.dataset.tabKind ?? 'plus'} ${at.x.toFixed(1)}+${at.width.toFixed(1)}`;
          }),
        );
      const docs = page.locator('[data-tab-docs] [role="tab"]');
      const count = await docs.count();
      // No line after the head: the first document stands as far from it as from the next one, the
      // title row's one gap.
      const [chat, first, second] = await page
        .locator('[data-tab-strip] [role="tab"]')
        .evaluateAll((all) => all.slice(0, 3).map((el) => el.getBoundingClientRect()).map((b) => [b.x, b.right]));
      same(
        'the gaps after the head and after the first document',
        [Math.round(first[0] - chat[1]), Math.round(second[0] - first[1])],
        [6, 6],
      );
      same('no line', await page.locator('[data-tab-strip] .bg-line, [data-tab-divider]').count(), 0);
      for (const head of ['the chat', 'New chat']) {
        const rest = await strip();
        same(`${head}: no wider than its name`, (await spare(page, '[data-tab-head]')) < 0.5, true);
        for (let i = 0; i < count; i++) {
          await docs.nth(i).click();
          await pause(page, 300);
          same(`${head}, the document ${i + 1} on screen`, await strip(), rest);
        }
        await page.locator('[data-tab-head]').click();
        await pause(page, 300);
        same(`${head} on screen again`, await strip(), rest);
        await page.locator('[data-side-row="new"]').click();
        await pause(page, 500);
      }
    },
  ),
  // The head names the chat: with the side bar open, a chat on screen and the project's documents
  // after it; folded, a document in front and the pointer on the head, its tooltip names the chat
  // and says what it does.
  'tabs-head': checked(
    'tabs-head',
    'ref,open:working,tabs:git=atlas+file=atlas/crates/runtime/src/lifecycle.rs+file=atlas/Cargo.toml',
    async (page, { shot }) => {
      await pause(page, 900);
      await page.locator('[data-tab-head]').click();
      await pause(page, 500);
      same('the chat on screen', await activeTab(page), 'chat');
      const width = Math.round((await box(page, '[data-tab-head]')).width);
      same('a tab of up to 320 px', width <= 320, true);
      same('no wider than its title', (await spare(page, '[data-tab-head]')) < 0.5, true);
      same(
        'its status in the icon\u2019s place',
        await page.locator('[data-tab-head] [data-mark]').getAttribute('data-mark'),
        'working',
      );
      same(
        'its name',
        (await page.locator('[data-tab-head] [data-tab-name]').innerText()).trim(),
        'Map the session runtime',
      );
      await shot('tabs-head-open');
      const open = Math.round((await box(page, '[data-tab-head]')).x);
      await page.locator('[data-side-toggle]').first().click();
      await page.locator('[data-tab-kind="file"]').last().click();
      await pause(page, 400);
      same('folded', await page.locator('[data-side-bar]').count(), 0);
      const toggle = await box(page, 'header [data-side-toggle]');
      const head = await box(page, '[data-tab-head]');
      // The title row's one gap, where it stood with the side bar.
      same(
        'right after the toggle, open or folded',
        [Math.round(head.x - (toggle.x + toggle.width)), Math.round(head.x)],
        [6, open],
      );
      // A tab is a row of a list: its tooltip comes once the pointer rested there 750 ms.
      await page.locator('[data-tab-head]').hover();
      await pause(page, 950);
      same(
        'its tooltip',
        await page.locator('[role="tooltip"]').innerText(),
        'Map the session runtime\nWorking',
      );
      await shot('tabs-head-folded-tip');
    },
  ),
  'tabs-heads-failed': checked('tabs-heads-failed', 'sidebar-states,open:m5', async (page, { out }) => {
    await pause(page, 900);
    await heads(page, out, ['m5']);
  }),
  'tabs-names': mock(
    'ref,open:done,tabs:file=atlas/crates/pty/src/lib.rs+file=atlas/crates/bridge/src/lib.rs+untitled=atlas',
    async (page) => {
      await pause(page, 900);
      // Unsaved text, behind another tab.
      await page.locator('[data-untitled] .cm-content').click();
      await page.keyboard.type('notes');
      await page.locator('[data-tab-kind="file"]').first().click();
      await pause(page, 900);
    },
  ),
  'tabs-keys': checked(
    'tabs-keys',
    'ref,open:done,tabs:git=atlas+file=atlas/Cargo.toml+inbox',
    async (page) => {
      await pause(page, 900);
      const ids = await tabIds(page);
      same(
        'the strip',
        ids.map((id) => id.split(/[:|]/)[0]),
        ['chat', 'git', 'file', 'inbox'],
      );
      await page.locator('[role="tab"][tabindex="0"]').focus();
      same('the tab stop', await focus(page), 'tab inbox');
      await press(page, 'Home', 'ArrowRight');
      same('Home and Right', await focus(page), `tab ${ids[1]}`);
      same('which only moves', await activeTab(page), 'inbox');
      await press(page, 'Enter');
      same('Enter', await activeTab(page), ids[1]);
      same('the temporary tab', (await tabIds(page)).includes('inbox'), false);
      await press(page, 'End', ' ');
      same('End and Space', await activeTab(page), ids[2]);
      // The editor takes the focus when it shows.
      await page.locator('[data-tab-strip] [role="tab"][aria-selected="true"]').focus();
      await press(page, 'Delete');
      same('Delete', [await activeTab(page), await focus(page)], [ids[1], `tab ${ids[1]}`]);
      await press(page, 'Shift+F10');
      same('its menu', await page.getByRole('menuitem').allInnerTexts(), [
        'Close',
        'Close others',
        'Close to the right',
      ]);
      await press(page, 'Escape');
      await press(page, 'ArrowLeft');
      await press(page, 'Shift+F10');
      same('the chat’s menu', await page.getByRole('menuitem').count(), 0);
      await press(page, 'Delete');
      same('the chat’s tab stays', await tabIds(page), ids.slice(0, 2));
      await page.locator(`[data-tab-kind="git"]`).click({ button: 'middle' });
      await pause(page);
      same('a middle click', await tabIds(page), ['chat']);
    },
  ),
  'tabs-drag': checked(
    'tabs-drag',
    'ref,open:done,tabs:git=atlas+file=atlas/README.md+file=atlas/Cargo.toml',
    async (page) => {
      await pause(page, 900);
      const ids = await tabIds(page);
      const tabs = page.locator('[role="tablist"] [data-tab-id]');
      const from = await tabs.nth(3).boundingBox();
      const to = await tabs.nth(1).boundingBox();
      await page.mouse.move(from.x + 20, from.y + 15);
      await page.mouse.down();
      await page.mouse.move(from.x + 23, from.y + 15);
      same('three pixels', await tabIds(page), ids);
      const dragged = () =>
        page.evaluate(() => [...document.querySelectorAll('[data-dragging]')].map((el) => el.dataset.tabId));
      same('nothing is lifted before the drag', await dragged(), []);
      await page.mouse.move(to.x + to.width / 2 + 60, to.y + 15, { steps: 12 });
      // Dragged, the tab is lifted: the plate with the far shadow, never the well of a press.
      same('the tab dragged is lifted', await dragged(), [ids[3]]);
      // Its shadow rises as a pressed control's changes (`--motion-press`): read once it has.
      await pause(page, 200);
      const lifted = await page.evaluate((id) => {
        const tab = [...document.querySelectorAll('[data-tab-id]')].find((el) => el.dataset.tabId === id);
        return tab ? [getComputedStyle(tab).boxShadow, getComputedStyle(tab, '::before').boxShadow] : [];
      }, ids[3]);
      if (!/0px 6px 14px -6px/.test(lifted[0] ?? '') || /inset 0px 1px 2px/.test(lifted[1] ?? ''))
        throw new Error(`the tab dragged is not lifted: ${lifted.join(' | ')}`);
      await page.mouse.move(to.x + 10, to.y + 15, { steps: 12 });
      same('a drag', await tabIds(page), [ids[0], ids[3], ids[1], ids[2]]);
      // Not before the chat.
      await page.mouse.move(300, to.y + 15, { steps: 8 });
      await page.mouse.up();
      same('the chat stays first', (await tabIds(page))[0], 'chat');
      same('nothing is lifted after it', await dragged(), []);
    },
  ),
  // Every tab is a plate of 32 in the middle of the row of 44, 6 px under its top. Each one that
  // closes has its close mark at its end at rest, in a room of its own, 8 px before its edge; the chat
  // at the head has none.
  // Under the pointer nothing moves, and the name never runs under the mark.
  'tabs-hover': checked(
    'tabs-hover',
    'ref,open:done,tabs:git=atlas+file=atlas/README.md+file=atlas/Cargo.toml',
    async (page, { out }) => {
      await pause(page, 900);
      const room = (selector) => page.locator(selector).evaluate((el) => getComputedStyle(el).paddingRight);
      const git = '[data-tab-kind="git"]';
      same('the room of the tab on screen', await room('[data-tab-docs] [aria-selected="true"]'), '6px');
      same('the room of one behind it', await room(git), '6px');
      same('the room of the chat, which never closes', await room('[data-tab-head]'), '10px');
      same('the chat has no mark', await page.locator('[data-tab-head] [data-tab-close]').count(), 0);
      /** The mark is in the tab's corner, 6 px from its end as from its top; the name 4 px before it. */
      const ends = async (selector, when) => {
        const tab = await box(page, selector);
        const mark = await box(page, `${selector} [data-tab-close]`);
        const name = await box(page, `${selector} [data-tab-name]`);
        if (Math.round(tab.x + tab.width - mark.x - mark.width) !== 6 || Math.round(mark.y - tab.y) !== 6)
          throw new Error(`${when}: the mark ends at ${mark.x + mark.width}, the tab at ${tab.x + tab.width}`);
        if (name.x + name.width > mark.x - 4 + 0.5)
          throw new Error(`${when}: the name ends at ${name.x + name.width}, the mark starts at ${mark.x}`);
      };
      /** Its name is not cut ("atlas", never "a…"). */
      const whole = (selector) =>
        page
          .locator(`${selector} [data-tab-name] > :first-child`)
          .evaluate((el) => el.scrollWidth <= el.clientWidth);
      const bar = await box(page, '[data-measure="title-bar"]');
      const tops = await page
        .locator('[data-tab-strip] [role="tab"]')
        .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().y));
      same(
        'in the row’s middle',
        tops.map((y) => Math.round(y - bar.y)),
        tops.map(() => 6),
      );
      const strip = await page
        .locator('[data-tab-docs] [role="tab"]')
        .evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().x)));
      const before = await box(page, git);
      same('a mark before the pointer', await page.locator(`${git} [data-tab-close]`).isVisible(), true);
      await ends(git, 'at rest');
      same('the whole name at rest', await whole(git), true);
      await page.locator(git).hover({ position: { x: 20, y: 20 } });
      await pause(page, 300);
      const after = await box(page, git);
      same('the tab under the pointer', [after.x, after.width], [before.x, before.width]);
      same(
        'the places of the documents',
        await page
          .locator('[data-tab-docs] [role="tab"]')
          .evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().x))),
        strip,
      );
      await ends(git, 'under the pointer');
      same('the whole name under the pointer', await whole(git), true);
      // Under the pointer a faint veil on the frame (under glass of the light in Dusk, of the ink in
      // Fog), which stands out of the frame less than the tab on screen does, and only that one has
      // an edge: the one under the pointer never stands out over it.
      const on = await box(page, '[data-tab-docs] [aria-selected="true"]');
      const tone = (rgb) => rgb.reduce((sum, c) => sum + c, 0);
      const [frame, hover, shown] = await Promise.all([
        pixel(page, Math.round(after.x + after.width + 2), Math.round(after.y + after.height / 2)),
        pixel(page, Math.round(after.x + 4), Math.round(after.y + after.height - 4)),
        pixel(page, Math.round(on.x + 4), Math.round(on.y + on.height - 4)),
      ]);
      same(
        'the plate under the pointer, fainter than the tab on screen',
        tone(hover) !== tone(frame) && Math.abs(tone(hover) - tone(frame)) < Math.abs(tone(shown) - tone(frame)),
        true,
      );
      same(
        'an edge round the tab on screen alone',
        await page
          .locator('[data-tab-strip] [role="tab"]')
          .evaluateAll((all) => all.map((el) => / 0px 0px 0px 1px/.test(getComputedStyle(el, '::before').boxShadow))),
        await page
          .locator('[data-tab-strip] [role="tab"]')
          .evaluateAll((all) => all.map((el) => el.getAttribute('aria-selected') === 'true')),
      );
      await page.locator('[data-tab-strip]').screenshot({
        path: out('tabs-hover-docs.png'),
        animations: 'disabled',
      });
      // The mark itself under the pointer: its own fill.
      await page.locator('[data-tab-docs] [role="tab"]').last().locator('[data-tab-close]').hover();
      await pause(page, 300);
      await page.locator('[data-tab-strip]').screenshot({
        path: out('tabs-hover-close.png'),
        animations: 'disabled',
      });
    },
  ),
  'tabs-gap': checked('tabs-gap', `ref,open:done,tabs:${MANY},narrow`, async (page) => {
    await pause(page, 900);
    const gap = await box(page, '[data-drag-gap]');
    if (gap.width < 56) throw new Error(`the gap that drags the window is ${gap.width} px`);
    const plus = await box(page, '[data-measure="tab-plus"]');
    if (plus.x + plus.width > gap.x + 1)
      throw new Error(`the + ends at ${plus.x + plus.width}, the gap starts at ${gap.x}`);
  }),
  // Everything in the title row stands one gap apart, 6 px, as far as a plate stands from the row's
  // top: the side bar's toggle and the head, two tabs, the last tab and the +, the layout group's
  // buttons. In a tab its icon stands as far in from its start as its close mark's cross from its
  // end, 10 px, and the name 8 from both.
  'tabs-even': checked(
    'tabs-even',
    'ref,open:done,tabs:git=atlas+file=atlas/Cargo.toml+file=atlas/README.md',
    async (page) => {
      await pause(page, 900);
      const row = await page.evaluate(() => {
        const rect = (el) => el.getBoundingClientRect();
        const bar = rect(document.querySelector('[data-measure="title-bar"]'));
        const items = [
          document.querySelector('[data-side-toggle]'),
          ...document.querySelectorAll('[data-tab-strip] [role="tab"]'),
          document.querySelector('[data-measure="tab-plus"]'),
        ].map(rect);
        const group = [...document.querySelectorAll('[data-layout-group] [data-measure]')].map(rect);
        const apart = (list) => list.slice(1).map((r, i) => Math.round(r.left - list[i].right));
        const tab = document.querySelector('[data-tab-docs] [role="tab"][aria-selected="true"]');
        const icon = rect(tab.querySelector('[data-file-icon], svg'));
        const cross = rect(tab.querySelector('[data-tab-close] svg'));
        const name = rect(tab.querySelector('[data-tab-name]'));
        return {
          row: apart(items),
          group: apart(group),
          top: Math.round(rect(tab).top - bar.top),
          tab: {
            start: Math.round(icon.left - rect(tab).left),
            end: Math.round(rect(tab).right - cross.right),
            icon: Math.round(name.left - icon.right),
            cross: Math.round(cross.left - name.right),
          },
        };
      });
      same('the row', [...new Set(row.row)], [6]);
      same('the layout group', [...new Set(row.group)], [6]);
      same('a tab under the row’s top', row.top, 6);
      same('a tab', row.tab, { start: 10, end: 10, icon: 8, cross: 8 });
    },
  ),
  // Many documents keep their whole names: their row scrolls sideways, the wheel moves it, and "+N"
  // counts the documents out of view.
  'tabs-scroll': checked('tabs-scroll', `ref,open:done,tabs:${MANY},narrow`, async (page) => {
    await pause(page, 900);
    const look = () =>
      page.locator('[data-tab-docs]').evaluate((list) => {
        const box = list.getBoundingClientRect();
        const tabs = [...list.querySelectorAll('[role="tab"]')];
        const out = tabs.filter((tab) => {
          const r = tab.getBoundingClientRect();
          return r.left < box.left - 1 || r.right > box.right + 1;
        });
        return {
          cut: tabs.filter((tab) => tab.querySelector('[data-tab-name] [data-cut]')).length,
          scrolls: list.scrollWidth > list.clientWidth,
          at: list.scrollLeft,
          out: out.length,
          more: document.querySelector('[data-tab-overflow]')?.textContent?.trim() ?? '',
        };
      });
    const first = await look();
    same('whole names', first.cut, 0);
    same('a row that scrolls', first.scrolls, true);
    same('"+N" counts what is out of view', first.more, `+${first.out}`);
    const docs = await box(page, '[data-tab-docs]');
    await page.mouse.move(docs.x + docs.width / 2, docs.y + docs.height / 2);
    await page.mouse.wheel(0, -400);
    await pause(page, 300);
    const moved = await look();
    if (moved.at >= first.at) throw new Error(`the wheel left the row at ${moved.at} (was ${first.at})`);
    same('"+N" after the wheel', moved.more, `+${moved.out}`);
  }),
  // At the narrowest window a long file on screen is as wide as the room: whole in view with its
  // joins, at least 80 px, its name cut, its close mark there to press; the head behind it gave way
  // to its own least first; the Git tab under the fade shows none, and "+1" counts it alone. Wider, the file has
  // its own width again.
  'tabs-fit': checked(
    'tabs-fit',
    'ref,open:working,file-deep,narrow,tabs:git=atlas+file=atlas/docs/ai/modules/packages/hermes-booking-calendar-integration.md',
    async (page, { resize }) => {
      await pause(page, 900);
      const look = () =>
        page.evaluate(() => {
          const list = document.querySelector('[data-tab-docs]').getBoundingClientRect();
          const tab = document.querySelector('[data-tab-docs] [aria-selected="true"]');
          const box = tab.getBoundingClientRect();
          const close = tab.querySelector('[data-tab-close]').getBoundingClientRect();
          const hit = document.elementFromPoint(close.x + close.width / 2, close.y + close.height / 2);
          const git = document.querySelector('[data-tab-kind="git"] [data-tab-close]');
          return {
            inView: box.left >= list.left - 0.5 && box.right <= list.right + 0.5,
            close: hit?.closest('[data-tab-close]') !== null && tab.contains(hit),
            // Cut, or with room for no more than its first letters.
            cut:
              (tab.querySelector('[data-cut-text]')?.hasAttribute('data-cut') ?? false) ||
              tab.querySelector('[data-tab-name]').getBoundingClientRect().width < 24,
            git: getComputedStyle(git).visibility,
            more: document.querySelector('[data-tab-overflow]')?.textContent?.trim() ?? null,
            width: Math.round(box.width),
          };
        });
      const narrow = await look();
      same(
        'at 900 px',
        { ...narrow, width: narrow.width >= 80 && narrow.width <= 240 },
        { inView: true, close: true, cut: true, git: 'hidden', more: '+1', width: true },
      );
      same('the head at its least', Math.round((await box(page, '[data-tab-head]')).width) <= 124, true);
      await resize(1440, 900);
      await pause(page, 500);
      same('at 1440 px', (await look()).width, 240);
    },
  ),
  // At 900 x 560 with the side bar, a chat in a worktree and three documents: the documents' tabs
  // give way; the head tab keeps 120 px, the gap that drags the window 56, the layout group stays
  // whole before the caption buttons. The chat's account and branch keep their words in its own head,
  // its menu at the head's end, none of them in the frame row.
  'frame-narrow': checked(
    'frame-narrow',
    'worktree,open:mw1,tabs:git=mockp1+browser=localhost:5173+browser=localhost:3000+chat,narrow',
    async (page) => {
      await pause(page, 1500);
      same('the side bar', await page.locator('[data-side-bar]').count(), 1);
      same('a worktree chat', await page.locator('[data-chat-head] [data-worktree-badge]').count(), 1);
      same(
        'the chip with its words',
        await page.locator('[data-chat-head] [data-account-chip] [data-account-words]').count(),
        1,
      );
      same('the branch with its name', await page.locator('[data-worktree-badge] [data-cut-text]').count(), 1);
      same(
        'nothing of the chat’s in the frame row',
        await page.locator('header [data-account-chip], header [data-chat-menu-button]').count(),
        0,
      );
      const island = await box(page, MAIN);
      const chatHead = await box(page, '[data-chat-head]');
      const menu = await box(page, '[data-chat-head] [data-chat-menu-button]');
      // The menu's glyph over the end of the transcript's column, 24 px in: the button 17 px in.
      same(
        'the head at the island’s top, its menu at its end',
        [Math.round(chatHead.y - island.y), Math.round(chatHead.height), Math.round(island.x + island.width - menu.x - menu.width)],
        [0, 44, 17],
      );
      const head = await box(page, '[data-tab-head]');
      if (head.width < 119.5) throw new Error(`the head tab is ${head.width} px`);
      const gap = await box(page, '[data-drag-gap]');
      if (gap.width < 55.5) throw new Error(`the gap that drags the window is ${gap.width} px`);
      same('the panel buttons and the terminal’s toggle', await page.locator('[data-layout-group] button').count(), 5);
      const group = await box(page, '[data-layout-group]');
      const caption = await box(page, '[data-measure="window-control"]');
      if (group.x + group.width > caption.x + 0.5)
        throw new Error(`the layout group ends at ${group.x + group.width}, the caption buttons start at ${caption.x}`);
    },
  ),
  // At 900 x 560 with the side bar and a panel floating over the chat: the chat's head keeps its
  // account in words with the app's own default name ("Claude Personal"), the name cut down to about
  // five letters before the words would go, what is left of the plan whole, and its menu 8 px before
  // the panel's edge.
  'frame-narrow-panel': checked('frame-narrow-panel', 'ref,open:working,narrow', async (page) => {
    await pause(page, 900);
    await openPanel(page, 'agents');
    same('the panel floats', await page.locator('[data-panel][data-panel-floating]').count(), 1);
    const chip = '[data-chat-head] [data-account-chip]';
    same('the chip with its words', await page.locator(`${chip} [data-account-words]`).count(), 1);
    same('its name', await page.locator(chip).getAttribute('aria-label'), 'Account: Claude Personal, 9% left');
    same('what is left, whole', await page.locator(`${chip} [data-account-note]`).innerText(), '9% left');
    const name = await box(page, `${chip} [data-account-words] [data-cut-text]`);
    if (name.width < 55.5) throw new Error(`the account's name has ${name.width} px`);
    const menu = await box(page, '[data-chat-head] [data-chat-menu-button]');
    const panel = await box(page, '[data-panel]');
    same('the menu before the panel', Math.round(panel.x - (menu.x + menu.width)), 8);
  }),
  // The window's close under the keys' focus turns red as under the pointer, its ring in its glyph's
  // white: the focus's own colour would hardly stand out from the red.
  'window-close-focus': checked('window-close-focus', 'ref,open:working,theme:light', async (page) => {
    await pause(page, 900);
    const close = page.locator('[data-measure="window-control"][aria-label="Close"]');
    await close.focus();
    await page.evaluate(() => (document.documentElement.dataset.keys = ''));
    await pause(page, 300);
    same(
      'its ring',
      await close.evaluate((el) => [el.matches(':focus-visible'), getComputedStyle(el).outlineColor]),
      [true, 'rgb(255, 255, 255)'],
    );
  }),
  // In Fog the islands' ring runs round all four edges of each, inside its box (no outer ring): its
  // light along its top row, against the darker frame, and the ring's ink on the other three; the
  // frame row and the side bar paint nothing over them. Each island's frost is lighter than the frame
  // all round it, and the frame stands between the side bar's pane and the island. The tab on screen
  // is the chosen plate with a ring of its own, inside it too, and a short shadow, and joins no
  // pane: the one under it (the side bar's here) keeps its lit top row, the frame between the two.
  'frame-ring': checked('frame-ring', 'ref,open:working,tabs:git=atlas+chat,theme:light', async (page) => {
    await pause(page, 900);
    const sheet = await box(page, MAIN);
    const on = '[data-tab-strip] [role="tab"][aria-selected="true"]';
    const tab = await box(page, on);
    same(
      'the plate’s ring and shadow',
      await page
        .locator(on)
        .evaluate((el) => [
          / 0px 0px 0px 1px inset/.test(getComputedStyle(el, '::before').boxShadow),
          /0px 1px 3px 0px/.test(getComputedStyle(el).boxShadow),
        ]),
      [true, true],
    );
    same('the plate in the row’s middle', [Math.round(tab.y), Math.round(tab.height)], [6, 32]);
    const middle = sheet.x + sheet.width / 2;
    const frame = await pixel(page, middle, 4);
    const island = await pixel(page, middle, sheet.y + 10);
    const lit = async (where, x, y) => {
      const at = await pixel(page, x, y);
      if (!at.every((c, i) => c >= island[i] && c > frame[i] + 8))
        throw new Error(`${where}: ${at}, the island's ${island}, the frame's ${frame}`);
    };
    const inked = async (where, x, y, fill = island) => {
      const at = await pixel(page, x, y);
      if (!at.every((c, i) => c < fill[i] - 8)) throw new Error(`${where}: ${at}, its fill's ${fill}`);
    };
    await lit('its top row', middle, sheet.y);
    await inked('its left column', sheet.x, sheet.y + 300);
    await inked('its right column', sheet.x + sheet.width - 1, sheet.y + 300);
    await inked('its foot row', middle, sheet.y + sheet.height - 1);
    await lit('its top row under the tab', tab.x + tab.width / 2, sheet.y);
    const plate = await pixel(page, tab.x + 2, tab.y + tab.height / 2);
    await inked('the plate’s left column', tab.x, tab.y + tab.height / 2, plate);
    // The frame's glow shifts across the row: the gap under the plate is the frame over it, at its x.
    const below = tab.x + tab.width / 2;
    near('between the plate and the pane under it', await pixel(page, below, sheet.y - 3), await pixel(page, below, 2));
    /** The pixel at `light` is lighter than the one at `dark`, a step of 1.05:1 and more. */
    const above = async (where, light, dark) => {
      const [l, d] = await Promise.all([pixel(page, ...light), pixel(page, ...dark)]);
      const step = (luminance(l) + 0.05) / (luminance(d) + 0.05);
      if (step < 1.05) throw new Error(`${where}: ${l} over ${d}, ${step.toFixed(3)}:1`);
    };
    const [left, top] = [Math.round(sheet.x), Math.round(sheet.y)];
    const [right, foot] = [Math.round(sheet.x + sheet.width) - 1, Math.round(sheet.y + sheet.height) - 1];
    const [across, side] = [Math.round(middle), top + 300];
    // The frost 3 px in from each edge over the frame 3 px out, and the side bar's pane over the frame
    // between it and the island.
    await above('the frost over the frame, at its top', [across, top + 3], [across, top - 3]);
    await above('at its left', [left + 3, side], [left - 3, side]);
    await above('at its right', [right - 3, side], [right + 3, side]);
    await above('at its foot', [across, foot - 3], [across, foot + 3]);
    await above('the side bar’s pane over the frame', [left - 12, side], [left - 4, side]);
  }),
  // A problem's strip is an island over the row, in the islands' tone, as the tab on screen is.
  'problem-tab': problemTab('problem-tab', ''),
  'problem-tab-light': problemTab('problem-tab-light', ',theme:light'),
  // A reload brings the tabs back, all but web pages.
  'layout-reload': checked(
    'layout-reload',
    'ref,open:done,tabs:git=atlas+file=atlas/README.md,panel:files',
    async (page) => {
      await pause(page, 900);
      const before = await tabIds(page);
      const url = new URL(page.url());
      url.searchParams.set('devMocks', 'ref,keep-layout');
      await page.goto(url.href, { waitUntil: 'load' });
      await pause(page, 900);
      same('the tabs after a reload', await tabIds(page), before);
    },
  ),

  // The + menu.
  'plus-search': mock('ref,open:done,plus:file', async (page) => {
    await pause(page, 700);
    await page.keyboard.type('res');
    await pause(page, 700);
  }),
  'plus-none': mock('ref,open:done,plus:file', async (page) => {
    await pause(page, 700);
    await page.keyboard.type('nothing of this name');
    await pause(page, 700);
  }),
  'plus-line': mock('ref,open:done,tabs:file=atlas/README.md,plus:file', async (page) => {
    await pause(page, 700);
    await page.keyboard.type(':3');
    await pause(page, 700);
  }),
  'plus-projects': mock('ref,open:done,plus:project', (page) => pause(page, 700)),
  'plus-no-project': mock('empty,plus:git', (page) => pause(page, 700)),
  // Git is the project's: no repository yet is said under it; one opens at once, without a step.
  'plus-git-none': mock('ref,open:done,git-none,plus:root', async (page) => {
    await page.locator('[data-plus-step="root"]').getByText('No repository yet').waitFor({ timeout: 5000 });
    await pause(page, 300);
  }),
  'plus-git-one': checked('plus-git-one', 'ref,open:done,plus:root', async (page) => {
    await pause(page, 900);
    const git = page.locator('[data-plus-step="root"] [data-pick-row][data-value="git"]');
    same('no step behind it', await git.locator('svg').count(), 1);
    await git.click();
    await page.locator('[data-git-tab]').waitFor({ timeout: 5000 });
    // It goes as it fades.
    await page.locator('[data-plus-step]').waitFor({ state: 'detached', timeout: 2000 });
  }),
  // Several repositories in the project: Right at Git enters its step.
  'plus-keys': checked('plus-keys', 'ref,open:done,git-repos,tabs:git=atlas+chat', async (page) => {
    await pause(page, 900);
    const step = () =>
      page
        .locator('[data-plus-step]')
        .getAttribute('data-plus-step')
        .catch(() => null);
    const row = () => page.locator('[data-pick-row][aria-selected="true"]').innerText();
    const open = () => page.locator('[data-plus-step]').count();
    await page.locator('[data-measure="tab-plus"]').focus();
    await press(page, 'Enter');
    same('the first row', [await step(), await row()], ['root', 'File']);
    await press(page, 'ArrowUp');
    same('around the end', await row(), 'Browser');
    await press(page, 'ArrowDown', 'ArrowDown', 'ArrowRight');
    same('Right at Git', await step(), 'git');
    await press(page, 'ArrowLeft');
    same('Left', await step(), 'root');
    await press(page, 'Enter');
    same('File', await step(), 'file');
    same('its first row', (await row()).split('\n')[0], 'session.rs');
    await press(page, 'ArrowDown');
    same('Down from the field', (await row()).split('\n')[0], 'resize.rs');
    await press(page, 'x', 'Backspace');
    same('Backspace deletes first', await step(), 'file');
    await press(page, 'Backspace');
    same('and goes back from an empty field', await step(), 'root');
    await press(page, 'Escape');
    same('Esc', [await open(), await focus(page)], [0, 'Open']);
    // The keys lead to their steps, from wherever the user is, and back.
    await page.locator('[data-side-row="inbox"]').focus();
    await press(page, 'Control+KeyP');
    same('Ctrl+P', await step(), 'file');
    await press(page, 'Escape');
    same('back', await focus(page), 'row inbox');
    await press(page, 'Control+KeyP');
    await page.keyboard.type('session.rs:90');
    await pause(page, 600);
    await press(page, 'Enter');
    await pause(page, 700);
    same('a file at its line', (await activeTab(page)).split('|')[1], 'crates/runtime/src/session.rs');
    // An HTML file opens as its source, as every file does; its header opens the page.
    await press(page, 'Control+KeyP');
    await page.keyboard.type('report');
    await pause(page, 600);
    await press(page, 'Enter');
    await pause(page, 700);
    same('an HTML file', (await activeTab(page)).split(':')[0], 'file');
  }),
  // Git on the first press, with nothing of it read, and again after Git could not read it.
  'git-first-press': checked('git-first-press', 'ref,open:done,git-unreadable,column:changes', async (page) => {
    await pause(page, 900);
    await press(page, 'Control+Shift+KeyG');
    same('Ctrl+Shift+G', await activeTab(page), 'git:atlas');
    await press(page, 'Control+Shift+KeyG');
    same('and back', await activeTab(page), 'chat');
    // Again after the list could not be read.
    await pause(page, 500);
    await press(page, 'Control+Shift+KeyG');
    same('after a failure', await activeTab(page), 'git:atlas');
    same('with one action', await page.getByRole('button', { name: 'Try again' }).count(), 1);
  }),

  // The right panel.
  'panel-narrow': mock('demo,open:m1,panel:files,narrow', (page) => pause(page, 900)),
  'panel-corner': checked('panel-corner', 'ref,open:done', async (page) => {
    await pause(page, 900);
    const button = '[data-panel-button="context"]';
    const before = await box(page, button);
    // In the frame row's layout group, the row's one gap (6) before the terminal's toggle.
    const terminal = await box(page, '[data-layout-group] [data-measure="title-terminal"]');
    same('before the terminal’s toggle', Math.round(terminal.x - before.x - before.width), 6);
    await page.locator('[data-panel-button="files"]').click();
    await pause(page, 300);
    same('with a panel', await box(page, button), before);
    same('the focus', await focus(page), 'panel files');
    await page.locator('[data-panel-button="context"]').click();
    await pause(page, 300);
    same('another panel', await box(page, button), before);
    // A control of the panel that does not hear Esc itself: Compact now, beside the figure.
    await page.locator('[data-panel] [data-compact-now]').focus();
    await press(page, 'Escape');
    same('Esc', [await focus(page), await page.locator('[data-panel]').count()], ['panel context', 1]);
    await press(page, 'Enter');
    same('closed', [await page.locator('[data-panel]').count(), await focus(page)], [0, 'panel context']);
    same('without a panel', await box(page, button), before);
    await press(page, 'Control+Alt+KeyB');
    same('Ctrl+Alt+B', await page.locator('[data-panel]').getAttribute('data-panel'), 'context');
    // Git has the same column, the one of every tab (Context, of the chat last looked at), the
    // buttons where they were; a command that opens a pane opens it there.
    await press(page, 'Control+Shift+KeyG');
    same('beside Git', await page.locator('aside[data-panel]').getAttribute('data-panel'), 'context');
    same('the button beside Git', await box(page, button), before);
    await press(page, 'Control+Shift+KeyE');
    same(
      'a panel in Git',
      [await activeTab(page), await page.locator('aside[data-panel]').getAttribute('data-panel')],
      ['git:atlas', 'files'],
    );
  }),
  // The right panel is the row's last island: a rounded sheet of its own beside the view's, as high,
  // 8 px of the frame between them with nothing drawn in it, its right edge 8 px from the window's;
  // the view's island keeps its four corners. Its edge is that gap, the pointer's and the keys'.
  'panel-island': checked('panel-island', 'ref,open:done,panel:changes,theme:light', async (page) => {
    await pause(page, 900);
    const sheet = await box(page, MAIN);
    const island = await box(page, '[data-panel]');
    same(
      'the island beside the sheet',
      {
        gap: Math.round(island.x - (sheet.x + sheet.width)),
        top: Math.round(island.y - sheet.y),
        foot: Math.round(island.y + island.height - (sheet.y + sheet.height)),
        right: Math.round(page.viewportSize().width - (island.x + island.width)),
        width: Math.round(island.width),
      },
      { gap: 8, top: 0, foot: 0, right: 8, width: 392 },
    );
    const corners = (selector) =>
      page.locator(selector).evaluate((el) => {
        const cs = getComputedStyle(el);
        return [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
      });
    same('the island’s corners', await corners('[data-panel]'), ['14px', '14px', '14px', '14px']);
    same('the main island’s right corners', (await corners(MAIN)).slice(1, 3), ['14px', '14px']);
    same('no line of its own', await page.locator('[data-panel]').evaluate((el) => getComputedStyle(el).borderLeftWidth), '0px');
    // Fog: the island has its ring, under glass its rim inside its own edge, a step darker than its
    // ground (and lighter than the frame beside it).
    const ground = await pixel(page, island.x + 6, island.y + 300);
    const edge = await pixel(page, island.x, island.y + 300);
    if (!edge.every((c, i) => c < ground[i] - 4)) throw new Error(`no ring at the island's left edge: ${edge}, its ground ${ground}`);
    // The edge: the whole gap is the pointer's, the arrows move it.
    const gap = await box(page, '[data-island-gap] [role="separator"]');
    same('the edge across the gap', [Math.round(gap.x - (sheet.x + sheet.width)), Math.round(gap.width)], [0, 8]);
    same('its pointer', await page.locator('[data-island-gap] [role="separator"]').evaluate((el) => getComputedStyle(el).cursor), 'col-resize');
    await page.locator('[data-island-gap] [role="separator"]').focus();
    await press(page, 'ArrowLeft');
    same('wider by the keys', Math.round((await box(page, '[data-panel]')).width), 408);
    await page.locator('[data-island-gap] [role="separator"]').dblclick();
    await pause(page, 200);
    same('back', Math.round((await box(page, '[data-panel]')).width), 392);
  }),
  // Under the pointer the edge's line shows in the middle of the gap: clearly in Dusk, on the frame's
  // drawing (3:1 and more), quietly in Fog (under 1.6:1).
  ...Object.fromEntries(
    [
      ['dark', 3, Infinity],
      ['light', 1.1, 1.6],
    ].map(([theme, least, most]) => [
      `panel-island-edge${theme === 'light' ? '-light' : ''}`,
      checked(`panel-island-edge${theme === 'light' ? '-light' : ''}`, `ref,open:done,panel:changes,theme:${theme}`, async (page) => {
        await pause(page, 900);
        const edge = '[data-island-gap] [role="separator"]';
        const gap = await box(page, edge);
        const at = { x: gap.x + gap.width / 2, y: gap.y + gap.height / 2 };
        await page.mouse.move(at.x, at.y);
        await pause(page, 300);
        const line = await page.locator(`${edge} > span`).boundingBox();
        const x = Math.floor(line.x);
        const [drawn, beside] = [await pixel(page, x, at.y), await pixel(page, x - 2, at.y)];
        const lum = (c) =>
          c
            .map((v) => v / 255)
            .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
            .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const [a, b] = [lum(drawn), lum(beside)].sort((m, n) => n - m);
        const ratio = Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
        if (ratio < least || ratio > most)
          throw new Error(`the edge's line reads ${ratio}:1 on the frame (${drawn} on ${beside}), not ${least} to ${most}`);
      }),
    ]),
  ),
  'panel-floats': checked('panel-floats', 'ref,open:done,narrow', async (page) => {
    await pause(page, 900);
    const centre = await box(page, '[data-center]');
    await page.locator('[data-panel-button="files"]').click();
    await pause(page, 300);
    same('it floats', await page.locator('[data-panel-floating]').count(), 1);
    same('the tab keeps its width', await box(page, '[data-center]'), centre);
    // Over the view's island, its right edge on the island's.
    const sheet = await box(page, MAIN);
    const panel = await box(page, '[data-panel]');
    same('over the island', Math.round(sheet.x + sheet.width - panel.x - panel.width), 0);
    await page.mouse.click(400, 300);
    await pause(page, 300);
    same('a click outside', await page.locator('[data-panel]').count(), 0);
    await page.locator('[data-panel-button="files"]').click();
    await pause(page, 300);
    await press(page, 'Escape');
    // It slides out past the window's edge, taking no pointer and no keys on its way.
    same('Esc, on its way out', await page.locator('[data-panel]').evaluate((el) => el.inert), true);
    await pause(page, 200);
    same('Esc', [await page.locator('[data-panel]').count(), await focus(page)], [0, 'panel files']);
    await press(page, 'Enter');
    same('open again', await page.locator('[data-panel-floating]').count(), 1);
  }),
  // A page beside the chat, and what is too narrow for both.
  beside: mock('ref,open:done,tabs:git=atlas+browser=localhost:5173,split', (page) => pause(page, 1200)),
  'beside-narrow': mock('ref,open:done,tabs:browser=localhost:5173,split,narrow', (page) =>
    pause(page, 1200),
  ),

  // Ctrl+J and a row of the Inbox open a chat for its card, which takes the focus.
  'needs-you-next': mock('ref,open:done,tabs:git=atlas+chat', async (page) => {
    await pause(page, 900);
    const seen = [];
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Control+KeyJ');
      await expectFocusInCard(page, `press ${i + 1}`);
      seen.push(await shownChat(page));
    }
    if (seen[0] === seen[1] || seen[0] !== seen[2])
      throw new Error(`Ctrl+J goes through the waiting chats, around the end: ${seen.join(', ')}`);
    // Pressed on another tab, for the chat that is open already.
    await page.locator('[data-tab-kind="git"]').click();
    await page.keyboard.press('Control+KeyJ');
    await expectFocusInCard(page, 'from the Git tab');
    for (const id of ['decide', 'invoice', 'invoice']) {
      await openInbox(page);
      await page.locator(`[data-inbox-row="${id}"]`).click();
      await expectFocusInCard(page, `the Inbox's row of ${id}`);
    }
    // A chat that is opened to write in has its composer.
    await pickProject(page, 'atlas');
    await page.locator('[data-side-list] [data-chat-row="done"]').click();
    await pause(page, 700);
    if (!(await page.evaluate(() => document.activeElement?.matches('textarea'))))
      throw new Error('the composer of a chat the user opened has no focus');
    await page.keyboard.press('Control+KeyJ');
    await expectFocusInCard(page, 'the last press');
  }),
  // The chats and projects cannot be read at the start: "Try again" brings back them and the tabs.
  'start-failed': mock('ref,open:done,tabs:git=atlas+file=atlas/README.md', async (page, { shot }) => {
    await pause(page, 900);
    const before = await tabIds(page);
    const url = new URL(page.url());
    url.searchParams.set('devMocks', 'ref,keep-layout,lists-locked');
    await page.goto(url.href, { waitUntil: 'load' });
    await page.locator('[data-side-failed]').waitFor({ timeout: 10_000 });
    await pause(page, 900);
    await shot('start-failed-home');
    await page.locator('[data-side-row="inbox"]').click();
    await pause(page, 400);
    await shot('start-failed-inbox');
    await page.locator('[data-inbox]').getByRole('button', { name: 'Try again' }).click();
    await page.locator('[data-chat-row="done"]').waitFor({ timeout: 10_000 });
    await pause(page, 900);
    if ((await page.locator('[data-inbox] [role="alert"], [data-side-failed]').count()) > 0)
      throw new Error('what was read still shows as failed');
    if ((await page.locator('[data-inbox-row]').count()) === 0)
      throw new Error('the Inbox has no rows after the retry');
    const after = (await tabIds(page)).filter((id) => id !== 'inbox');
    if (before.join() !== after.join())
      throw new Error(`the tabs after the retry: ${after.join(', ')}, not ${before.join(', ')}`);
  }),

  // Nothing yet: no account, no project, no chat.
  'empty-mocks': mock('empty', (page) => pause(page, 300)),
  // Every problem the core can name: the strip over the content, the rest in Settings › About.
  // Each band's close stands as far from the band's top as from its end, round with the island's corner.
  problems: checked('problems', 'demo,problems', async (page) => {
    await pause(page, 600);
    same('the corners of the problems', await offCorners(page, '[data-problems]'), []);
  }),
  'problems-about': mock('demo,problems,settings:about', (page) => pause(page, 900)),

  // 60 projects with 2,000 chats (acceptance: the side bar and a tab switch under 50 ms).
  'shell-perf': checked('shell-perf', 'many,open:many-0,tabs:git=many0+git=many1+chat', async (page) => {
    await pause(page, 1500);
    const rows = await page.locator('[data-chat-row]').count();
    const toggle = '[data-measure="title-toggle"]';
    const side = await cost(page, toggle, toggle);
    const tab = await cost(page, '[data-tab-id="chat"]', '[data-tab-id="git:many0"]');
    console.log(
      `ui-snapshot: shell-perf: side bar ${side.toFixed(1)} ms (${rows} chats), tab ${tab.toFixed(1)} ms`,
    );
    if (side > 50 || tab > 50) throw new Error(`side bar ${side.toFixed(1)} ms, tab ${tab.toFixed(1)} ms`);
  }),
};
