// Scenes of the one look of every menu, pick list and list in a popover: rows inside the panel's
// padding, rounded, the check at the right, 2 px between two rows that stand one after the other so
// that a lit row never touches the one beside it, the lit row by its ground alone (no ring, also under
// the keys), the words over a group, the line, the row that adds, the rows of profiles with their
// ring and second line, a list that ends at the foot of its last row. Each scene also writes
// `<scene>-menu.png`: the open panel and what opened it (with --scale=2, at twice the pixels).

import { chatBox, checked, openBranches, openChatMenu, openSettings, pause, press } from './lib.mjs';

const PANEL = '[data-overlay="menu"], [data-overlay="popover"]';
const ROWS = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"]';

/**
 * What the open panel shows of its rows: the space between two rows that follow each other with
 * nothing between them (a label or a line stands 13 px and more apart), their corners, how far in
 * from the panel's edge they stand, and the look of the lit one.
 */
const measure = (page, panelAt, rowsAt = ROWS) =>
  page.evaluate(
    ([at, rowsAt]) => {
      const panel = [...document.querySelectorAll(at)].at(-1);
      if (!panel) return null;
      const edge = panel.getBoundingClientRect();
      // A pick list's row that adds is lit in its inner box.
      const box = (el) => (el.matches('[data-pick-add]') ? el.firstElementChild : el);
      const rows = [...panel.querySelectorAll(rowsAt)].filter((el) => el.getClientRects().length > 0);
      const gaps = [];
      for (let i = 1; i < rows.length; i++) {
        const [above, below] = [box(rows[i - 1]).getBoundingClientRect(), box(rows[i]).getBoundingClientRect()];
        const gap = Math.round((below.top - above.bottom) * 10) / 10;
        if (gap < 9) gaps.push(gap);
      }
      const lit = rows.find(
        (el) =>
          el.matches('[data-highlighted], [aria-selected="true"], :hover, :focus-visible') &&
          getComputedStyle(box(el)).backgroundColor !== 'rgba(0, 0, 0, 0)',
      );
      const style = lit ? getComputedStyle(lit) : null;
      return {
        gaps,
        radii: [...new Set(rows.map((el) => getComputedStyle(box(el)).borderTopLeftRadius))],
        insets: [...new Set(rows.map((el) => Math.round(box(el).getBoundingClientRect().left - edge.left)))],
        lit: lit ? (lit.textContent ?? '').trim().slice(0, 30) : null,
        ring: style && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 ? style.outlineColor : null,
        rows: rows.length,
      };
    },
    [panelAt, rowsAt],
  );

/** Throws where the panel is not drawn as every menu is. */
// Under glass a panel has no border: its rows stand 8 px in, 6 round in its 14.
async function expectLook(page, what, { lit, inset = 8, radius = '6px', panel = PANEL, rows = ROWS } = {}) {
  const seen = await measure(page, panel, rows);
  if (!seen) throw new Error(`${what}: no menu is open`);
  const problems = [];
  if (seen.gaps.length === 0) problems.push('no two rows stand one after the other');
  if (seen.gaps.some((gap) => Math.abs(gap - 2) > 0.2)) problems.push(`rows ${seen.gaps.join(', ')} px apart, not 2`);
  if (seen.radii.some((r) => r !== radius)) problems.push(`corners ${seen.radii.join(', ')}`);
  if (seen.insets.some((x) => x !== inset)) problems.push(`rows ${seen.insets.join(', ')} px in, not ${inset}`);
  if (lit && !seen.lit?.startsWith(lit)) problems.push(`the lit row is "${seen.lit}", not "${lit}"`);
  if (seen.ring) problems.push(`the lit row has a ring (${seen.ring})`);
  if (problems.length > 0) throw new Error(`${what}: ${problems.join('; ')}`);
}

/**
 * Throws where a row is not shaded at once while it is pressed (its veil, over the light it is lit
 * by). The press lets go away from the menu, so nothing is picked.
 */
