// Scenes of a file's Preview: one per row of the
// viewers' table, in Dusk and in Fog (`-light`), over the dev mocks' `previews` world. Each opens its
// file from a code span of the chat's answer, waits for its viewer, and measures the floating bar where
// the viewer has one: the floating plate of tools, 34 high, radius 10, 8 px over the bottom of the
// viewer. The viewer frames (PDF, EPUB chapters, static HTML, 3D) need the core's viewer origin, so
// here they show their states. The player plays the mocks' own video and tune from blob addresses.
// An HTML file previews without the browser only where the engine shows no pages (`browser-off`). A
// file no viewer reads (CAD, bytes of no known kind, a document that needs a password) says so on the
// one page of a file that cannot be shown, and its last action is Show in Explorer (Show in Finder
// where the core was built for macOS).

import { checked, expectCapsAtPadding, findInChat, mock, pause, same } from './lib.mjs';

/** The floating bar of a viewer: the floating plate of tools (34 high, radius 10, its controls 2 px in). */
/** A viewer's note line, as high as a text's status line, so Preview and Edit end on one line. */
const NOTE = {
  'the note line': { at: '[data-file-preview] [data-viewer-note]', h: 35 },
};
const BAR = {
  'the viewer bar': {
    at: '[data-file-preview] [data-viewer-bar]',
    h: 34,
    radius: 10,
    pad: '0px 2px',
  },
};

/** Opens `file` of docs/previews from the chat, takes its Preview where it opens in Edit, waits for `wait`. */
const open =
  (file, wait, more = async () => {}) =>
  async (page) => {
    await pause(page, 900);
    const span = await findInChat(
      page,
      page.locator('[data-path-link]').filter({ hasText: `docs/previews/${file}` }),
    );
    await span.click();
    await page.locator('[data-file-preview], [data-file-edit]').first().waitFor({ timeout: 15_000 });
    await preview(page);
    await page.locator(wait).first().waitFor({ timeout: 15_000 });
    await pause(page, 700);
    await more(page);
    await pause(page, 400);
  };

/** Opens the folders of an entry in the archive's tree, picks it and waits for `wait`. */
const pickEntry = async (page, path, wait) => {
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) {
    const folder = page.locator(`[data-archive-entry="${parts.slice(0, i).join('/')}"]`);
    if ((await folder.getAttribute('aria-expanded')) !== 'true') await folder.click();
    await pause(page, 150);
  }
  await page.locator(`[data-archive-entry="${path}"]`).click();
  await page.locator(wait).first().waitFor({ timeout: 10_000 });
  await pause(page, 500);
};

/** Presses an entry of the archive's tree and moves it over a row of the Files panel (not dropped). */
const dragEntry = async (page, entry, row) => {
  const files = page.locator(`[data-files-panel] [data-file-row="${row}"]`);
  await files.waitFor({ timeout: 10_000 });
  await files.scrollIntoViewIfNeeded();
  const from = await page.locator(`[data-archive-entry="${entry}"]`).boundingBox();
  const to = await files.boundingBox();
  await page.mouse.move(from.x + 40, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 30, { steps: 4 });
  await page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 12 });
  await pause(page, 200);
};

/** Presses an entry of the archive's tree and moves it over another row of the same tree (not dropped). */
const dragWithin = async (page, entry, over) => {
  const from = await page.locator(`[data-archive-entry="${entry}"]`).boundingBox();
  const to = await page.locator(`[data-archive-entry="${over}"]`).boundingBox();
  await page.mouse.move(from.x + 40, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 50, from.y + from.height / 2 + 12, { steps: 4 });
  await page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 10 });
  await pause(page, 250);
};

/** The menu beside Extract all in the archive's header. */
const headMenu = async (page) => {
  await page.locator('[data-file-head-action] button').nth(1).click();
  await pause(page, 300);
};

/** A new password typed twice in its dialog, and submitted where `submit`. */
const newPassword = async (page, first, second = first, submit = true) => {
  await page.locator('[data-new-password-field]').waitFor({ timeout: 5000 });
  await page.locator('[data-new-password-field]').fill(first);
  await page.locator('[data-new-password-again]').fill(second);
  if (submit) await page.locator('[data-new-password] button[type="submit"]').click();
  await pause(page, 300);
};

