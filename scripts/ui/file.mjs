// Scenes of a file's tab: the drawn screen,
// its header and its folders, popover, strips, find bar, menu, modes (Blame, History) and states, over
// the dev mocks' world `ref`.

import { mock, pause, ref, same } from './lib.mjs';

/** What the screen `file` measures (the reference's markup). */
const HEADER = { 'the header of a file': { at: '[data-file-tab] [data-measure="header"]', h: 46, pad: '0px 18px' } };
const FILE = {
  ...HEADER,
  'the chips': { at: '[data-file-tab] [data-measure="chips"] > *', h: 22 },
  'a line of code': { at: '[data-file-tab] .cm-line', h: 21 },
  'a number': { at: '[data-file-tab] .cm-lineNumbers .cm-gutterElement:not(:first-child)', w: 24, h: 21 },
};
const SESSION = 'crates/runtime/src/session.rs';
const at = (path) => `ref,open:working,tabs:git=atlas+file=atlas/${path}`;
const FLAGS = at(SESSION);
/** An unsaved new file of the project (the + menu's New file). */
const UNTITLED = "ref,open:working,tabs:git=atlas+untitled=atlas";

/** The text of the file on screen, once it is there. */
const editor = async (page) => {
  await page.locator('[data-file-tab] .cm-content').first().waitFor({ timeout: 15_000 });
  await pause(page, 400);
};
/**
 * The drawn lines in view, 86 to 97 as in the picture: line 86 stands where line 1 did, and the text
 * scrolls past its end, so nothing follows 97.
 */
const toDrawn = async (page) => {
  await editor(page);
  await page.evaluate(() => {
    const scroller = document.querySelector('[data-file-tab] .cm-scroller');
    const line = document.querySelector('[data-file-tab] .cm-line');
    if (scroller && line) scroller.scrollTop = 85 * line.getBoundingClientRect().height;
  });
  await pause(page, 300);
};
const type = async (page, text) => {
  await page.locator('[data-file-tab] .cm-content').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
};
const strip = (id) => (page) => page.locator(`[data-file-strip="${id}"]`).waitFor({ timeout: 10_000 });

/** The folders the picture shows open besides the file's own: the Files panel opens those itself. */
const DRAWN_OPEN = ['crates/pty', 'crates/pty/src', 'crates/runtime/tests'];