async function expectPress(page, row, what) {
  const box = await row.boundingBox();
  if (!box) throw new Error(`${what}: the row is not on screen`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await pause(page, 150);
  const veil = () => row.evaluate((el) => getComputedStyle(el).getPropertyValue('--veil').trim());
  const rest = await veil();
  await page.mouse.down();
  await pause(page, 120);
  const pressed = await veil();
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await pause(page, 150);
  if (pressed === rest || /^(?:transparent|rgba\(0, 0, 0, 0\))$/u.test(pressed))
    throw new Error(`${what}: a pressed row is not shaded (${rest} at rest, ${pressed} pressed)`);
}

/**
 * Throws where a pick list that scrolls is cut through a row: the rows in sight above the rows that
 * add (which stay in sight while the others scroll under them) must be `rows`, the last ending where
 * those begin, or at the list's foot.
 */
async function expectCut(list, what, rows) {
  const cut = await list.evaluate((el) => {
    const edge = el.getBoundingClientRect();
    const adds = [...el.querySelectorAll('[data-pick-add]')].map((add) => add.getBoundingClientRect());
    const foot = adds.length > 0 ? Math.min(...adds.map((add) => add.top)) : edge.bottom;
    const seen = [...el.querySelectorAll('[data-pick-row]:not([data-pick-add])')]
      .map((row) => row.getBoundingClientRect())
      .filter((row) => row.top < foot - 0.5);
    // Where the rows that add stand under what scrolls, that part scrolls, not the list.
    const scroller = el.querySelector('[data-pick-scroll]') ?? el;
    return {
      high: Math.round(edge.height * 10) / 10,
      more: scroller.scrollHeight > scroller.clientHeight,
      rows: seen.length,
      left: Math.round((foot - (seen.at(-1)?.bottom ?? 0)) * 10) / 10,
    };
  });
  if (!cut.more) throw new Error(`${what}: the list does not scroll, no row to hide`);
  if (cut.rows !== rows || Math.abs(cut.left) > 0.5)
    throw new Error(`${what}: the list is ${cut.high} px high, ${cut.rows} rows show, the last ${cut.left} px above its foot`);
}

/** A picture of the open panels and of what opened them, with room around them. */
async function shootMenu(page, tools, name, opener, panel = PANEL) {
  const boxes = [];
  for (const el of await page.locator(panel).all()) boxes.push(await el.boundingBox());
  if (opener) boxes.push(await opener.boundingBox());
  const seen = boxes.filter(Boolean);
  const [left, top] = [Math.min(...seen.map((b) => b.x)), Math.min(...seen.map((b) => b.y))];
  const right = Math.max(...seen.map((b) => b.x + b.width));
  const bottom = Math.max(...seen.map((b) => b.y + b.height));
  const view = page.viewportSize() ?? { width: 1280, height: 820 };
  const x = Math.max(0, left - 16);
  const y = Math.max(0, top - 16);
  await page.screenshot({
    path: tools.out(`${name}-menu.png`),
    clip: { x, y, width: Math.min(view.width - x, right - x + 16), height: Math.min(view.height - y, bottom - y + 16) },
  });
}

const DONE = 'ref,open:done';
/** The rows of the model menu: its models, not the effort's segments. */
const MODEL_ROWS = `:is(${ROWS}):not([data-menu-segments] *)`;
const GIT = 'ref,open:working,tabs:git=atlas,column:changes';
const NEW_CHAT = 'ref,open:working,tabs:git=atlas+new=atlas,column:files';
const FILES = 'ref,open:done,tabs:git=atlas+chat,panel:files';
const PAGE = 'ref,open:done,tabs:git=atlas+browser=localhost:5173';
const FILE = 'ref,open:working,tabs:git=atlas+file=atlas/crates/runtime/src/session.rs';

/** The Git tab, its rows drawn. */
const gitTab = async (page) => {
  await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
  await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
  await pause(page, 500);
};
/** A web page of the browser tab, there. */
const webPage = (page) => page.locator('[data-mock-page]').waitFor({ state: 'visible', timeout: 10_000 });

/**
 * The model menu of a chat, the pointer on the row under the checked one. Its rows are the models: the
 * effort's segments under them stand side by side in a row of their own, no rows of the menu.
 */
const modelMenu = (name, flags) =>
  checked(name, flags, async (page, tools) => {
    const chip = page.getByRole('button', { name: /^Model:/ });
    await chip.click();
    await pause(page, 400);
    await page.getByRole('menuitemradio', { name: /^Sonnet/ }).hover();
    await pause(page, 300);
    await expectLook(page, 'the model menu', { lit: 'Sonnet', rows: MODEL_ROWS });
    await shootMenu(page, tools, name, chip);
  });

/** "Commit and push as" in the Git tab, the pointer on the profile under the checked one. */
const commitAs = (name, flags) =>
  checked(name, flags, async (page, tools) => {
    await gitTab(page);
    const box = page.locator('[data-git-pane="tab"] textarea[data-git-message]');
    await box.fill('Update the README');
    await box.blur();
    await pause(page, 200);
    const chip = page.locator('[data-git-pane="tab"] [data-measure="identity-chip"]');
    await chip.click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await page.getByRole('menuitemradio', { name: /^Work/ }).hover();
    await pause(page, 300);
    await expectLook(page, 'the profile menu', { lit: 'Work' });
    await shootMenu(page, tools, name, chip);
  });

/** The branches of the Git tab (Search's Check out a branch): a pick list in a popover, its groups, the check at the right. */
const branches = (name, flags) =>
  checked(name, flags, async (page, tools) => {
    await gitTab(page);
    const button = await openBranches(page);
    const rows = page.locator('[data-overlay="popover"] [data-pick-row]');
    await rows.nth(2).waitFor();
    await pause(page, 300);
    await expectLook(page, 'the branches', { lit: 'main' });
    await shootMenu(page, tools, name, button);
    await expectPress(page, rows.nth(2), 'the branches');
    // A name that is no branch yet: the row that makes it, under its line.
    await page.keyboard.type('task');
    await pause(page, 400);
    await page.locator('[data-overlay="popover"] [data-pick-add]').hover();
    await pause(page, 300);
    await expectLook(page, 'the branches with the row that makes one', { lit: 'Create' });
    await shootMenu(page, tools, `${name}-add`, button);
  });

export const scenes = {
  'menus-model': modelMenu('menus-model', DONE),
  'menus-model-light': modelMenu('menus-model-light', `${DONE},theme:light`),
  'menus-commit-as': commitAs('menus-commit-as', GIT),
  'menus-commit-as-light': commitAs('menus-commit-as-light', `${GIT},theme:light`),
  'menus-branches': branches('menus-branches', GIT),
  'menus-branches-light': branches('menus-branches-light', `${GIT},theme:light`),

  // A repository with 150 branches: nine of them under their group's words, none cut.
  'menus-branches-many': checked('menus-branches-many', `${GIT},git-refs-many`, async (page, tools) => {
    await gitTab(page);
    const button = await openBranches(page);
    const list = page.locator('[data-overlay="popover"] [role="listbox"]');
    await list.locator('[data-pick-row]').nth(9).waitFor();
    await pause(page, 400);
    await expectCut(list, 'the branches', 9);
    await shootMenu(page, tools, 'menus-branches-many', button);
    // A new name: the row that makes it under its line, and eight rows still above it.
    await page.keyboard.type('task/a');
    await pause(page, 400);
    if ((await list.locator('[data-pick-add]').count()) !== 1) throw new Error('no row makes the branch');
    await expectCut(list, 'the branches over the row that makes one', 8);
    await shootMenu(page, tools, 'menus-branches-many-add', button);
  }),

  // The chat's menu: icons, keys at the right, a line before what ends it; a row pressed is shaded.
  'menus-chat': checked('menus-chat', 'demo,open:m1', async (page, tools) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Fork/ }).hover();
    await pause(page, 300);
    await expectLook(page, 'the chat menu', { lit: 'Fork' });
    await shootMenu(page, tools, 'menus-chat', page.getByRole('button', { name: 'Chat menu' }));
    await expectPress(page, page.getByRole('menuitem', { name: /^Fork/ }), 'the chat menu');
    // Going, it takes no click: neither its panel nor bits-ui's wrapper around it.
    await page.keyboard.press('Escape');
    const going = await page.evaluate(() => {
      const panel = document.querySelector('[data-overlay="menu"][data-state="closed"]');
      return panel && [panel, panel.parentElement].map((el) => getComputedStyle(el).pointerEvents);
    });
    if (going?.some((events) => events !== 'none')) throw new Error(`a menu that goes takes clicks: ${going}`);
  }),

  // Under the keys the lit row has its ground and no ring, as under the pointer.
  'menus-keys': checked('menus-keys', 'demo,open:m1', async (page, tools) => {
    await pause(page, 600);
    const button = page.getByRole('button', { name: 'Chat menu' });
    await button.focus();
    await press(page, 'Enter');
    await page.locator('[data-overlay="menu"]').waitFor();
    await pause(page, 300);
    await press(page, 'ArrowDown');
    await pause(page, 200);
    const at = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
    await expectLook(page, 'the chat menu under the keys', { lit: at });
    await shootMenu(page, tools, 'menus-keys', button);
  }),

  // A right click on a tab: the rows of every menu.
  'menus-context': checked('menus-context', `${DONE},tabs:git=atlas+file=atlas/Cargo.toml`, async (page, tools) => {
    await pause(page, 900);
    await page.locator('[data-tab-kind="file"]').click({ button: 'right' });
    await page.locator('[data-overlay="menu"]').waitFor();
    await page.getByRole('menuitem', { name: /^Close others/ }).hover();
    await pause(page, 300);
    await expectLook(page, 'the context menu', { lit: 'Close others' });
    await shootMenu(page, tools, 'menus-context', page.locator('[data-tab-kind="file"]'));
  }),

  // A right click on a commit: groups under lines, the dangerous ones last.
  'menus-commit': checked('menus-commit', GIT, async (page, tools) => {
    await gitTab(page);
    const commit = page.locator('[data-git-rows] [data-git-row]').nth(3);
    await commit.click({ button: 'right' });
    await page.locator('[data-overlay="menu"]').waitFor();
    await page.locator('[data-overlay="menu"] [role="menuitem"]').nth(1).hover();
    await pause(page, 300);
    await expectLook(page, 'the menu of a commit');
    await shootMenu(page, tools, 'menus-commit', commit);
  }),

  // A submenu beside its row, its first row level with it.
  'menus-submenu': checked('menus-submenu', GIT, async (page, tools) => {
    await gitTab(page);
    const file = page.locator('[data-git-pane="tab"] [data-file-row]', { hasText: 'resize.rs' }).first();
    await file.click({ button: 'right' });
    await page.locator('[data-overlay="menu"]').waitFor();
    const ignore = page.getByRole('menuitem', { name: 'Ignore' });
    await ignore.hover();
    await page.locator('[data-overlay="menu"]').nth(1).waitFor();
    await pause(page, 300);
    await page.locator('[data-overlay="menu"]').nth(1).getByRole('menuitem').nth(1).hover();
    await pause(page, 300);
    await expectLook(page, 'the submenu', { lit: '*.rs' });
    const [row, first] = [
      await ignore.boundingBox(),
      await page.locator('[data-overlay="menu"]').nth(1).getByRole('menuitem').first().boundingBox(),
    ];
    if (Math.abs(row.y - first.y) > 1) throw new Error(`the submenu starts at ${first.y}, its row at ${row.y}`);
    await shootMenu(page, tools, 'menus-submenu', file);
  }),

  // The Files tree's menu.
  'menus-tree': checked('menus-tree', FILES, async (page, tools) => {
    const row = page.locator('[data-files-panel] [data-file-row]').nth(1);
    await row.waitFor({ timeout: 10_000 });
    await pause(page, 400);
    await row.click({ button: 'right' });
    await page.locator('[data-overlay="menu"]').waitFor();
    await page.locator('[data-overlay="menu"] [role="menuitem"]').nth(1).hover();
    await pause(page, 300);
    await expectLook(page, 'the menu of the tree');
    await shootMenu(page, tools, 'menus-tree', row);
  }),

  // A pick list in a popover (New chat's branch plate): its rows of two lines, its label, New
  // worktree last.
  'menus-start': checked('menus-start', 'worktree', async (page, tools) => {
    const chip = page.getByRole('button', { name: /^Starts in:/ });
    await chip.click();
    const rows = page.locator('[data-overlay="popover"] [data-pick-row]');
    await rows.nth(1).waitFor();
    await pause(page, 300);
    await rows.nth(1).hover();
    await pause(page, 300);
    const lit = (await rows.nth(1).locator('.truncate').first().textContent())?.trim() ?? '';
    await expectLook(page, 'the places to start in', { lit });
    await rows.last().hover();
    await pause(page, 300);
    await expectLook(page, 'the places at their last row', { lit: 'New worktree' });
    await shootMenu(page, tools, 'menus-start', chip);
  }),

  // New chat's account: marks with a second line, the row that links another.
  'menus-account': checked('menus-account', NEW_CHAT, async (page, tools) => {
    const chip = page.locator('[data-draft-account]');
    await chip.click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await page.getByRole('menuitem', { name: 'Link an AI account' }).hover();
    await pause(page, 300);
    await expectLook(page, 'the account menu', { lit: 'Link an AI account' });
    await shootMenu(page, tools, 'menus-account', chip);
  }),

  // The + menu of the tab strip and its File step: a field over the rows, the row that makes a file.
  'menus-plus': checked('menus-plus', `${DONE},plus:file`, async (page, tools) => {
    const menu = page.locator('[data-measure="plus-menu"]');
    await menu.locator('[data-pick-row]').nth(2).waitFor({ timeout: 10_000 });
    await pause(page, 300);
    await menu.locator('[data-pick-row]').nth(2).hover();
    await pause(page, 300);
    await expectLook(page, 'the + menu');
    await shootMenu(page, tools, 'menus-plus', page.locator('[data-measure="tab-plus"]'));
  }),

  // The `/` list over the composer: groups, a second line, keys on its rows.
  'menus-slash': checked('menus-slash', 'demo,ext,open:m1', async (page, tools) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/');
    const list = page.locator('[data-slash-list]');
    await list.locator('[data-pick-row]').nth(2).waitFor();
    await pause(page, 300);
    await press(page, 'ArrowDown');
    await pause(page, 200);
    await expectLook(page, 'the slash list');
    await shootMenu(page, tools, 'menus-slash', chatBox(page));
  }),

  // A web page's More: the zoom stepper among the rows.
  'menus-more': checked('menus-more', PAGE, async (page, tools) => {
    await webPage(page);
    const button = page.locator('[data-browser-menu]');
    await button.click();
    await page.locator('[data-browser-more]').waitFor();
    await page.locator('[data-browser-more] [role="menuitem"]').nth(2).hover();
    await pause(page, 300);
    await expectLook(page, 'More of a page');
    await shootMenu(page, tools, 'menus-more', button);
  }),

  // Whose sign-ins a page uses: profiles with their marks, a line, then the private window.
  'menus-identity': checked('menus-identity', PAGE, async (page, tools) => {
    await webPage(page);
    const button = page.locator('[data-browser-identity]');
    await button.click();
    await page.locator('[data-browser-identities]').waitFor();
    await page.locator('[data-browser-identities] [role="menuitemradio"]').nth(1).hover();
    await pause(page, 300);
    await expectLook(page, 'the identity menu');
    await shootMenu(page, tools, 'menus-identity', button);
  }),

  // A select of the settings: a menu that only picks, opened on its choice.
  'menus-select': checked('menus-select', DONE, async (page, tools) => {
    await openSettings(page, 'Appearance');
    const select = page.locator('[data-settings-page] [data-select]').first();
    await select.click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await pause(page, 300);
    await page.locator('[data-overlay="menu"] [role="menuitemradio"]').nth(1).hover();
    await pause(page, 300);
    await expectLook(page, 'a select');
    await shootMenu(page, tools, 'menus-select', select);
  }),

  // The rows of the file's popover: what can be done with it, 2 px apart.
  'menus-file': checked('menus-file', FILE, async (page, tools) => {
    await page.locator('[data-file-tab] .cm-content').first().waitFor({ timeout: 15_000 });
    await pause(page, 400);
    const name = page.locator('[data-file-name]');
    await name.click();
    await page.locator('[data-file-popover]').waitFor();
    await page.locator('[data-do="relative"]').hover();
    await pause(page, 300);
    const gaps = await page.locator('[data-do]').evaluateAll((all) =>
      all.slice(1).map((el, i) => Math.round((el.getBoundingClientRect().top - all[i].getBoundingClientRect().bottom) * 10) / 10),
    );
    if (gaps.length === 0 || gaps.some((gap) => Math.abs(gap - 2) > 0.2))
      throw new Error(`the file's actions stand ${gaps.join(', ')} px apart, not 2`);
    await shootMenu(page, tools, 'menus-file', name);
    // Under the keys an action is lit as a menu's row is: its ground, no ring.
    await page.mouse.move(0, 0);
    for (let i = 0; i < 20; i++) {
      if (await page.evaluate(() => document.activeElement?.matches('[data-do="relative"]'))) break;
      await press(page, 'Tab');
    }
    const look = await page.evaluate(() => {
      const row = document.activeElement;
      if (!row?.matches('[data-do="relative"]')) return null;
      const style = getComputedStyle(row);
      return {
        lit: style.backgroundColor !== 'rgba(0, 0, 0, 0)',
        ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0,
      };
    });
    if (!look) throw new Error('Tab never came to "Copy relative path"');
    if (!look.lit || look.ring)
      throw new Error(`an action under the keys is ${look.lit ? '' : 'not '}lit, ${look.ring ? 'with' : 'without'} a ring`);
    await shootMenu(page, tools, 'menus-file-keys', name);
    // Last: a press gives the action the focus, which the keys above must reach by themselves.
    await expectPress(page, page.locator('[data-do="relative"]'), "the file's actions");
  }),

  // The file's languages (its status row's language, Other language): eight rows and no part of a
  // ninth, the list ending at a row's foot.
  'menus-language': checked('menus-language', FILE, async (page, tools) => {
    await page.locator('[data-file-tab] .cm-content').first().waitFor({ timeout: 15_000 });
    await pause(page, 400);
    const name = page.locator('[data-status="language"]');
    await name.click();
    await page.getByRole('menuitem', { name: 'Other language' }).click();
    const list = page.locator('[data-file-status-list="language"] [role="listbox"]');
    await list.locator('[data-pick-row]').nth(8).waitFor();
    await pause(page, 400);
    // It opens on the file's language, lit and checked at the right (no other is), under three rows:
    // the list's top at a row's, its foot at a row's.
    const now = await list.evaluate((el) => {
      const edge = el.getBoundingClientRect();
      const lit = el.querySelector('[aria-selected="true"]');
      const rows = [...el.querySelectorAll('[data-pick-row]')].map((row) => row.getBoundingClientRect());
      const seen = rows.filter((row) => row.bottom > edge.top + 0.5 && row.top < edge.bottom - 0.5);
      return {
        lit: lit?.getAttribute('data-value') ?? null,
        above: lit ? seen.filter((row) => row.bottom <= lit.getBoundingClientRect().top).length : null,
        ends: [Math.round((seen[0].top - edge.top) * 10) / 10, Math.round((edge.bottom - seen.at(-1).bottom) * 10) / 10],
        checked: [...el.querySelectorAll('[data-pick-row]')]
          .filter((row) => row.querySelector('.lucide-check'))
          .map((row) => row.getAttribute('data-value')),
      };
    });
    if (now.lit !== 'Rust' || now.above !== 3 || now.ends.some((x) => Math.abs(x) > 0.5) || now.checked.join() !== 'Rust')
      throw new Error(
        `the languages open on ${now.lit} under ${now.above} rows, ${now.ends.join(' and ')} px from the ends, ${now.checked.join(', ') || 'none'} checked`,
      );
    await shootMenu(page, tools, 'menus-language-now', name);
    // From the top: the rows inside the panel's padding, as every menu's, and eight of them in sight.
    await list.evaluate((el) => el.scrollTo({ top: 0 }));
    await pause(page, 200);
    await list.locator('[data-pick-row]').nth(1).hover();
    await pause(page, 300);
    await expectLook(page, 'the languages');
    await expectCut(list, 'the languages', 8);
    await shootMenu(page, tools, 'menus-language', name);
  }),

  // Settings too narrow for its list beside the page: the list opens as a menu of its rows, the
  // chosen one checked at the right, 2 px apart, lit by its ground under the pointer and the keys.
  'menus-settings-narrow': checked(
    'menus-settings-narrow',
    'ref,open:working,settings:projects,narrow,proj-many',
    async (page, tools) => {
      const current = page.locator('[data-master-current]');
      await current.click();
      const panel = '[data-overlay="popover"]';
      const rows = '[role="tab"], [data-master-add]';
      const tabs = page.locator(`${panel} [role="tab"]`);
      await tabs.nth(2).waitFor();
      await pause(page, 300);
      await tabs.nth(1).hover();
      await pause(page, 300);
      const hovered = ((await tabs.nth(1).textContent()) ?? '').trim();
      await expectLook(page, 'the narrow list', { panel, rows, lit: hovered.slice(0, 30) });
      const look = await page.evaluate((at) => {
        const all = [...document.querySelectorAll(`${at} [role="tab"]`)];
        const chosen = all.find((tab) => tab.getAttribute('aria-selected') === 'true');
        const check = chosen?.querySelector(':scope > svg:last-child');
        return {
          heights: [...new Set(all.map((tab) => Math.round(tab.getBoundingClientRect().height)))],
          checked: all.filter((tab) => tab.querySelector(':scope > svg:last-child')).length,
          right: check ? Math.round(chosen.getBoundingClientRect().right - check.getBoundingClientRect().right) : null,
          ground: chosen && !chosen.matches(':hover') ? getComputedStyle(chosen).backgroundColor : null,
          // The panel's sides on the row's border, not a pixel inside it.
          edges: (() => {
            const row = document.querySelector('[data-master-current]')?.parentElement?.getBoundingClientRect();
            const box = document.querySelector(at)?.getBoundingClientRect();
            return row && box ? [Math.round(box.left - row.left), Math.round(box.right - row.right)] : null;
          })(),
        };
      }, panel);
      const problems = [];
      if (look.edges?.some((d) => d !== 0)) problems.push(`the panel stands ${look.edges.join(', ')} px off the row's sides`);
      if (look.heights.some((h) => h !== 30)) problems.push(`rows ${look.heights.join(', ')} high, not 30`);
      if (look.checked !== 1 || look.right !== 8)
        problems.push(`${look.checked} rows checked, ${look.right} px from the right`);
      if (look.ground && look.ground !== 'rgba(0, 0, 0, 0)') problems.push(`the chosen row has a ground (${look.ground})`);
      if (problems.length > 0) throw new Error(`the narrow list: ${problems.join('; ')}`);
      await shootMenu(page, tools, 'menus-settings-narrow', current);
      // Under the keys: the row the keys are at is lit and has no ring.
      await page.mouse.move(0, 0);
      await press(page, 'ArrowDown');
      await pause(page, 200);
      const at = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
      await expectLook(page, 'the narrow list under the keys', { panel, rows, lit: at.slice(0, 30) });
      await shootMenu(page, tools, 'menus-settings-narrow-keys', current);
    },
  ),

  // No AI account yet: the row that links one is alone, with no line over it.
  'menus-settings-narrow-none': checked(
    'menus-settings-narrow-none',
    'ref,open:working,settings:aiAccounts,narrow,acc-none',
    async (page, tools) => {
      const current = page.locator('[data-master-current]');
      await current.click();
      const panel = page.locator('[data-overlay="popover"]');
      await panel.locator('[data-master-add]').waitFor();
      await pause(page, 300);
      const lines = await panel.locator('[aria-hidden="true"].h-px').count();
      if (lines !== 0) throw new Error(`${lines} lines stand over the only row`);
      await shootMenu(page, tools, 'menus-settings-narrow-none', current);
    },
  ),

  // The same of AI accounts: their marks are 24, as in every menu.
  'menus-settings-narrow-accounts': checked(
    'menus-settings-narrow-accounts',
    'ref,open:working,settings:aiAccounts,narrow',
    async (page, tools) => {
      const current = page.locator('[data-master-current]');
      await current.click();
      const panel = '[data-overlay="popover"]';
      const tabs = page.locator(`${panel} [role="tab"]`);
      await tabs.nth(1).waitFor();
      await pause(page, 300);
      await tabs.nth(1).hover();
      await pause(page, 300);
      const hovered = ((await tabs.nth(1).textContent()) ?? '').trim();
      await expectLook(page, 'the narrow accounts', {
        panel,
        rows: '[role="tab"], [data-master-add]',
        lit: hovered.slice(0, 30),
      });
      const marks = await page
        .locator(`${panel} [role="tab"] [data-identity]`)
        .evaluateAll((all) => [...new Set(all.map((el) => Math.round(el.getBoundingClientRect().width)))]);
      if (marks.length !== 1 || marks[0] !== 24) throw new Error(`the marks are ${marks.join(', ')} px, not 24`);
      await shootMenu(page, tools, 'menus-settings-narrow-accounts', current);
    },
  ),

  // The editor's completions: rows 2 px apart, inside their panel.
  'menus-completion': checked('menus-completion', 'ref,open:working,tabs:git=atlas+untitled=atlas', async (page, tools) => {
    const content = page.locator('[data-file-tab] .cm-content').first();
    await content.waitFor({ timeout: 15_000 });
    await pause(page, 400);
    await content.click();
    await page.keyboard.type('session sessions sessionless\nses', { delay: 30 });
    await page.locator('.cm-tooltip-autocomplete li[aria-selected]').waitFor({ timeout: 10_000 });
    await pause(page, 300);
    await expectLook(page, 'the completions', {
      panel: '.cm-tooltip-autocomplete > ul',
      inset: 4,
      radius: '3px',
    });
    await shootMenu(page, tools, 'menus-completion', null, '.cm-tooltip-autocomplete');
  }),
};
