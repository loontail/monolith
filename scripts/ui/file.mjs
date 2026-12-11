// Scenes of a file's tab: the drawn screen,
// its header and its folders, popover, status line, strips, find bar, menu, modes (Blame, History)
// and states, over the dev mocks' world `ref`.

import { checked, expectCapsAtPadding, handoverBlinks, mock, pause, ref, same, watchHandover } from './lib.mjs';

/** What the screen `file` measures (the reference's markup). */
// Its name stands 18 px in from the sheet's edge, over the editor's gutter; its chips end 16 from the
// right edge.
const HEADER = {
  'the header of a file': { at: '[data-file-tab] [data-measure="header"]', h: 44, pad: '0px 16px 0px 18px' },
};
const FILE = {
  ...HEADER,
  'the chips': { at: '[data-file-tab] [data-measure="chips"] > *', h: 22 },
  'a line of code': { at: '[data-file-tab] .cm-line', h: 21 },
  'a number': { at: '[data-file-tab] .cm-lineNumbers .cm-gutterElement:not(:first-child)', w: 24, h: 21 },
};
const SESSION = 'crates/runtime/src/session.rs';
/** Blame's column, 136 px, with the edge left of it that its band covers (editor/blame.ts). */
const BLAME_COLUMN = 18 + 136;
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
/** A Svelte file and a script with Windows line breaks, of another project of the picture. */
const SVELTE = 'ref,tabs:file=web-admin/src/lib/UsagePane.svelte';
const CRLF = 'ref,tabs:file=web-admin/scripts/deploy.ps1';
/** The items of the status line, and their words. */
const items = (page) =>
  page.locator('[data-file-status] [data-status]').evaluateAll((all) => all.map((el) => el.dataset.status));
const words = (page) =>
  page.locator('[data-file-status] [data-status]').evaluateAll((all) => all.map((el) => el.innerText.trim()));
/** What the popover of the name does. */
const doing = (page) =>
  page.locator('[data-file-popover] [data-do]').evaluateAll((all) => all.map((el) => el.dataset.do));