/** Extract all, from the archive's header. */
const extractAll = async (page) => {
  await page.locator('[data-file-head-action] button').first().click();
  await pause(page, 500);
};

/**
 * The page of a file that cannot be shown: "Can't open <name>", and its last action shows the file in
 * the file manager, after what Monolith can do with it here.
 */
const fallsBack =
  (label = 'Show in Explorer') =>
  async (page) => {
    const block = page.locator('[data-file-preview] [data-cannot-show]');
    const last = block.locator('button').last();
    await last.waitFor({ timeout: 10_000 });
    const text = (await last.innerText()).trim();
    if (text !== label) throw new Error(`the last action is "${text}", not "${label}"`);
    const title = (await block.locator('[data-cannot-show-title]').innerText()).trim();
    if (!title.startsWith('Can’t open ')) throw new Error(`the title is "${title}"`);
  };

/** The file's name and the preview's own control in the file's head: 12 px of space, no line. */
const headGap = async (page) => {
  const gap = await page.evaluate(() => {
    const at = document.querySelector('[data-file-head-gap]');
    const before = at?.previousElementSibling?.getBoundingClientRect();
    const after = at?.nextElementSibling?.getBoundingClientRect();
    return before && after ? Math.round(after.left - before.right) : null;
  });
  if (gap !== 12) throw new Error(`the file's name and the preview's control are ${gap} px apart, not 12`);
};

/**
 * A text file shows its tree, rendering or grid behind the Preview chip. Until its kind is read a
 * file's head has the chips for a moment: once they are gone when asked (an archive's head has
 * none), there is nothing to take.
 */
const preview = async (page) => {
  const chip = page.getByRole('tab', { name: 'Preview' });
  if ((await chip.count()) === 0) return;
  const selected = await chip.getAttribute('aria-selected', { timeout: 1000 }).catch(() => 'gone');
  if (selected !== 'true' && selected !== 'gone') await chip.click();
};

/** The scene in Dusk and in Fog; `more` adds flags of the mocks. */
const both = (name, run, sizes, more = '') => {
  const at = ['demo,previews,open:m1', more].filter(Boolean).join(',');
  return {
    [name]: {
      ...mock(at, run),
      ...(sizes ? { sizes } : {}),
    },
    [`${name}-light`]: {
      ...mock(`${at},theme:light`, run),
      ...(sizes ? { sizes } : {}),
    },
  };
};

const VIEWERS = [
  ['image', 'chart.png', '[data-image-viewer="image"] img', BAR],
  ['svg', 'logo.svg', '[data-image-viewer="svg"] img', BAR],
  ['picture', 'scan.tiff', '[data-image-viewer="picture"] img', BAR],
  ['media', 'intro.mp4', '[data-media-viewer] [data-preview-video]:not(.invisible)', BAR],
  ['audio', 'theme.wav', '[data-media-viewer] [data-media-duration]', BAR],
  ['unplayable', 'clip.mkv', '[data-media-viewer] [data-cannot-show]', undefined, fallsBack()],
  ['markdown', 'guide.md', '[data-markdown-viewer] article'],
  ['tree', 'package.json', '[data-json-viewer="ok"] [role="treeitem"]', BAR],
  ['yaml', 'ci.yaml', '[data-json-viewer="ok"]', BAR],
  ['csv', 'files.csv', '[data-table-viewer] [role="gridcell"]'],
  ['log', 'server.log', '[data-lines-viewer] [data-line]', BAR],
  ['bytes', 'tool.bin', '[data-hex-viewer] [data-byte]', BAR],
  ['pdf', 'spec.pdf', '[data-pdf-viewer] [data-viewer-unavailable]'],
  ['sheet', 'budget.xlsx', '[data-data-viewer="ok"] [role="gridcell"]', NOTE, headGap],
  ['sqlite', 'people.sqlite', '[data-data-viewer="ok"] [role="gridcell"]'],
  ['billing', 'billing.sqlite', '[data-data-viewer="ok"] [role="gridcell"]'],
  ['parquet', 'events.parquet', '[data-data-viewer="ok"] [role="gridcell"]'],
  ['archive', 'source.zip', '[data-archive-overview]', undefined, headGap],
  ['document', 'plan.docx', '[data-document-viewer="ok"]', BAR],
  ['slides', 'review.pptx', '[data-slide]', BAR],
  ['old-office', 'old.doc', '[data-office-viewer] [data-state-view]'],
  ['locked', 'locked.docx', '[data-preview-problem="encrypted"]', undefined, fallsBack()],
  ['epub', 'book.epub', '[data-epub-viewer] [data-viewer-unavailable]'],
  ['notebook', 'weekly.ipynb', '[data-notebook-viewer="ok"]'],
  ['font', 'sans.ttf', '[data-font-viewer]:not([data-font-viewer="loading"])'],
  ['model', 'bracket.stl', '[data-model-viewer] [data-viewer-unavailable]'],
  ['cad', 'part.step', '[data-cad-viewer]', undefined, fallsBack()],
  // A FreeCAD file is a ZIP inside: a CAD model all the same, not an archive to list.
  ['freecad', 'bracket.FCStd', '[data-cad-viewer]', undefined, fallsBack()],
  ['unknown', 'capture.dat', '[data-external-viewer="binary"]', undefined, fallsBack()],
];

