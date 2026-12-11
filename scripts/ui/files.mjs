// Scenes of files: the Files panel (its tree, find in files, Problems and References)
// and the chat's previews of files (rich cards, path links, a local image,
// the path menu and the `@` picker). The viewers' own scenes are viewers.mjs.

import { offCorners } from '../lib/corners.mjs';
import { chatBox, findInChat, mock, openStep, openWork, pause, ref, showWhole, step } from './lib.mjs';

// ---- The Files panel ----

/** What the screen `files` measures (the reference's markup). */
const PANEL = '[data-files-panel]';
// The rows stand 6 px into the panel, 6 round where the list ends (no rounder than its 14 less 6); the field over
// them as well. Their chevrons and the field's glyph 16 px in, the rows' own 10 into them.
const FILES = {
  'the field of the Files panel': {
    at: `${PANEL} [data-measure="find-field"]`,
    w: 379,
    h: 30,
    radius: 8,
  },
  'a row of the tree': {
    at: `${PANEL} [data-measure="tree-row"]`,
    h: 28,
    radius: 6,
  },
  'a top row of the tree': {
    at: `${PANEL} [data-measure="tree-row"][aria-level="1"]`,
    pad: '0px 10px',
  },
  'the field’s glyph': { at: `${PANEL} [data-measure="find-field"] svg`, of: PANEL, x: 16 },
  // As far over the line under it as under the panel's head: 10 px, 30 the field, 10.
  'the head of the field': { at: `${PANEL} > [data-pane-head]`, h: 50, pad: '10px 6px' },
};
/** The folders the picture shows open. */
const DRAWN = [
  'crates',
  'crates/pty',
  'crates/pty/src',
  'crates/runtime',
  'crates/runtime/src',
  'crates/runtime/tests',
];
const SCREEN = 'ref,open:done,tabs:git=atlas+chat,panel:files';
const FILE = 'ref,open:done,tabs:git=atlas+file=atlas/crates/runtime/src/session.rs,lang-problems';

/** What stands in the panel's corners is concentric with them (scripts/lib/corners.mjs). */
const roundIn = async (page) => same('the corners in the panel', await offCorners(page, PANEL), []);
const row = (page, path) => page.locator(`${PANEL} [data-file-row="${path}"]`);
/** The chat's media viewer at the first page of the PDF its Read took. */
const openMedia = async (page) => {
  await pause(page, 900);
  await openWork(page);
  await findInChat(page, step(page, 'read', 'spec.pdf'));
  await openStep(page, 'read', 'spec.pdf');
  await pause(page, 400);
  const thumb = await findInChat(page, page.locator('[data-pdf-card] [data-tool-images] button'));
  await thumb.click();
  await page.locator('[data-media-viewer]').waitFor({ timeout: 10_000 });
  await pause(page, 900);
};
/** The chat's media viewer at the answer's Markdown image; `wide`, with its file's actions in a row. */
const openMarkdownImage = async (page, wide = true) => {
  await pause(page, 900);
  const image = page.locator('[data-md-image]').last();
  await image.scrollIntoViewIfNeeded();
  await image.click();
  await page.locator('[data-media-viewer]').waitFor({ timeout: 10_000 });
  if (wide) await page.locator('[data-media-files]').waitFor({ timeout: 10_000 });
  await pause(page, 700);
};
/** Opens these folders of the tree, top first. */
const unfold = async (page, dirs = DRAWN) => {
  for (const dir of dirs) {
    const at = row(page, dir);
    await at.waitFor({ timeout: 10_000 });
    if ((await at.getAttribute('aria-expanded')) !== 'true') await at.click();
    await pause(page, 150);
  }
};
/** Presses the row of `from` and drags it over the row of `to`, the button still down. */
const dragRow = async (page, from, to) => {
  const a = await row(page, from).boundingBox();
  const b = await row(page, to).boundingBox();
  if (!a || !b) throw new Error(`no row of ${a ? to : from}`);
  await page.mouse.move(a.x + 60, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 70, a.y + a.height / 2 - 8, { steps: 3 });
  await page.mouse.move(b.x + 80, b.y + b.height / 2, { steps: 10 });
};
const query = (page) => page.locator(`${PANEL} [data-find-query]`);
const RESULT = `${PANEL} [data-find-results] [data-row-key]`;
/** Types into "Find in files" and waits for what it finds. */
const find = async (page, text, wait = RESULT) => {
  await query(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  if (wait) await page.locator(wait).first().waitFor({ timeout: 10_000 });
  await pause(page, 400);
};
/** Replace on, with this text. */
const replaceWith = async (page, text) => {
  await page.locator(`${PANEL} [data-find-chip="replace"]`).click();
  await page.locator(`${PANEL} input[data-find-replacement]`).fill(text);
  await pause(page, 200);
};
function same(what, is, should) {
  const [a, b] = [JSON.stringify(is), JSON.stringify(should)];
  if (a !== b) throw new Error(`${what}: ${a}, not ${b}`);
}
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
/** What has the focus: a tree row's path, a result's key, else its name. */
const focused = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el?.dataset.fileRow ?? el?.dataset.rowKey ?? el?.getAttribute('aria-label') ?? el?.tagName ?? '';
  });