/** A scene in Dusk and in Fog. */
const themes = (name, { mocks, run }) => ({
  [name]: mock(mocks, run),
  [`${name}-light`]: mock(`${mocks},theme:light`, run),
});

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

  // The popover of the name: what the file is, where it lies, and what can be done with its place.
  // The facts of a text are the status line's.
  'file-popover': mock(FLAGS, async (page) => {
    await editor(page);
    await page.locator('[data-file-name]').click();
    await page.locator('[data-file-popover]').waitFor();
    if (await page.locator('[data-file-popover] [data-fact], [data-file-popover] [role="switch"]').count())
      throw new Error('the popover of a text lists its facts');
    same('its actions', await doing(page), ['path', 'relative', 'explorer', 'reload']);
    // The name's capitals 14 under its top, where its padding puts its words.
    await expectCapsAtPadding(page, '[data-file-popover]', 'its name');
    await pause(page, 300);
  }),
  'file-popover-preview': mock(at('README.md'), async (page) => {
    await page.locator('[data-file-preview="markdown"]').waitFor({ timeout: 15_000 });
    await page.locator('[data-file-name]').click();
    await page.locator('[data-file-popover]').waitFor();
    if (await page.locator('[data-file-status]').count()) throw new Error('a preview has a status line');
    await pause(page, 300);
  }),

  // The status line under a text: where the caret is, its facts, its server and two switches.
  'file-status': mock(FLAGS, async (page) => {
    await editor(page);
    same('its items', await items(page), ['position', 'indent', 'encoding', 'breaks', 'language', 'server', 'wrap', 'spaces']);
    same('its words', await words(page), ['Ln 1, Col 1', 'Spaces: 4', 'UTF-8', 'LF', 'Rust', 'rust-analyzer', '', '']);
    const box = await page.locator('[data-file-status]').boundingBox();
    if (Math.round(box?.height ?? 0) !== 35) throw new Error(`the status line is ${box?.height} px high`);
    await page.locator('[data-status="wrap"]').click();
    await page.locator('[data-file-tab] .cm-lineWrapping').waitFor();
    await page.mouse.move(700, 400);
    await pause(page, 300);
  }),
  // Position goes to a line as Ctrl+G does: the + menu at the file on screen, `:` typed.
  'file-status-position': mock(FLAGS, async (page) => {
    await editor(page);
    await page.locator('[data-status="position"]').click();
    const field = page.locator('[data-measure="plus-field"] input, input[data-measure="plus-field"]').first();
    await field.waitFor();
    same('what Go to line starts with', await field.inputValue(), ':');
    await page.keyboard.type('27');
    await pause(page, 300);
  }),
  'file-status-encoding': mock(FLAGS, async (page) => {
    await editor(page);
    await page.locator('[data-status="encoding"]').click();
    await page.getByRole('menuitem', { name: 'Save with' }).click();
    await page.locator('[data-file-status-list="saveWith"]').waitFor();
    await page.keyboard.type('cyr');
    await pause(page, 300);
  }),
  // A Svelte file is in Svelte, and HTML's grammar colours it: the language says the one, its menu the
  // other.
  ...themes('file-status-svelte', mock(SVELTE, async (page) => {
    await editor(page);
    same('its language', await page.locator('[data-status="language"]').innerText(), 'Svelte');
    same('its server', await page.locator('[data-status="server"]').innerText(), 'Svelte Language Server');
    await page.locator('[data-status="language"]').click();
    await page.locator('[data-overlay="menu"]', { hasText: 'Automatic: no Svelte grammar yet' }).waitFor();
    await pause(page, 300);
  })),
  'file-status-language': mock(SVELTE, async (page) => {
    await editor(page);
    await page.locator('[data-status="language"]').click();
    await page.getByRole('menuitem', { name: 'Other language' }).click();
    await page.locator('[data-file-status-list="language"]').waitFor();
    await page.keyboard.type('type');
    await pause(page, 300);
  }),
  // Line breaks are converted, not set: the menu says what a pick rewrites.
  ...themes('file-status-crlf', mock(CRLF, async (page) => {
    await editor(page);
    same('its line breaks', await page.locator('[data-status="breaks"]').innerText(), 'CRLF');
    await page.locator('[data-status="breaks"]').click();
    await page.getByRole('menuitem', { name: /^Convert to LF/ }).waitFor();
    if (await page.getByRole('menuitem', { name: /^Convert to CRLF/ }).count())
      throw new Error('a CRLF file is offered CRLF');
    await pause(page, 300);
  })),
  'file-status-starting': mock(`${FLAGS},lang-starting`, async (page) => {
    await editor(page);
    await page.locator('[data-status="server"][data-server="working"]').waitFor({ timeout: 10_000 });
    await page.locator('[data-status="server"]').hover();
    await pause(page, 900);
  }),
  'file-status-failed': mock(`${FLAGS},lang-crashed`, async (page) => {
    await editor(page);
    await page.locator('[data-status="server"][data-server="failed"]').waitFor({ timeout: 10_000 });
    await page.locator('[data-status="server"]').click();
    await page.locator('[data-file-status-list="server"]').waitFor();
    await pause(page, 300);
  }),
  // A narrow text leaves out the server's name (its mark stays), then the encoding and line breaks.
  'file-status-narrow': mock(`${FLAGS},panel:files`, async (page, { resize, shot }) => {
    await resize(1100, 760);
    await editor(page);
    same('the items beside the Files panel', await items(page), ['position', 'indent', 'encoding', 'breaks', 'language', 'server', 'wrap', 'spaces']);
    same('the server, by its mark', (await page.locator('[data-status="server"]').innerText()).trim(), '');
    await shot('file-status-narrow-panel');
    const edge = await page.locator('[data-measure="panel"]').boundingBox();
    if (!edge) throw new Error('no panel');
    // The panel's edge: the frame before its island.
    await page.mouse.move(edge.x - 4, edge.y + 300);
    await page.mouse.down();
    await page.mouse.move(edge.x - 4 - 100, edge.y + 300, { steps: 6 });
    await page.mouse.up();
    await pause(page, 300);
    same('the items of a narrow text', await items(page), ['position', 'indent', 'language', 'server', 'wrap', 'spaces']);
    const line = page.locator('[data-file-status]');
    const [scroll, client] = await line.evaluate((el) => [el.scrollWidth, el.clientWidth]);
    if (scroll > client) throw new Error(`the status line overflows: ${scroll} of ${client} px`);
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
    // Its title's capitals as far under its top as its words stand from its side.
    await expectCapsAtPadding(page, '[data-git-blame-card]', 'its title');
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
  // Blame while git tells it (git-blame-slow: a commit's lines at a time over 3 s): the text and the
  // column are there at once, nothing stands in for the lines to come, the newest commit's lines
  // come first, and the code stands where it stands with the whole answer.
  'file-blame-wait': mock(`${FLAGS},git-blame-slow`, async (page, { shot }) => {
    await editor(page);
    const box = (selector) => page.locator(`[data-file-tab] ${selector}`).first().boundingBox();
    const marks = page.locator('[data-file-tab] [data-git-blame-who]');
    // Nothing but the lines git told, from the click to the whole answer.
    const told = () =>
      page.evaluate(() => {
        const all = [...document.querySelectorAll('[data-file-tab] .cm-blameMark')];
        if (all.some((m) => !(m instanceof HTMLElement) || m.dataset.gitBlameWho === undefined))
          throw new Error('something stands in for a line git did not tell');
        return new Set(all.map((m) => (m instanceof HTMLElement ? m.dataset.gitBlameWho : ''))).size;
      });
    await page.getByRole('tab', { name: 'Blame' }).click();
    await page.locator('[data-file-tab] .cm-blameGutter').waitFor({ timeout: 2_000 });
    const [code, column] = [await box('.cm-content'), await box('.cm-blameGutter')];
    same('the column before git tells every line', column?.width, BLAME_COLUMN);
    // The newest commits' lines, the rest still empty.
    await marks.first().waitFor({ timeout: 5_000 });
    const first = await told();
    await pause(page, 150);
    await shot('wait');
    for (let n = first; n < 3; n = await told()) await pause(page, 100);
    same('where the code starts once git answers', (await box('.cm-content'))?.x, code?.x);
    same('the column once git answers', (await box('.cm-blameGutter'))?.width, BLAME_COLUMN);
    await pause(page, 300);
  }),
  // Each run of one commit: its first line has the author's ring (16 px), first word and age; every
  // other run lies on a band from the text area's edge to the bar; a 4 px bar on every line, by the
  // commit's place among the file's. In both themes.
  ...Object.fromEntries(
    [
      ['file-blame-runs', FLAGS],
      ['file-blame-runs-fog', `${FLAGS},theme:light`],
    ].map(([name, flags]) => [
      name,
      mock(flags, async (page) => {
        await editor(page);
        await page.getByRole('tab', { name: 'Blame' }).click();
        await page.locator('[data-file-tab] [data-git-blame-who]').first().waitFor({ timeout: 10_000 });
        await pause(page, 600);
        const runs = await page.evaluate(() => {
          const area = document.querySelector('[data-file-tab] .cm-scroller')?.getBoundingClientRect();
          return [...document.querySelectorAll('[data-file-tab] .cm-blameGutter .cm-gutterElement')]
            .map((el) => [el, el.querySelector('.cm-blameMark')])
            .filter(([, mark]) => mark?.querySelector('.cm-blameName'))
            .map(([el, mark]) => {
              const ring = mark.querySelector('.cm-blameFace [data-identity]')?.getBoundingClientRect();
              const bar = mark.querySelector('.cm-blameBar')?.getBoundingClientRect();
              return {
                band: el.classList.contains('cm-blameBand'),
                ring: ring ? [Math.round(ring.width), Math.round(ring.height)] : null,
                bar: bar ? Math.round(bar.width) : null,
                edge: Math.round(el.getBoundingClientRect().left - (area?.left ?? 0)),
              };
            });
        });
        same('runs in view', runs.length >= 3, true);
        same(
          'every other run on the band',
          runs.every((r, i) => r.band === (i % 2 === 1)),
          true,
        );
        same('a 16 px ring at each run', runs.every((r) => r.ring?.join() === '16,16'), true);
        same('a 4 px bar', runs.every((r) => r.bar === 4), true);
        same('the band from the text area’s edge', runs.every((r) => r.edge === 0), true);
      }),
    ]),
  ),
  // Blame read ahead (git-blame-slow: 3 s): the file shows in Edit for a while; Blame then has its
  // lines as it opens, with no wait for git.
  'file-blame-ahead': mock(`${FLAGS},git-blame-slow`, async (page) => {
    await editor(page);
    // The read waits for the page to be idle and takes git's 3 s.
    await pause(page, 4_500);
    await page.getByRole('tab', { name: 'Blame' }).click();
    const marks = page.locator('[data-file-tab] [data-git-blame-who]');
    await marks.first().waitFor({ timeout: 300 });
    await pause(page, 300);
  }),
  // The rings, the bands and the bars in Fog.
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
    // Its details in Commit details, the right column beside the tab.
    await page.locator(`aside[data-panel="commit"] [data-git-details="${id}"]`).waitFor({ timeout: 10_000 });
    await pause(page, 300);
  }),
  // Edit to History, the history answering at once, while the spinner fades in, and right after it
  // did: no frame shows neither the file nor a spinner, and a spinner left alone stays its time.
  'file-history-steady': checked('file-history-steady', FLAGS, async (page) => {
    for (const ms of [60, 180, 280, 600]) {
      const url = new URL(page.url());
      const flags = (url.searchParams.get('devMocks') ?? '').split(',').filter((f) => !f.startsWith('git-history-ms'));
      url.searchParams.set('devMocks', [...flags, `git-history-ms:${ms}`].join(','));
      await page.goto(url.href);
      await editor(page);
      await watchHandover(page, '[data-file-tab] [data-file-bodies]');
      await page.getByRole('tab', { name: 'History' }).click();
      await page.locator('[data-file-history] [data-git-history-row]').first().waitFor({ timeout: 10_000 });
      await pause(page, 700);
      const { frames, out } = await handoverBlinks(page, 240);
      if (frames < 20) throw new Error(`answered in ${ms} ms: only ${frames} frames were drawn`);
      if (out.length > 0) throw new Error(`answered in ${ms} ms: ${out.slice(0, 4).join('; ')}`);
    }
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
  // No repository: git tracks nothing, so the file has neither Blame nor History.
  'file-blame-norepo': mock(`${FLAGS},git-none`, async (page) => {
    await editor(page);
    await pause(page, 600);
    for (const name of ['Blame', 'History'])
      if (await page.locator('[data-file-tab]').getByRole('tab', { name }).count())
        throw new Error(`${name} shows for a file outside a repository`);
  }),
  // A narrow header keeps the folders as far as they fit, the first ones giving way first; under
  // 400 px the chips are one menu of them.
  'file-narrow': mock(`${FLAGS},panel:files`, async (page, { resize, shot }) => {
    await resize(1100, 760);
    await editor(page);
    const folders = () =>
      page
        .locator('[data-file-tab] [data-measure="file-folder"] > *')
        .evaluateAll((all) => all.map((el) => el.textContent.trim()).filter(Boolean));
    same('the folders of a narrow header', await folders(), ['crates', 'runtime', 'src']);
    await shot('file-narrow-folders');
    // A wider panel leaves less.
    const edge = await page.locator('[data-measure="panel"]').boundingBox();
    if (!edge) throw new Error('no panel');
    // The panel's edge: the frame before its island.
    await page.mouse.move(edge.x - 4, edge.y + 300);
    await page.mouse.down();
    await page.mouse.move(edge.x - 4 - 240, edge.y + 300, { steps: 6 });
    await page.mouse.up();
    await pause(page, 300);
    same('the folders beside one chip', await folders(), ['crates', 'runtime', 'src']);
    // One chip as the others are: 22 high and round, with `down`.
    const chip = page.locator('[data-file-tab] [data-chips-one]');
    const box = await chip.boundingBox();
    if (!box || Math.round(box.height) !== 22) throw new Error(`the one chip is ${box?.height} px high`);
    await chip.click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await pause(page, 300);
  }),
  // A long name four folders down in ever narrower windows: the folders give way from the first,
  // each whole, then "…" too; the name is cut only with nothing of them left, never beside "…".
  'file-deep': mock(
    'ref,open:working,file-deep,panel:files,tabs:git=atlas+file=atlas/docs/ai/modules/packages/hermes-booking-calendar-integration.md',
    async (page, { resize, shot }) => {
      await page.locator('[data-file-tab] [data-file-name]').waitFor({ timeout: 15_000 });
      const seen = [];
      // Under about 1100 px the panel stands over the tab, which keeps its width.
      for (const width of [1440, 1380, 1320, 1250, 1180]) {
        await resize(width, 800);
        await pause(page, 300);
        const { words, cut } = await page.evaluate(() => ({
          words: [...document.querySelectorAll('[data-file-tab] [data-measure="file-folder"] > *')]
            .map((el) => el.textContent.trim())
            .filter(Boolean),
          cut: document.querySelector('[data-file-tab] [data-file-name] [data-cut]') !== null,
        }));
        if (cut && words.length > 0) throw new Error(`at ${width} px the name is cut beside ${words.join(' › ')}`);
        if (seen.length > 0 && words.length > seen.at(-1).words.length)
          throw new Error(`at ${width} px more shows than wider: ${words.join(' › ')}`);
        seen.push({ width, words });
        await shot(`file-deep-${width}`);
      }
      if (!seen.some(({ words }) => words[0] === '…' && words.length > 1))
        throw new Error('the first folders never gave way to "…" alone');
      same('the folders of the narrowest', seen.at(-1).words, []);
    },
  ),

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
  // Over the editor's 20 MB: read line by line, and the strip's one action is Show in Explorer.
  'file-large': mock(`${FLAGS},file-large`, async (page) => {
    await page.locator('[data-file-tab] [data-lines-viewer] [data-line]').first().waitFor({ timeout: 15_000 });
    await strip('large')(page);
    const actions = await page
      .locator('[data-file-strip="large"] [data-strip-do]')
      .evaluateAll((all) => all.map((el) => `${el.dataset.stripDo}:${el.innerText.trim()}`));
    if (actions.join() !== 'reveal:Show in Explorer') throw new Error(`the strip offers ${actions.join()}`);
    // Read-only, line by line: no lone Edit pill says otherwise.
    const pills = await page.locator('[data-file-tab] [data-measure="chips"]').count();
    if (pills !== 0) throw new Error('a text too large to edit has a pill');
    await pause(page, 300);
  }),
  // A text that cannot be read: why, then Try again, then Show in Explorer.
  'file-unreadable': mock(`${FLAGS},file-unreadable`, async (page) => {
    const block = page.locator('[data-file-edit="failed"] [data-cannot-show]');
    await block.waitFor({ timeout: 15_000 });
    const labels = await block.locator('button').evaluateAll((all) => all.map((el) => el.innerText.trim()));
    if (labels.join() !== 'Try again,Show in Explorer') throw new Error(`it offers ${labels.join()}`);
    await pause(page, 300);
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
    // Nothing goes to a line by Ctrl+G in a file without a place: its position is no button.
    if (await page.locator('[data-file-status] button[data-status="position"]').count())
      throw new Error("the position of an unsaved new file is a button");
    if (await page.locator('[data-file-status] [data-status="server"]').count())
      throw new Error("an unsaved new file has a language server");
    await page.locator("[data-file-name]").click();
    await page.locator("[data-file-popover]").waitFor();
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