export const scenes = {
  ...ref('file', {
    flags: 'panel:files',
    run: async (page) => {
      await editor(page);
      for (const dir of DRAWN_OPEN) {
        const row = page.locator(`[data-files-panel] [data-file-row="${dir}"]`);
        await row.waitFor({ timeout: 10_000 });
        if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
        await pause(page, 150);
      }
      // The tab's file is the tree's selected row again (2.1: the active file is revealed).
      await page.locator('[data-files-panel] [data-file-row="crates/runtime/src/session.rs"]').click();
      await toDrawn(page);
      await page.mouse.move(700, 600);
      await pause(page, 300);
    },
    sizes: FILE,
  }),
  ...ref('chd', {
    run: async (page) => {
      // A row of the Changes panel opens the file's Diff, which has no pill of its own.
      await page
        .locator('[data-git-pane="panel"] [data-file-row]', { hasText: 'session.rs' })
        .first()
        .locator('button')
        .first()
        .click();
      await page.locator('[data-file-tab] [data-git-diff] [data-diff]').first().waitFor({ timeout: 10_000 });
      await pause(page, 400);
    },
    sizes: {
      ...HEADER,
      'a row of a diff': { at: '[data-file-tab] [data-git-diff] [data-diff]', h: 21, pad: '0px 18px' },
    },
  }),

  // The popover of the name: the facts of the text, and a choice of one.
  'file-popover': mock(FLAGS, async (page) => {
    await editor(page);
    await page.locator('[data-file-name]').click();
    await page.locator('[data-file-popover="facts"]').waitFor();
    await pause(page, 300);
  }),
  'file-popover-encoding': mock(FLAGS, async (page) => {
    await editor(page);
    await page.locator('[data-file-name]').click();
    await page.locator('[data-fact="encoding"]').click();
    await page.getByRole('menuitem', { name: 'Save with' }).click();
    await page.locator('[data-file-popover="saveWith"]').waitFor();
    await page.keyboard.type('cyr');
    await pause(page, 300);
  }),
  'file-popover-preview': mock(at('README.md'), async (page) => {
    await page.locator('[data-file-preview="markdown"]').waitFor({ timeout: 15_000 });
    await page.locator('[data-file-name]').click();
    await page.locator('[data-file-popover="facts"]').waitFor();
    await pause(page, 300);
  }),
  'file-findbar': mock(FLAGS, async (page) => {
    await toDrawn(page);
    await page.locator('[data-file-tab] .cm-content').first().click();
    await page.keyboard.press('Control+KeyH');
    await page.keyboard.type('size');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await pause(page, 400);
    const count = await page.locator('[data-find-count]').innerText();
    if (!/^\d+ of \d+$/.test(count.trim())) throw new Error(`the find bar says "${count}"`);
    if ((await page.locator('[data-find-bar] input').first().inputValue()) !== 'size')
      throw new Error('the find bar lost what was typed');
  }),
  'file-menu': mock(FLAGS, async (page) => {
    await toDrawn(page);
    const line = page.locator('[data-file-tab] .cm-line', { hasText: 'pub fn resize' });
    await line.dblclick();
    await line.click({ button: 'right' });
    await page.locator('[data-overlay="menu"]').waitFor();
    await pause(page, 300);
  }),
  'file-preview': mock(at('README.md'), async (page) => {
    await page.locator('[data-file-preview="markdown"]').waitFor({ timeout: 15_000 });
    await pause(page, 600);
  }),
  // Blame: the editor, with who wrote each run left of the numbers, a commit's card on hover, and
  // the card of the caret's line from the text's menu.
  'file-blame': mock(FLAGS, async (page, { shot }) => {
    await editor(page);
    await page.getByRole('tab', { name: 'Blame' }).click();
    await page.locator('[data-file-tab] [data-git-blame-who]').first().waitFor({ timeout: 10_000 });
    if ((await page.locator('[data-file-tab] .cm-content').getAttribute('contenteditable')) !== 'true')
      throw new Error('Blame is not the editor');
    await pause(page, 400);
    await shot('lines');
    await page.locator('[data-file-tab] [data-git-blame-who]').first().hover();
    await page.locator('[data-git-blame-card]').waitFor({ timeout: 10_000 });
    await pause(page, 300);
    await shot('hover');
    // The keys' way: the text's menu shows the commit of the caret's line, the focus in its card.
    await page.mouse.move(700, 500);
    await page.locator('[data-git-blame-card]').waitFor({ state: 'detached', timeout: 10_000 });
    await page.locator('[data-file-tab] .cm-content').click();
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menuitem', { name: 'Show commit of this line' }).click();
    await page.locator('[data-git-blame-card] button:focus').waitFor({ timeout: 10_000 });
    await pause(page, 300);
  }),
  // Blame before git answers (git-blame-slow: 3 s): the column is there at once, a placeholder on
  // each line, and the code stands where it stands with the answer.
  'file-blame-wait': mock(`${FLAGS},git-blame-slow`, async (page, { shot }) => {
    await editor(page);
    const box = (selector) => page.locator(`[data-file-tab] ${selector}`).first().boundingBox();
    await page.getByRole('tab', { name: 'Blame' }).click();
    await page.locator('[data-file-tab] [data-git-blame-wait]').first().waitFor({ timeout: 2_000 });
    const [code, column] = [await box('.cm-content'), await box('.cm-blameGutter')];
    same('the column before git answers', column?.width, 120);
    await pause(page, 300);
    await shot('wait');
    await page.locator('[data-file-tab] [data-git-blame-who]').first().waitFor({ timeout: 10_000 });
    if (await page.locator('[data-file-tab] [data-git-blame-wait]').count()) throw new Error('a placeholder stayed');
    same('where the code starts once git answers', (await box('.cm-content'))?.x, code?.x);
    same('the column once git answers', (await box('.cm-blameGutter'))?.width, 120);
    await pause(page, 300);
  }),
  // The bars in Fog.
  'file-blame-fog': mock(`${FLAGS},theme:light`, async (page) => {
    await editor(page);
    await page.getByRole('tab', { name: 'Blame' }).click();
    await page.locator('[data-file-tab] [data-git-blame-who]').first().waitFor({ timeout: 10_000 });
    await pause(page, 400);
  }),
  // History: the commits that changed the file, without the names of branches and tags; one of them
  // opens in the Git tab, selected in the graph, with its details.
  'file-history': mock(FLAGS, async (page, { shot }) => {
    await editor(page);
    await page.getByRole('tab', { name: 'History' }).click();
    const rows = page.locator('[data-file-history] [data-git-history-row]');
    await rows.first().waitFor({ timeout: 10_000 });
    if (await page.locator('[data-file-history] [data-column="refs"], [data-file-history] [data-ref]').count())
      throw new Error('the history has the names of branches');
    await pause(page, 300);
    await shot('list');
    const id = await rows.nth(1).getAttribute('data-git-history-row');
    await rows.nth(1).click();
    const git = page.locator('[data-center-view="git"]:not([inert]) [data-git-tab]');
    await git.locator(`[data-git-row="${id}"][aria-selected="true"]`).waitFor({ timeout: 10_000 });
    await git.locator(`[data-git-details="${id}"]`).waitFor({ timeout: 10_000 });
    await pause(page, 300);
  }),
  // The folders of the header: one opens in the Files panel, open and in view.
  'file-crumbs': mock(FLAGS, async (page) => {
    await editor(page);
    await page.locator('[data-file-tab] [data-file-crumb="crates/runtime"]').click();
    const row = page.locator('[data-files-panel] [data-file-row="crates/runtime"]');
    await row.waitFor({ timeout: 10_000 });
    if ((await row.getAttribute('aria-expanded')) !== 'true') throw new Error('the folder is not open');
    await pause(page, 400);
  }),
  // No repository: Blame's strip, whose Create repository makes the project's folder one.
  'file-blame-norepo': mock(`${FLAGS},git-none`, async (page) => {
    await editor(page);
    await page.getByRole('tab', { name: 'Blame' }).click();
    await page
      .locator('[data-file-blame-strip]', { hasText: 'No repository in this folder' })
      .waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Create repository' }).click();
    // The file is looked up again: in the new repository nothing of it is committed yet.
    await page
      .locator('[data-file-blame-strip]', { hasText: 'This file is not committed yet.' })
      .waitFor({ timeout: 10_000 });
    await pause(page, 300);
  }),
  // Under 520 px of header the folder goes, under 400 the chips are one menu of them.
  'file-narrow': mock(`${FLAGS},panel:files`, async (page, { resize }) => {
    await resize(1100, 760);
    await editor(page);
    if (await page.locator('[data-file-tab] [data-measure="file-folder"]').count())
      throw new Error('the folder shows in a narrow header');
    // A wider panel leaves less.
    const edge = await page.locator('[data-measure="panel"]').boundingBox();
    if (!edge) throw new Error('no panel');
    await page.mouse.move(edge.x + 1, edge.y + 300);
    await page.mouse.down();
    await page.mouse.move(edge.x - 240, edge.y + 300, { steps: 6 });
    await page.mouse.up();
    // One chip as the others are: 22 high and round, with `down`.
    const chip = page.locator('[data-file-tab] [data-chips-one]');
    const box = await chip.boundingBox();
    if (!box || Math.round(box.height) !== 22) throw new Error(`the one chip is ${box?.height} px high`);
    await chip.click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await pause(page, 300);
  }),

  // The strips.
  'file-conflict': mock(`${FLAGS},file-changes`, async (page) => {
    await editor(page);
    await type(page, '\n// mine');
    await strip('changed')(page);
    await page.locator('[data-strip-do="compare"]').click();
    await page.locator('[data-compare-view]').waitFor();
    await pause(page, 500);
  }),
  // The edge between the two sides of Compare moves, and the window keeps where it was left.
  'file-compare-edge': mock(`${FLAGS},file-changes`, async (page) => {
    await editor(page);
    await type(page, '\n// mine');
    await strip('changed')(page);
    await page.locator('[data-strip-do="compare"]').click();
    await page.locator('[data-compare-view] .cm-mergeViewEditor').first().waitFor();
    await pause(page, 500);
    const view = await page.locator('[data-compare-view]').boundingBox();
    const edge = await page.locator('[data-compare-edge]').boundingBox();
    const [x, y] = [edge.x + edge.width / 2, edge.y + edge.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - view.width * 0.2, y, { steps: 8 });
    await page.mouse.up();
    await pause(page, 400);
    const disk = await page
      .locator('[data-compare-view] .cm-mergeViewEditor')
      .first()
      .evaluate((el, of) => Math.round((el.getBoundingClientRect().width / of) * 100), view.width);
    if (disk < 26 || disk > 30) throw new Error(`the disk's side is ${disk}% of the view`);
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('monolith.layout') ?? 'null')?.panes);
    if (Math.abs((kept?.compareSplit ?? 0) - 300) > 2) throw new Error(`kept ${JSON.stringify(kept)}`);
  }),
  'file-deleted': mock(`${FLAGS},file-deleted`, async (page) => {
    await editor(page);
    await type(page, '\n// mine');
    await strip('deleted')(page);
  }),
  'file-readonly': mock(`${FLAGS},file-readonly`, async (page) => {
    await editor(page);
    await type(page, '\n// mine');
    await page.keyboard.press('Control+KeyS');
    await strip('readOnly')(page);
  }),
  'file-not-saved': mock(`${FLAGS},write-fails`, async (page) => {
    await editor(page);
    await type(page, '\n// mine');
    await page.keyboard.press('Control+KeyS');
    await strip('notSaved')(page);
  }),
  'file-lossy': mock(`${FLAGS},file-lossy`, async (page) => {
    await editor(page);
    await strip('lossy')(page);
  }),
  'file-guarded': mock(`${at('.mcp.json')},mcp-file`, async (page) => {
    await editor(page);
    await strip('guarded')(page);
  }),
  'file-linked': mock(`${FLAGS},file-linked`, async (page) => {
    await editor(page);
    await strip('linked')(page);
  }),
  // Unsaved files, saving and drafts.
  "file-untitled": mock(UNTITLED, async (page) => {
    await editor(page);
    await type(page, "Notes for the resize work");
    await page.locator("[data-tab-dirty]").waitFor();
    if (await page.locator('[data-file-tab] [data-measure="chips"]').count())
      throw new Error("an unsaved new file has chips");
    if (await page.locator('[data-file-tab] [data-measure="file-folder"]').count())
      throw new Error("an unsaved new file has a folder");
    await page.locator("[data-file-name]").click();
    await page.locator('[data-file-popover="facts"]').waitFor();
    if (await page.locator("[data-file-path], [data-do]").count())
      throw new Error("the popover of an unsaved new file has path rows");
    await pause(page, 300);
  }),
  // Ctrl+S: the dialog's place (the mocks take the suggested name) is a file of the project now.
  "file-untitled-saved": mock(UNTITLED, async (page) => {
    await editor(page);
    await type(page, "Notes for the resize work");
    await page.keyboard.press("Control+KeyS");
    await page
      .locator('[data-file-tab] [data-measure="chips"]')
      .waitFor({ timeout: 10_000 });
    const name = (await page.locator("[data-file-name]").innerText()).trim();
    if (name !== "Untitled.txt") throw new Error(`the saved file is "${name}"`);
    await page.locator("[data-tab-dirty]").waitFor({ state: "detached" });
    await pause(page, 300);
  }),
  // The + menu's New file: what is typed goes into its text without a click, and Ctrl+S keeps the
  // file it became in Edit (a Markdown file opens in Preview) with the caret.
  "file-untitled-new": mock("ref,open:working,tabs:git=atlas,plus:file", async (page) => {
    await pause(page, 700);
    await page.keyboard.type("notes.md");
    await page.locator("[data-pick-row]", { hasText: "New file" }).click();
    await editor(page);
    await page.keyboard.type("# Plan for the resize work");
    await page.locator("[data-tab-dirty]").waitFor();
    await page.keyboard.press("Control+KeyS");
    await page
      .locator('[data-file-tab] [data-measure="chips"]')
      .waitFor({ timeout: 10_000 });
    const mode = await page.locator("[data-file-tab]").getAttribute("data-file-mode");
    if (mode !== "edit") throw new Error(`the saved file shows ${mode}`);
    await page.locator("[data-tab-dirty]").waitFor({ state: "detached" });
    await page.keyboard.type("\n\nResize first.");
    await page.locator("[data-tab-dirty]").waitFor();
    await pause(page, 300);
  }),
  "file-untitled-outside": mock(`${UNTITLED},save-as-outside`, async (page) => {
    await editor(page);
    await type(page, "Notes for the resize work");
    await page.keyboard.press("Control+KeyS");
    await page
      .locator('[data-overlay="notice"]', { hasText: "Choose a place in the project." })
      .waitFor();
    await page.locator("[data-tab-dirty]").waitFor();
    await pause(page, 300);
  }),
  // Closing a file that does not save itself asks (autosave off).
  "file-unsaved-close": mock(`${FLAGS},autosave-off`, async (page) => {
    await editor(page);
    await type(page, "\n// mine");
    await pause(page, 1500);
    // The close mark stands where the unsaved dot does, on hover.
    const tab = page.locator("[data-tab-dirty]");
    await tab.hover();
    await tab.locator("[data-tab-close]").click();
    await page.locator("[data-unsaved]").waitFor();
    await pause(page, 300);
  }),
  // Edits from last time: over the file as it is, or as a conflict when it changed meanwhile.
  "file-restored": mock(`${FLAGS},draft:atlas/${SESSION}`, async (page) => {
    await toDrawn(page);
    await strip("restored")(page);
    await page.locator("[data-tab-dirty]").waitFor();
  }),
  "file-restored-conflict": mock(
    `${FLAGS},draft:atlas/${SESSION},draft-stale`,
    async (page) => {
      await editor(page);
      await strip("changed")(page);
    },
  ),
  "file-restored-untitled": mock(
    "ref,open:working,tabs:git=atlas,draft:atlas/untitled",
    async (page) => {
      await page.locator('[data-tab-id="file:untitled:1"]').click();
      await editor(page);
      const text = await page
        .locator("[data-file-tab] .cm-content")
        .first()
        .innerText();
      if (!text.includes("Notes from last time."))
        throw new Error(`the unsaved new file reads "${text}"`);
      if (await page.locator("[data-file-strip]").count())
        throw new Error("an unsaved new file came back with a strip");
    },
  ),

  // Leaving the text saves what was typed: History shows the file as it is on disk.
  'file-leave-edit': mock(FLAGS, async (page) => {
    await editor(page);
    await type(page, '\n// mine');
    await page.locator('[data-tab-dirty]').waitFor();
    await page.getByRole('tab', { name: 'History' }).click();
    await page.locator('[data-file-tab] [data-file-history]').waitFor({ timeout: 10_000 });
    await page.locator('[data-tab-dirty]').waitFor({ state: 'detached', timeout: 5_000 });
    if (await page.locator('[data-file-strip]').count()) throw new Error('a strip over a saved file');
  }),
};