/** The editor of the file tab on screen, its caret on the first `word` of the line that holds `line`. */
const caretOn = async (page, line, word) => {
  const text = page.locator('[data-file-tab] .cm-content').first();
  await text.waitFor({ timeout: 15_000 });
  const at = page.locator('[data-file-tab] .cm-line', { hasText: line }).first();
  await at.waitFor({ timeout: 10_000 });
  const box = await at.boundingBox();
  const offset = await at.evaluate((el, w) => {
    const range = document.createRange();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.textContent?.indexOf(w) ?? -1;
      if (i >= 0) {
        range.setStart(n, i + 1);
        range.setEnd(n, i + 2);
        const r = range.getBoundingClientRect();
        return { x: r.left, y: r.top + r.height / 2 };
      }
    }
    return null;
  }, word);
  if (!box || !offset) throw new Error(`no ${word} in the text`);
  await page.mouse.click(offset.x, offset.y);
  await pause(page, 200);
};

/** The tree's menu on crates/runtime, at Compress. */
const compressMenu = async (page) => {
  await unfold(page, ['crates', 'crates/runtime']);
  await row(page, 'crates/runtime').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Compress' }).hover();
  await page.locator('[data-compress="zip"]').waitFor({ timeout: 5000 });
  await pause(page, 500);
};

/** The tree as the pictures `files` and `term` draw it: those folders open, nothing selected. */
const drawn = async (page) => {
  await unfold(page);
  // Nothing selected, as drawn: a click beside the rows.
  await page.locator(`${PANEL} [data-tree-top]`).click({ position: { x: 200, y: 600 } });
  await page.mouse.move(700, 600);
  await pause(page, 400);
};