export const scenes = {
  ...Object.fromEntries(
    VIEWERS.flatMap(([name, file, wait, sizes, more]) =>
      Object.entries(both(`viewer-${name}`, open(file, wait, more ?? (async () => {})), sizes)),
    ),
  ),

  // HTML where the browser shows no pages (2.12): its Preview is the static viewer, which here, as
  // the other frames, shows its state.
  ...both(
    'viewer-html',
    open('page.html', '[data-html-viewer] [data-viewer-unavailable]'),
    undefined,
    'browser-off',
  ),

  // The file manager is named for the system the core was built for.
  ...both(
    'viewer-cad-mac',
    open('part.step', '[data-cad-viewer]', fallsBack('Show in Finder')),
    undefined,
    'os-mac',
  ),
  // Show bytes, the second action, shows the file's bytes in place.
  ...both(
    'viewer-unknown-bytes',
    open('capture.dat', '[data-external-viewer="binary"]', async (page) => {
      await page.locator('[data-cannot-show] button', { hasText: 'Show bytes' }).click();
      await page.locator('[data-hex-viewer] [data-byte]').first().waitFor({ timeout: 10_000 });
    }),
  ),

  // What a viewer's bar does and shows, a step further than opening.
  ...both(
    'viewer-tree-filter',
    open('package.json', '[data-json-viewer="ok"] [role="treeitem"]', async (page) => {
      await page.locator('[data-json-filter] input, input[data-json-filter]').first().fill('deep');
      await pause(page, 700);
    }),
    BAR,
  ),
  // A filter that matches nothing: what says so stands beside the tree, not in it.
  ...both(
    'viewer-tree-nothing',
    open('package.json', '[data-json-viewer="ok"] [role="treeitem"]', async (page) => {
      await page.locator('[data-json-filter] input, input[data-json-filter]').first().fill('no such key');
      await pause(page, 700);
    }),
  ),
  ...both(
    'viewer-archive-nothing',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await page
        .locator('[data-archive-filter] input, input[data-archive-filter]')
        .first()
        .fill('no such file');
      await pause(page, 700);
    }),
  ),
  ...both(
    'viewer-bytes-inspector',
    open('tool.bin', '[data-hex-viewer] [data-byte]', async (page) => {
      await page.locator('[data-hex-viewer] [data-byte="20"]').first().click();
      await pause(page, 300);
    }),
    BAR,
  ),
  ...both(
    'viewer-archive-entry',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await pickEntry(
        page,
        'src/main.rs',
        '[data-archive-entry-view="text"] [data-read-only-code] .cm-content',
      );
    }),
  ),
  // An entry in its own viewer: Markdown rendered, a picture, a workbook read through the entry's
  // address.
  ...both(
    'viewer-archive-readme',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await pickEntry(page, 'README.md', '[data-archive-entry-view="markdown"] article h1');
    }),
  ),
  ...both(
    'viewer-archive-image',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await pickEntry(page, 'assets/logo.svg', '[data-archive-entry-view="svg"] img');
    }),
  ),
  ...both(
    'viewer-archive-sheet',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await pickEntry(page, 'docs/report.xlsx', '[data-archive-entry-view="data"] [role="gridcell"]');
    }),
  ),
  // A 7z lists as the others do, 7Z in the header, and takes files; an entry of its solid block in
  // its viewer.
  ...both(
    'viewer-archive-7z',
    open('backup.7z', '[data-archive-entry]', async (page) => {
      await pickEntry(
        page,
        'backup/src/main.rs',
        '[data-archive-entry-view="text"] [data-read-only-code] .cm-content',
      );
      const writable = await page.locator('[data-archive-tree]').getAttribute('data-archive-writable');
      if (writable === 'no') throw new Error('a 7z takes no files');
    }),
  ),
  // A signed package: Read-only in the header, a note at the bottom, no drop place.
  ...both(
    'viewer-archive-signed',
    open('tool.jar', '[data-archive-entry]', async (page) => {
      await page.locator('[data-file-head-badge]').waitFor({ timeout: 5000 });
      const writable = await page.locator('[data-archive-tree]').getAttribute('data-archive-writable');
      if (writable !== 'no') throw new Error(`a signed package takes files (${writable})`);
    }),
  ),
  // Extract all: an entry that unpacks to far more than it takes up is asked about first; then the
  // card tells how it went (with Undo), or how far it is.
  ...both(
    'viewer-archive-ask',
    open('source.zip', '[data-archive-overview]', async (page) => {
      await extractAll(page);
      await page.locator('[data-clash-dialog]').waitFor({ timeout: 5000 });
    }),
  ),
  ...both(
    'viewer-archive-done',
    open('source.zip', '[data-archive-overview]', async (page) => {
      await extractAll(page);
      await page.locator('[data-clash-dialog]').getByRole('button', { name: 'Extract' }).click();
      await page.locator('[data-archive-card="done"]').waitFor({ timeout: 10_000 });
    }),
  ),
  ...both(
    'viewer-archive-running',
    open('source.zip', '[data-archive-overview]', async (page) => {
      await extractAll(page);
      await page.locator('[data-clash-dialog]').getByRole('button', { name: 'Extract' }).click();
      await page.locator('[data-archive-card="running"]').waitFor({ timeout: 10_000 });
      await pause(page, 2500);
    }),
    undefined,
    'archive-slow',
  ),
  // Entries dragged onto a folder of the Files panel are extracted there; files of the same name
  // there are asked about: Replace N files?
  ...both(
    'viewer-archive-drag',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await dragEntry(page, 'src', 'docs/previews/guide.md');
      await page.locator('[data-archive-drag]').waitFor({ timeout: 5000 });
      await pause(page, 300);
    }),
    undefined,
    'panel:files',
  ),
  ...both(
    'viewer-archive-dropped',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await dragEntry(page, 'README.md', 'docs/previews/guide.md');
      await page.mouse.up();
      await page.locator('[data-files-panel] [data-archive-card="done"]').waitFor({ timeout: 10_000 });
      await pause(page, 400);
    }),
    undefined,
    'panel:files',
  ),
  ...both(
    'viewer-archive-add',
    open('source.zip', '[data-archive-entry]', async (page) => {
      const file = page.locator('[data-files-panel] [data-file-row="docs/previews/guide.md"]');
      await file.waitFor({ timeout: 10_000 });
      await file.scrollIntoViewIfNeeded();
      const from = await file.boundingBox();
      const to = await page.locator('[data-archive-entry="src"]').boundingBox();
      await page.mouse.move(from.x + 40, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + 20, from.y + 30, { steps: 4 });
      await page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 14 });
      await page.locator('[data-archive-drag]').waitFor({ timeout: 5000 });
      await pause(page, 300);
    }),
    undefined,
    'panel:files',
  ),
  ...both(
    'viewer-archive-clash',
    open('source.zip', '[data-archive-entry]', async (page) => {
      for (let i = 0; i < 2; i++) {
        await dragEntry(page, 'README.md', 'docs/previews/guide.md');
        await page.mouse.up();
        await pause(page, 1200);
      }
      await page.locator('[data-clash-dialog] [data-clash-names]').waitFor({ timeout: 10_000 });
      await pause(page, 300);
    }),
    undefined,
    'panel:files',
  ),
  // Enter answers Replace: the old file goes to the Recycle Bin, the card says so.
  ...both(
    'viewer-archive-replaced',
    open('source.zip', '[data-archive-entry]', async (page) => {
      for (let i = 0; i < 2; i++) {
        await dragEntry(page, 'README.md', 'docs/previews/guide.md');
        await page.mouse.up();
        await pause(page, 1200);
      }
      await page.locator('[data-clash-dialog]').waitFor({ timeout: 10_000 });
      await pause(page, 300);
      await page.keyboard.press('Enter');
      await page.locator('[data-clash-dialog]').waitFor({ state: 'detached', timeout: 5000 });
      await page.locator('[data-files-panel] [data-archive-card="done"]').waitFor({ timeout: 10_000 });
      await pause(page, 400);
    }),
    undefined,
    'panel:files',
  ),
  // A 7z with an encrypted header asks for its password as it opens; a wrong one says so, the right
  // one lists it.
  ...both(
    'viewer-archive-password',
    open('vault.7z', '[data-archive-password-field]', async (page) => {
      await page.locator('[data-archive-password-field]').fill('wrong');
      await page.keyboard.press('Enter');
      await page.locator('[data-archive-password]').getByText('Wrong password').waitFor({ timeout: 5000 });
    }),
  ),
  ...both(
    'viewer-archive-unlocked',
    open('vault.7z', '[data-archive-password-field]', async (page) => {
      await page.locator('[data-archive-password-field]').fill('secret');
      await page.keyboard.press('Enter');
      await page.locator('[data-archive-password]').waitFor({ state: 'detached', timeout: 5000 });
      await pickEntry(
        page,
        'backup/src/main.rs',
        '[data-archive-entry-view="text"] [data-read-only-code] .cm-content',
      );
    }),
  ),
  // A zip of encrypted entries asks for its password as one is opened; a wrong one says so.
  ...both(
    'viewer-archive-zip-password',
    open('secret.zip', '[data-archive-entry]', async (page) => {
      await page.locator('[data-archive-entry="README.md"]').click();
      await page.locator('[data-archive-password-field]').waitFor({ timeout: 5000 });
      await page.locator('[data-archive-password-field]').fill('wrong');
      await page.keyboard.press('Enter');
      await page.locator('[data-archive-password]').getByText('Wrong password').waitFor({ timeout: 5000 });
    }),
  ),
  // Set password, from the header's menu: typed twice (two that differ say so); a 7z can hide its
  // names too. Then the card, and the menu offers Change and Remove.
  ...both(
    'viewer-archive-lock',
    open('backup.7z', '[data-archive-entry]', async (page) => {
      await headMenu(page);
      await page.locator('[data-archive-lock="set"]').click();
      await newPassword(page, 'correct horse', 'correct hors');
      await page
        .locator('[data-new-password]')
        .getByText('The two passwords differ.')
        .waitFor({ timeout: 5000 });
      await page.locator('[data-new-password-names]').waitFor({ timeout: 5000 });
    }),
  ),
  ...both(
    'viewer-archive-locked',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await headMenu(page);
      await page.locator('[data-archive-lock="set"]').click();
      await newPassword(page, 'correct horse');
      await page.locator('[data-archive-card="done"]').waitFor({ timeout: 10_000 });
      await pause(page, 400);
      await headMenu(page);
      await page.locator('[data-archive-lock="remove"]').waitFor({ timeout: 5000 });
    }),
  ),
  // Inside an archive that takes files: the rows' menu, Rename in place (F2), a new folder, a drag
  // that moves (the folder ringed, "Move into …"), Replace N files? where names are taken, and
  // Delete asks first.
  ...both(
    'viewer-archive-menu',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await page.locator('[data-archive-entry="src"]').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Rename' }).waitFor({ timeout: 5000 });
      await pause(page, 300);
    }),
  ),
  ...both(
    'viewer-archive-rename',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await page.locator('[data-archive-entry="Cargo.toml"]').click();
      await page.keyboard.press('F2');
      await page.locator('[data-archive-edit] input').waitFor({ timeout: 5000 });
      await page.keyboard.press('End');
      await page.keyboard.type('.bak');
      await pause(page, 300);
    }),
  ),
  ...both(
    'viewer-archive-new-folder',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await page.locator('[data-archive-entry="src"]').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'New folder' }).click();
      await page.locator('[data-archive-edit] input').waitFor({ timeout: 5000 });
      await page.keyboard.type('notes');
      await pause(page, 300);
    }),
  ),
  ...both(
    'viewer-archive-move',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await dragWithin(page, 'Cargo.toml', 'src');
      await page.locator('[data-archive-drag]').getByText('Move into src').waitFor({ timeout: 5000 });
      await page.locator('[data-archive-entry="src"][data-drop="target"]').waitFor({ timeout: 5000 });
    }),
  ),
  ...both(
    'viewer-archive-moved',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await dragWithin(page, 'Cargo.toml', 'src');
      await page.mouse.up();
      await page.locator('[data-archive-card="done"]').waitFor({ timeout: 10_000 });
      await page.locator('[data-archive-entry="src/Cargo.toml"]').waitFor({ timeout: 5000 });
      await pause(page, 300);
    }),
  ),
  ...both(
    'viewer-archive-move-clash',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await dragWithin(page, 'README.md', 'docs');
      await page.mouse.up();
      await page.locator('[data-clash-dialog] [data-clash-names]').waitFor({ timeout: 10_000 });
      await pause(page, 300);
    }),
  ),
  // A folder dropped where a file of its name is stays where it is, and the question says why.
  ...both(
    'viewer-archive-move-kept',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await page.locator('[data-archive-entry="assets"]').click();
      await dragWithin(page, 'data', 'assets');
      await page.mouse.up();
      await page.locator('[data-clash-dialog] [data-clash-kept]').waitFor({ timeout: 10_000 });
      const move = page.locator('[data-clash-dialog] [data-clash-confirm]');
      if (!(await move.isDisabled())) throw new Error('Move is on with nothing to move');
      await pause(page, 300);
    }),
  ),
  ...both(
    'viewer-archive-delete',
    open('source.zip', '[data-archive-entry]', async (page) => {
      await page.locator('[data-archive-entry="Cargo.toml"]').click();
      await page.keyboard.press('Delete');
      await page.getByText('Delete from the archive?').waitFor({ timeout: 5000 });
      await pause(page, 300);
    }),
  ),
  // The edge of the Hex viewer's facts, and of an archive's tree, move.
  ...Object.fromEntries(
    [
      ['hex', 'tool.bin', '[data-hex-viewer] [data-byte]', 'hexSide', -60, '[data-hex-inspector]', 316],
      ['tree', 'source.zip', '[data-archive-entry]', 'previewSide', 80, '[data-archive-side]', 300],
    ].map(([name, file, wait, edge, dx, part, wide]) => [
      `viewer-edge-${name}`,
      mock(
        'demo,previews,open:m1',
        open(file, wait, async (page) => {
          const box = await page.locator(`[data-pane-edge="${edge}"]`).boundingBox();
          const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + dx, y, { steps: 8 });
          await page.mouse.up();
          await pause(page, 400);
          const width = await page
            .locator(part)
            .first()
            .evaluate((el) => Math.round(el.getBoundingClientRect().width));
          if (width !== wide) throw new Error(`${part} is ${width} wide, not ${wide}`);
        }),
      ),
    ]),
  ),
  ...both(
    'viewer-document-contents',
    open('plan.docx', '[data-document-viewer="ok"]', async (page) => {
      await page.locator('[data-document-contents-switch]').click();
      await page.locator('[data-document-contents]').waitFor({ timeout: 5000 });
    }),
    BAR,
  ),
  // The contents stand as an island of their own beside the file's, its head of 44 its own, 8 px of
  // the frame between with no line, both as high: the file's head over the file's island alone, each
  // head on its line. Dragging the frame between sets the contents' width. The terminal
  // stands in the foot of the file's island alone, the contents' island as high as the row.
  'viewer-document-islands': checked(
    'viewer-document-islands',
    'demo,previews,open:m1',
    open('plan.docx', '[data-document-viewer="ok"]', async (page) => {
      await page.locator('[data-document-contents-switch]').click();
      await page.locator('[data-document-contents]').waitFor({ timeout: 5000 });
      await pause(page, 300);
      const rect = (css) =>
        page
          .locator(css)
          .first()
          .evaluate((el) => {
            const r = el.getBoundingClientRect();
            return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom };
          });
      const side = '[data-island-side]';
      const main = '[data-center-view="file"]:visible [data-island-main]';
      const [s1, m1] = [await rect(side), await rect(main)];
      same(
        'two islands, 8 px apart, as high',
        { gap: Math.round(m1.x - s1.r), top: Math.round(m1.y - s1.y), foot: Math.round(m1.b - s1.b) },
        { gap: 8, top: 0, foot: 0 },
      );
      same('the contents’ own head', Math.round((await rect(`${side} [data-pane-head]`)).h), 44);
      const head = await rect('[data-file-tab] [data-pane-head]');
      same('the file’s head over its island alone', Math.round(head.x - m1.x), 0);
      same(
        'the file’s head and the contents’ on their lines',
        await page
          .locator(`[data-file-tab] [data-pane-head], ${side} [data-pane-head]`)
          .evaluateAll((all) => all.map((el) => /0px 1px 0px/.test(getComputedStyle(el).boxShadow))),
        [true, true],
      );
      // The frame between them sizes the contents.
      const edge = await rect('[data-island-gap]');
      await page.mouse.move(edge.x + 4, edge.y + edge.h / 2);
      await page.mouse.down();
      await page.mouse.move(edge.x + 44, edge.y + edge.h / 2, { steps: 6 });
      await page.mouse.up();
      await pause(page, 300);
      same('dragged 40 px wider', Math.round((await rect(side)).w - s1.w), 40);
      // The terminal in the file's island's foot alone.
      await page.locator('[data-measure="title-terminal"]').click();
      await page.locator('[data-terminal-place]').waitFor({ timeout: 5000 });
      await pause(page, 500);
      const [s2, m2, term] = [await rect(side), await rect(main), await rect('[data-terminal-place]')];
      same(
        'the terminal under the file alone',
        { left: Math.round(term.x - m2.x), right: Math.round(term.r - m2.r), side: Math.round(s2.b - m2.b) },
        { left: 0, right: 0, side: 0 },
      );
      await page.locator('[data-measure="title-terminal"]').click();
      await pause(page, 300);
    }),
  ),
  // The player: Info says what is known of the file; a click on the line goes there, and the
  // time under the pointer shows over it.
  ...both(
    'viewer-media-info',
    open('intro.mp4', '[data-media-viewer] [data-preview-video]:not(.invisible)', async (page) => {
      const line = page.locator('[data-timeline]');
      const box = await line.boundingBox();
      if (!box) throw new Error('no line');
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
      await page.locator('[data-timeline-hover]').waitFor({ timeout: 5000 });
      await page.locator('[data-media-info]').click();
      await page.locator('[data-media-facts]').waitFor({ timeout: 5000 });
      await pause(page, 300);
      await expectCapsAtPadding(page, '[data-media-facts]', 'the name over the facts');
    }),
    BAR,
  ),
  // Full screen (F): the bar lies over the picture, and goes while it plays and the pointer rests.
  ...both(
    'viewer-media-fullscreen',
    open('intro.mp4', '[data-media-viewer] [data-preview-video]:not(.invisible)', async (page) => {
      await page.locator('[data-media-stage]').click({ position: { x: 8, y: 8 } });
      await page.keyboard.press('KeyF');
      await page.locator('[data-media-stage][data-fullscreen]').waitFor({ timeout: 5000 });
      await page.locator('[data-media-speed]').click();
      await page.getByRole('menuitemradio', { name: '1.5×' }).waitFor({ timeout: 5000 });
      await pause(page, 300);
    }),
  ),
  ...both(
    'viewer-media-resting',
    open('intro.mp4', '[data-media-viewer] [data-preview-video]:not(.invisible)', async (page) => {
      await page.locator('[data-media-play]').click();
      await page.keyboard.press('KeyF');
      await page.locator('[data-media-stage][data-fullscreen]').waitFor({ timeout: 5000 });
      await page.mouse.move(400, 300);
      await page.locator('[data-viewer-bar][data-away]').waitFor({ timeout: 5000 });
    }),
  ),
  ...both(
    'viewer-media-volume',
    open('theme.wav', '[data-media-viewer] [data-media-duration]', async (page) => {
      await page.locator('[data-media-volume]').click();
      await page.locator('[data-media-volumes] input[type="range"]').waitFor({ timeout: 5000 });
      await pause(page, 300);
    }),
    BAR,
  ),
  // The sheet or table on screen is picked in the file's header, after its folders: a short list
  // is grouped, a long one has a field that filters it.
  ...both(
    'viewer-sheet-picker',
    open('budget.xlsx', '[data-data-viewer="ok"] [role="gridcell"]', async (page) => {
      await page.locator('[data-header] [data-data-table]').click();
      await page.locator('[data-data-tables] [data-pick-row]').first().waitFor({ timeout: 5000 });
      await pause(page, 300);
    }),
  ),
  ...both(
    'viewer-table-picker',
    open('people.sqlite', '[data-data-viewer="ok"] [role="gridcell"]', async (page) => {
      await page.locator('[data-header] [data-data-table]').click();
      await page.locator('[data-data-tables] [data-pick-row]').first().waitFor({ timeout: 5000 });
      await pause(page, 300);
      // The counts end in one column, the chosen table's check after its count or not.
      const ends = await page
        .locator('[data-data-tables] [data-table-rows]')
        .evaluateAll((all) => [...new Set(all.map((el) => Math.round(el.getBoundingClientRect().right)))]);
      same('where the counts end', ends.length, 1);
    }),
  ),
  ...both(
    'viewer-table-filter',
    open('billing.sqlite', '[data-data-viewer="ok"] [role="gridcell"]', async (page) => {
      await page.locator('[data-header] [data-data-table]').click();
      await page.locator('[data-data-tables] input').fill('inv');
      await pause(page, 400);
      const rows = await page.locator('[data-data-tables] [data-pick-row]').count();
      same('the rows that match', rows, 3);
    }),
  ),
  // A column of a grid is dragged wider from the line of its head, and the grid scrolls sideways.
  ...both(
    'viewer-csv-resize',
    open('files.csv', '[data-table-viewer] [role="gridcell"]', async (page) => {
      const head = page.locator('[data-grid] [role="columnheader"]').first();
      const width = () => head.evaluate((el) => el.getBoundingClientRect().width);
      const before = await width();
      const box = await page.locator('[data-grid-resize="0"]').boundingBox();
      if (!box) throw new Error('no line to drag');
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + box.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 240, y, { steps: 6 });
      await page.mouse.up();
      await pause(page, 300);
      same('the column is wider', Math.round((await width()) - before), 240);
      const cell = await page
        .locator('[data-grid] [role="gridcell"]')
        .first()
        .evaluate((el) => el.getBoundingClientRect().width);
      same('and its cells', Math.round(cell), Math.round(before + 240));
    }),
  ),
  ...both(
    'viewer-facts',
    open('files.csv', '[data-table-viewer] [role="gridcell"]', async (page) => {
      await page.locator('[data-file-name]').first().click();
      await page.locator('[data-fact="viewer.fact.rows"]').waitFor({ timeout: 5000 });
    }),
  ),
};
