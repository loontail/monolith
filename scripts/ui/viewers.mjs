// Scenes of a file's Preview: one per row of the
// viewers' table, in Black and in Fog (`-light`), over the dev mocks' `previews` world. Each opens its
// file from a code span of the chat's answer, waits for its viewer, and measures the floating bar where
// the viewer has one: 40 high, radius 12, 16 px over the bottom of the viewer. The viewer frames
// (PDF, EPUB chapters, static HTML, 3D) need the core's viewer origin, so here they show their
// states. The player plays the mocks' own video and tune from data addresses. An HTML file previews
// without the browser only where the engine shows no pages (`browser-off`). A file no viewer reads
// (CAD, bytes of no known kind, a document that needs a password) says so on the one page of a file
// that cannot be shown, and its last action is Show in Explorer (Show in Finder where the core was
// built for macOS).

import { findInChat, mock, pause, same } from './lib.mjs';

/** The floating bar of a viewer (DS: radius 12, 40 high, padding 0 6). */
const BAR = {
  'the viewer bar': {
    at: '[data-file-preview] [data-viewer-bar]',
    h: 40,
    radius: 12,
    pad: '0px 6px',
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

/** A text file shows its tree, rendering or grid behind the Preview chip. */
const preview = async (page) => {
  const chip = page.getByRole('tab', { name: 'Preview' });
  if ((await chip.count()) > 0 && (await chip.getAttribute('aria-selected')) !== 'true') await chip.click();
};

/** The scene in Black and in Fog; `more` adds flags of the mocks. */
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
  ['sheet', 'budget.xlsx', '[data-data-viewer="ok"] [role="gridcell"]'],
  ['sqlite', 'people.sqlite', '[data-data-viewer="ok"] [role="gridcell"]'],
  ['billing', 'billing.sqlite', '[data-data-viewer="ok"] [role="gridcell"]'],
  ['parquet', 'events.parquet', '[data-data-viewer="ok"] [role="gridcell"]'],
  ['archive', 'source.zip', '[data-archive-entry]', BAR],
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
    BAR,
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
    BAR,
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
      const folder = page.locator('[data-archive-entry="src"]');
      if ((await folder.count()) > 0) await folder.click();
      await page.locator('[data-archive-entry="src/main.rs"]').click();
      await page.locator('[data-archive-entry-view="text"]').waitFor({ timeout: 5000 });
    }),
    BAR,
  ),
  // The edge of the Hex viewer's facts, and of an archive's tree, move.
  ...Object.fromEntries(
    [
      ['hex', 'tool.bin', '[data-hex-viewer] [data-byte]', 'hexSide', -60, '[data-hex-inspector]', 316],
      ['tree', 'source.zip', '[data-archive-entry]', 'previewSide', 80, '[data-archive-tree]', 300],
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