export const scenes = {
  ...ref('files', { run: drawn, sizes: FILES }),
  ...ref('term', { run: drawn }),

  // The tree's menu, the name box with its problem, the question before Delete, an empty folder.
  // The menu: every row with its mark, the tree's keys as caps, in five groups (open; make and
  // change; to the chat or an archive; its path and place; Delete).
  'files-menu': checked('files-menu', SCREEN, async (page) => {
    await unfold(page, ['crates', 'crates/runtime', 'crates/runtime/src']);
    await row(page, 'crates/runtime/src/session.rs').click({ button: 'right' });
    await pause(page, 500);
    const menu = page.locator('[data-overlay="menu"]');
    const rows = await menu.locator('[role="menuitem"]').evaluateAll((all) =>
      all.map((el) => ({
        name: el.querySelector('.truncate')?.textContent?.trim() ?? '',
        mark: el.querySelector('svg') !== null,
        keys: [...el.querySelectorAll('kbd')].map((cap) => cap.textContent).join(' '),
      })),
    );
    same('rows without a mark', rows.filter((r) => !r.mark).map((r) => r.name), []);
    same(
      'the keys as caps',
      rows.filter((r) => r.keys).map((r) => `${r.name}: ${r.keys}`),
      ['Open: Enter', 'Rename: F2', 'Copy path: Ctrl C', 'Delete: Del'],
    );
    same('the groups', await menu.locator('[role="separator"]').count(), 4);
  }),
  'files-name': mock(SCREEN, async (page) => {
    await unfold(page, ['crates']);
    await row(page, 'crates/bridge').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'New file' }).click();
    await pause(page, 300);
    await page.keyboard.type('what?');
    await page.keyboard.press('Enter');
    await pause(page, 400);
  }),
  'files-delete': mock(SCREEN, async (page) => {
    await row(page, 'README.md').click();
    await row(page, 'README.md').press('Delete');
    await pause(page, 500);
  }),
  // Compress: the formats with the names the new archives get; then the new one selected, with its
  // card (Open), or the card while it is written.
  'files-compress': mock(SCREEN, async (page) => {
    await compressMenu(page);
  }),
  // Its card 8 px into the panel's corner: the panel's radius less that.
  'files-compressed': checked('files-compressed', SCREEN, async (page) => {
    await compressMenu(page);
    await page.locator('[data-compress="zip"]').click();
    await page.locator(`${PANEL} [data-archive-card="done"]`).waitFor({ timeout: 10_000 });
    await row(page, 'crates/runtime.zip').waitFor({ timeout: 5000 });
    await pause(page, 500);
    await roundIn(page);
  }),
  // Compress with a password: a zip or a 7z (its names hidden too), the password typed twice.
  'files-compress-locked': mock(SCREEN, async (page) => {
    await compressMenu(page);
    await page.locator('[data-compress="locked"]').click();
    const dialog = page.locator('[data-new-password]');
    await dialog.waitFor({ timeout: 5000 });
    await dialog.getByText('runtime.7z').click();
    await page.locator('[data-new-password-field]').fill('correct horse');
    await page.locator('[data-new-password-again]').fill('correct horse');
    await page.locator('[data-new-password-names]').waitFor({ timeout: 5000 });
    await pause(page, 400);
  }),
  'files-compressed-locked': mock(SCREEN, async (page) => {
    await compressMenu(page);
    await page.locator('[data-compress="locked"]').click();
    await page.locator('[data-new-password-field]').fill('correct horse');
    await page.locator('[data-new-password-again]').fill('correct horse');
    await page.locator('[data-new-password] button[type="submit"]').click();
    await page.locator(`${PANEL} [data-archive-card="done"]`).waitFor({ timeout: 10_000 });
    await row(page, 'crates/runtime.zip').waitFor({ timeout: 5000 });
    await pause(page, 500);
  }),
  'files-compressing': mock(`${SCREEN},archive-slow`, async (page) => {
    await compressMenu(page);
    await page.locator('[data-compress="tarGz"]').click();
    await page.locator(`${PANEL} [data-archive-card="running"]`).waitFor({ timeout: 10_000 });
    await pause(page, 3200);
  }),
  // Drag to move: the folder a drop goes into ringed with what is in it, what moves dimmed beside
  // its label; then "Replace N files?" where files of the same name are there, and a folder of the
  // same name takes what the dropped one holds.
  'files-move': mock(SCREEN, async (page) => {
    await unfold(page, ['crates', 'crates/bridge']);
    await dragRow(page, 'README.md', 'crates/bridge');
    await pause(page, 300);
  }),
  // The top folder ringed as far from the panel's foot as from its sides, round as its corners.
  'files-move-top': checked('files-move-top', SCREEN, async (page) => {
    await unfold(page, ['crates', 'crates/bridge']);
    await dragRow(page, 'crates/bridge/Cargo.toml', 'README.md');
    await pause(page, 300);
    await page.locator(`${PANEL} [data-drop-top]`).waitFor();
    await roundIn(page);
  }),
  'files-clash': mock(SCREEN, async (page) => {
    await unfold(page, ['crates', 'crates/bridge']);
    await dragRow(page, 'Cargo.toml', 'crates/bridge');
    await page.mouse.up();
    await page.locator('[data-clash-dialog] [data-clash-names]').waitFor({ timeout: 10_000 });
    await pause(page, 500);
  }),
  'files-merge': mock(SCREEN, async (page) => {
    await unfold(page, ['crates', 'crates/bridge', 'crates/pty']);
    await dragRow(page, 'crates/pty/src', 'crates/bridge');
    await page.mouse.up();
    const names = page.locator('[data-clash-dialog] [data-clash-names] li');
    await names.first().waitFor({ timeout: 10_000 });
    same(
      'the file inside the folder of the same name',
      (await names.allTextContents()).map((name) => name.trim()),
      ['src/lib.rs'],
    );
    await pause(page, 500);
  }),
  // The whole drag by the mouse in a window too low for the tree: Esc ends it with nothing moved;
  // then the rows scroll at the tree's top edge until the folder is on screen, the drop there asks,
  // Enter replaces the file of the same name, and the moved row is selected with the focus.
  'files-move-keys': checked('files-move-keys', SCREEN, async (page) => {
    await page.setViewportSize({ width: 1280, height: 460 });
    await unfold(page);
    const tree = page.locator(`${PANEL} [data-tree-top]`);
    const scrollTop = () => tree.evaluate((el) => el.scrollTop);
    await tree.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 200);
    same('the tree scrolls', (await scrollTop()) > 0, true);
    await dragRow(page, 'Cargo.toml', 'docs');
    same('a drop target', await page.locator(`${PANEL} [data-drop="target"]`).count(), 1);
    same('a label', await page.locator(`${PANEL} [data-drag-label]`).count(), 1);
    await page.keyboard.press('Escape');
    same('after Esc', await page.locator(`${PANEL} [data-drop], ${PANEL} [data-drag-label]`).count(), 0);
    await page.mouse.up();
    await pause(page, 200);
    same('no question after Esc', await page.locator('[data-move-dialog]').count(), 0);

    await dragRow(page, 'Cargo.toml', 'docs');
    const box = await tree.boundingBox();
    if (!box) throw new Error('no tree');
    const before = await scrollTop();
    await page.mouse.move(box.x + 120, box.y + 4, { steps: 4 });
    await page.waitForFunction(
      (at) => document.querySelector(at)?.scrollTop === 0,
      `${PANEL} [data-tree-top]`,
      { timeout: 10_000 },
    );
    same('the rows scrolled at the top edge', before > 0 && (await scrollTop()) === 0, true);
    const bridge = await row(page, 'crates/bridge').boundingBox();
    if (!bridge) throw new Error('crates/bridge is not on screen after the scroll');
    await page.mouse.move(bridge.x + 80, bridge.y + bridge.height / 2, { steps: 6 });
    same('the folder is the target', await row(page, 'crates/bridge').getAttribute('data-drop'), 'target');
    await page.mouse.up();
    await page.locator('[data-clash-dialog]').waitFor({ timeout: 10_000 });
    await pause(page, 200);
    await page.keyboard.press('Enter');
    await page.locator('[data-clash-dialog]').waitFor({ state: 'detached', timeout: 10_000 });
    await pause(page, 500);
    same('the moved row has the focus', await focused(page), 'crates/bridge/Cargo.toml');
    same(
      'the moved row is selected',
      await row(page, 'crates/bridge/Cargo.toml').getAttribute('aria-selected'),
      'true',
    );
    same('nothing is kept beside it', await row(page, 'crates/bridge/Cargo (2).toml').count(), 0);
    await tree.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await row(page, 'README.md').waitFor({ timeout: 10_000 });
    same('it left the top', await row(page, 'Cargo.toml').count(), 0);
  }),
  // Opening the panel is calm: the field stands where it will from the first frame, the tree comes
  // once, scrolled once, with the file on screen in view, also from a slow disk.
  'files-opening': checked(
    'files-opening',
    'ref,open:done,tabs:git=atlas+file=atlas/crates/runtime/src/session.rs,files-slow',
    async (page) => {
      await pause(page, 900);
      // Every frame from the click on: where the field stands, whether the rows show, their scroll.
      await page.evaluate(() => {
        const frames = [];
        window.__frames = frames;
        const start = performance.now();
        const look = () => {
          const field = document.querySelector(
            '[data-files-panel] [data-measure="find-field"], [data-files-panel] [data-files-waiting]',
          );
          const tree = document.querySelector('[data-files-panel] [data-tree-top]');
          frames.push({
            panel: document.querySelector('[data-files-panel]') !== null,
            field: field ? Math.round(field.getBoundingClientRect().y) : null,
            shown:
              tree !== null &&
              getComputedStyle(tree).opacity !== '0' &&
              tree.querySelector('[data-file-row]') !== null,
            top: tree ? Math.round(tree.scrollTop) : null,
            rows: tree ? tree.querySelectorAll('[data-file-row]').length : 0,
          });
          if (performance.now() - start < 1500) requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
      await page.locator('[data-panel-button="files"]:visible').first().click();
      await pause(page, 1800);
      const frames = await page.evaluate(() => window.__frames);
      const fields = [...new Set(frames.map((f) => f.field).filter((y) => y !== null))];
      same('the field from the panel’s first frame', frames.filter((f) => f.panel && f.field === null).length, 0);
      same('the field never moves', fields.length, 1);
      const shown = frames.filter((f) => f.shown);
      if (shown.length === 0) throw new Error('the rows never showed');
      same('the rows show once', frames.findIndex((f) => f.shown) + shown.length, frames.length);
      same('scrolled once, before they show', [...new Set(shown.map((f) => f.top))].length, 1);
      same('no rows come after they show', [...new Set(shown.map((f) => f.rows))].length, 1);
      const file = row(page, 'crates/runtime/src/session.rs');
      same('the file on screen is selected', await file.getAttribute('aria-selected'), 'true');
      const tree = await page.locator(`${PANEL} [data-tree-top]`).boundingBox();
      const at = await file.boundingBox();
      if (!tree || !at || at.y < tree.y || at.y + at.height > tree.y + tree.height)
        throw new Error('the file on screen is out of view');
    },
  ),
  'files-empty': mock(`${SCREEN},files-empty`, (page) => pause(page, 900)),
  'files-failed': mock(`${SCREEN},files-fail`, (page) => pause(page, 900)),
  // The system refuses the project's folder as a root: the panel says why, with what helps.
  'files-refused': checked('files-refused', `${SCREEN},files-refused`, async (page) => {
    await page.locator(`${PANEL} [data-refused-folder="denied"]`).waitFor({ timeout: 10_000 });
    await pause(page, 300);
  }),

  // The keys of the tree and of the results, and Esc in the field.
  'files-keys': checked('files-keys', SCREEN, async (page) => {
    await row(page, 'Cargo.toml').click();
    same('a click', await focused(page), 'Cargo.toml');
    await page.keyboard.press('Home');
    same('Home', await focused(page), 'apps');
    await page.keyboard.press('ArrowDown');
    same('Down', await focused(page), 'crates');
    await page.keyboard.press('ArrowRight');
    await pause(page, 300);
    await page.keyboard.press('ArrowRight');
    same('Right twice', await focused(page), 'crates/bridge');
    await page.keyboard.press('ArrowLeft');
    same('Left', await focused(page), 'crates');
    await page.keyboard.press('End');
    same('End', await focused(page), 'README.md');
    await page.keyboard.press('Home');
    same('Home', await focused(page), 'apps');
    await page.keyboard.type('sc');
    same('typing', await focused(page), 'scripts');
  }),
  'find-keys': checked('find-keys', `${SCREEN},find-perf`, async (page) => {
    await find(page, 'resize');
    await pause(page, 1500);
    // 200 rows down by keys: the focus moves with them however far the list is windowed.
    await query(page).press('ArrowDown');
    for (let i = 0; i < 200; i++) await page.keyboard.press('ArrowDown');
    const at = await focused(page);
    if (!at.startsWith('l:')) throw new Error(`after 200 rows the focus is on ${at}`);
    const mounted = await page.locator(RESULT).count();
    if (mounted > 90) throw new Error(`${mounted} rows are drawn: the list is not windowed`);
    await page.keyboard.press('Escape');
    const back = await page.evaluate(() => document.activeElement?.hasAttribute('data-find-query') ?? false);
    same('Esc goes back to the field', back, true);
  }),
  'find-esc': checked('find-esc', `${SCREEN},find-slow`, async (page) => {
    await query(page).click();
    await page.keyboard.type('size');
    await page.keyboard.press('Enter');
    await pause(page, 300);
    await page.keyboard.press('Escape');
    same('Esc stops the search', await page.locator(`${PANEL} [data-find-stop]`).count(), 0);
    await page.keyboard.press('Escape');
    same('then clears the field', await query(page).inputValue(), '');
    await page.keyboard.press('Escape');
    const tree = await page.evaluate(() => !!document.activeElement?.closest('[data-tree-top]'));
    same('then goes to the tree', tree, true);
  }),

  // Find in files: results, replace with its preview and question, filters, the states.
  find: mock(SCREEN, async (page) => {
    await find(page, 'size');
    await page.mouse.move(700, 600);
  }),
  'find-replace': mock(`${SCREEN},mcp-file`, async (page) => {
    await find(page, 'size');
    await replaceWith(page, 'dims');
    await page.locator(`${RESULT}[data-row-key^="l:"]`).first().click();
    await pause(page, 500);
  }),
  'find-confirm': mock(SCREEN, async (page) => {
    await find(page, 'size');
    await replaceWith(page, 'dims');
    await page.locator(`${PANEL} [data-find-replace-all]`).click();
    await page.locator('[data-replace-dialog]').waitFor();
    await pause(page, 600);
  }),
  // With a regular expression each file shows its first new line: one that starts further in leads
  // with "…", as a found line does.
  'find-confirm-regex': mock(SCREEN, async (page) => {
    await query(page).click();
    await page.keyboard.press('Alt+KeyR');
    await find(page, 'last_size\\.load');
    await replaceWith(page, 'size_now');
    await page.locator(`${PANEL} [data-find-replace-all]`).click();
    await page.locator('[data-replace-dialog] [data-replace-line]').first().waitFor();
    await pause(page, 600);
    const line = (await page.locator('[data-replace-dialog] [data-replace-line]').first().textContent()) ?? '';
    if (!line.startsWith('…')) throw new Error(`the new line reads "${line}"`);
  }),
  'find-replaced': mock(SCREEN, async (page) => {
    await find(page, 'size');
    await replaceWith(page, 'dims');
    await page.locator(`${PANEL} [data-find-replace-all]`).click();
    await page.locator('[data-replace-confirm]').click();
    await pause(page, 800);
  }),
  'find-filter': mock(SCREEN, async (page) => {
    await find(page, 'size');
    await page.locator(`${PANEL} [data-find-chip="filter"]`).click();
    await page.locator(`${PANEL} input[data-find-include]`).fill('crates/runtime/**');
    await pause(page, 900);
  }),
  'find-context': mock(SCREEN, async (page) => {
    await find(page, 'last_size');
    await page.locator(`${PANEL} [data-find-chip="context"]`).click();
    await pause(page, 900);
  }),
  'find-error': mock(SCREEN, async (page) => {
    await query(page).click();
    await page.keyboard.press('Alt+KeyR');
    await page.keyboard.type('size_for(');
    await page.keyboard.press('Enter');
    await pause(page, 600);
  }),
  'find-none': mock(SCREEN, async (page) => {
    await find(page, 'nothing like this', `${PANEL} [data-find-none]`);
  }),
  'find-limit': mock(`${SCREEN},find-many`, async (page) => {
    await find(page, 'resize');
    await page.locator(`${PANEL} [data-find-results] [role="tree"]`).evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.locator(`${PANEL} [data-find-note="limit"]`).waitFor({ timeout: 10_000 });
    await pause(page, 400);
  }),
  // No file is named so: nothing is found until the slow search ends. Meanwhile the field's spinner
  // says it searches and the panel keeps the tree, as it was, with no spinner of its own coming
  // and going (FilesPanel: the results come with the search's first answer).
  'find-searching': mock(`${SCREEN},find-slow`, async (page) => {
    await find(page, 'unpack', null);
    await page.locator(`${PANEL} [data-find-stop]`).waitFor({ timeout: 10_000 });
    await pause(page, 600);
    if (!(await page.locator(`${PANEL} [role="tree"]`).first().isVisible()))
      throw new Error('the panel does not keep what it showed while the search runs');
    if (await page.locator(`${PANEL} [data-steady-late]`).count())
      throw new Error('the panel gives way to a spinner while the field says it searches');
  }),
  'find-recent': mock(SCREEN, async (page) => {
    await find(page, 'size');
    await page.locator(`${RESULT}[data-row-key^="l:"]`).first().click();
    await query(page).fill('');
    await pause(page, 300);
    await query(page).press('ArrowDown');
    await pause(page, 500);
  }),
  // The first batch on screen from Enter, and 20,000 lines that scroll (the perf scene).
  'find-perf': checked('find-perf', `${SCREEN},find-perf`, async (page) => {
    await query(page).click();
    await page.keyboard.type('resize');
    await pause(page, 400);
    const shown = await page.evaluate(
      (panel) =>
        new Promise((resolve) => {
          const field = document.querySelector(`${panel} [data-find-query]`);
          const start = performance.now();
          const look = () => {
            if (document.querySelector(`${panel} [data-find-results] [data-row-key]`))
              resolve(performance.now() - start);
            else requestAnimationFrame(look);
          };
          field?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          requestAnimationFrame(look);
        }),
      PANEL,
    );
    await page.locator(`${PANEL} [data-find-fold]`).waitFor({ timeout: 10_000 });
    await pause(page, 600);
    const frames = await page.evaluate(
      (panel) =>
        new Promise((resolve) => {
          const list = document.querySelector(`${panel} [data-find-results] [role="tree"]`);
          if (!list) return resolve([]);
          const times = [];
          let last = performance.now();
          let n = 0;
          const step = () => {
            const now = performance.now();
            times.push(now - last);
            last = now;
            list.scrollTop += 240;
            if (++n < 240) requestAnimationFrame(step);
            else resolve(times);
          };
          requestAnimationFrame(step);
        }),
      PANEL,
    );
    const sorted = [...frames].slice(1).sort((a, b) => a - b);
    const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    console.log(
      `find-perf: first batch on screen ${Math.round(shown)} ms; scroll frame p95 ${p95.toFixed(1)} ms`,
    );
    if (shown > 100) throw new Error(`the first batch took ${Math.round(shown)} ms`);
    if (p95 > 1000 / 60 + 2) throw new Error(`scrolling 20,000 lines: p95 frame ${p95.toFixed(1)} ms`);
  }),

  // Problems and References in the Files panel, from the mock's Rust server.
  'files-problems': mock(FILE, async (page) => {
    await page.locator('[data-file-tab] .cm-content').first().waitFor({ timeout: 15_000 });
    await pause(page, 800);
    await page.keyboard.press('Control+Shift+KeyM');
    await page.locator(`${PANEL} [data-problems] [data-problem]`).first().waitFor({ timeout: 10_000 });
    await pause(page, 500);
  }),
  'files-references': mock(FILE, async (page) => {
    await pause(page, 800);
    await caretOn(page, 'pub fn size_for', 'size_for');
    await page.keyboard.press('Shift+F12');
    await page.locator(`${PANEL} [data-references] [data-reference]`).first().waitFor({ timeout: 10_000 });
    await pause(page, 600);
  }),

  // Chat previews on the dev mocks (`previews` adds m1's turn with rich cards, path
  // links, a local image and formulas). Each viewer opens from a code span in the answer.
  'preview-cards': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    await openWork(page);
    const read = await findInChat(page, step(page, 'read', 'session.rs'));
    await showWhole(page, 'read', 'session.rs');
    await showWhole(page, 'edit', 'README.md');
    await pause(page, 600);
    await read.scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),
  'preview-cards-2': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    await openWork(page);
    for (const kind of ['write', 'bash']) {
      const row = await findInChat(page, step(page, kind).last());
      await row.scrollIntoViewIfNeeded();
      await showWhole(page, kind);
      await pause(page, 400);
    }
    await step(page, 'write').last().scrollIntoViewIfNeeded();
    await pause(page, 600);
    // Copy output in its box's corner, round with it.
    same('the corners of the steps', await offCorners(page, '[data-step-body]'), []);
  }),
  'preview-answer': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-math]').last().scrollIntoViewIfNeeded();
    await pause(page, 1200);
  }),
  // The chat's media viewer over its column: a page of the PDF among all of the chat's pictures.
  'preview-media': mock('demo,previews,images,open:m1', async (page) => {
    await openMedia(page);
    // Its plates in the island's corners round with them.
    same('the corners of the viewer', await offCorners(page, '[data-media-viewer]'), []);
  }),
  'preview-media-zoom': mock('demo,previews,images,open:m1', async (page) => {
    await openMedia(page);
    for (let i = 0; i < 4; i++) await page.keyboard.press('+');
    await pause(page, 300);
    const box = await page.locator('[data-media-stage]').boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 - 160, box.y + box.height / 2 - 90, { steps: 6 });
      await page.mouse.up();
    }
    await pause(page, 400);
  }),
  // A click beside the picture closes the viewer, wherever it is: the bar's ground above it, the
  // strip's beside the small pictures, the stage's. One on the picture or its bar's frame does not.
  'preview-media-beside': checked('preview-media-beside', 'demo,previews,images,open:m1', async (page) => {
    const viewer = page.locator('[data-media-viewer]');
    const thumb = page.locator('[data-pdf-card] [data-tool-images] button');
    const at = async (where) => {
      if ((await thumb.count()) === 0) await openMedia(page);
      else {
        await thumb.first().click();
        await viewer.waitFor({ timeout: 10_000 });
        await pause(page, 600);
      }
      const box = await viewer.boundingBox();
      const img = await page.locator('[data-media-image]').boundingBox();
      if (!box || !img) throw new Error('the viewer has no place');
      const [x, y] = where(box, img);
      await page.mouse.click(x, y);
      await pause(page, 400);
      return viewer.count();
    };
    same('over the picture', await at((_, img) => [img.x + img.width / 2, img.y - 40]), 0);
    same('beside the strip', await at((box) => [box.x + 24, box.y + box.height - 12]), 0);
    same('beside it on the stage', await at((box, img) => [box.x + 6, img.y + 30]), 0);
    same('on the picture', await at((_, img) => [img.x + img.width / 2, img.y + img.height / 2]), 1);
    const label = await page.locator('[data-media-label]').boundingBox();
    if (label) await page.mouse.click(label.x + 4, label.y + label.height / 2);
    await pause(page, 300);
    same('on its label', await viewer.count(), 1);
  }),
  // The viewer's Copy says what came of it at itself, also after Enter. (The mocks' chart.png is
  // SVG text, which no clipboard takes as PNG: here it says the clipboard could not be used.)
  'preview-media-copied': checked('preview-media-copied', 'demo,previews,images,open:m1', async (page) => {
    await page
      .context()
      .grantPermissions(['clipboard-read', 'clipboard-write'])
      .catch(() => {});
    await openMarkdownImage(page);
    const copy = page.locator('[data-media-copy]');
    await copy.focus();
    await page.keyboard.press('Enter');
    await pause(page, 400);
    const tip = page.locator('[role="tooltip"][data-state="open"]');
    const said = (await tip.textContent())?.trim();
    same('the tooltip', ['Copied', 'The clipboard could not be used.'].includes(said ?? ''), true);
    const [at, under] = [await copy.boundingBox(), await tip.boundingBox()];
    same(
      'the tooltip is under the Copy button',
      Boolean(
        at &&
        under &&
        under.y >= at.y + at.height &&
        under.x <= at.x + at.width &&
        under.x + under.width >= at.x,
      ),
      true,
    );
  }),
  // A Markdown image of the answer: what its file can do beside it.
  'preview-media-markdown': mock('demo,previews,images,open:m1', async (page) => {
    await openMarkdownImage(page);
  }),
  // Then "Show in the Files panel": the tree shows it selected.
  'preview-media-files': mock('demo,previews,images,open:m1', async (page) => {
    await openMarkdownImage(page);
    await page.locator('[data-media-files]').click();
    await page
      .locator('[data-files-panel] [data-file-row="docs/previews/chart.png"]')
      .waitFor({ timeout: 10_000 });
    await pause(page, 700);
  }),
  // A chat column 370 px wide (as beside a docked panel): the bar fits, the file's actions are one
  // menu.
  'preview-media-narrow': mock('demo,previews,images,open:m1', async (page) => {
    await page.setViewportSize({ width: 640, height: 720 });
    await openMarkdownImage(page, false);
    await page.locator('[data-media-actions] [aria-label="More"]').click();
    await page.locator('[role="menuitem"]').first().waitFor({ timeout: 10_000 });
    await pause(page, 500);
  }),
  'preview-path-menu': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    const span = page.locator('[data-path-link]').filter({ hasText: 'docs/previews/guide.md' }).last();
    await span.scrollIntoViewIfNeeded();
    await span.click({ button: 'right' });
    await pause(page, 600);
  }),
  'preview-at': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    await chatBox(page).click();
    await page.keyboard.type('Look at @docs/prev');
    await pause(page, 2500);
  }),
};
