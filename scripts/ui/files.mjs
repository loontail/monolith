// Scenes of files: the viewers, opened from the chat, and the language servers' question.

import { findInChat, mock, pause } from './lib.mjs';

export const scenes = {
  'lsp-prompt': mock('demo,lsp-prompt', (page) => pause(page, 700)),

  // W3-06b: chat previews on the dev mocks (`previews` adds m1's turn with rich cards, path
  // links, a local image and formulas). Each viewer opens from a code span in the answer.
  'preview-cards': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    const read = await findInChat(
      page,
      page.locator('[data-tool-row="read"] > button').filter({ hasText: 'session.rs' }),
    );
    await read.click();
    await pause(page, 400);
    const group = page.locator('[data-tool-group="edit"] > button[aria-expanded="false"]').last();
    if ((await group.count()) > 0) await group.click();
    await pause(page, 300);
    const edit = page.locator('[data-tool-row="edit"] > button').filter({ hasText: 'README.md' }).last();
    await edit.click();
    await pause(page, 600);
    await read.scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),
  'preview-cards-2': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    const group = await findInChat(
      page,
      page.locator('[data-tool-group="edit"] > button[aria-expanded="false"]'),
    );
    await group.click();
    await pause(page, 300);
    for (const kind of ['write', 'bash']) {
      const row = page.locator(`[data-tool-row="${kind}"] > button`).last();
      await row.scrollIntoViewIfNeeded();
      await row.click();
      await pause(page, 400);
    }
    await page.locator('[data-tool-row="write"]').last().scrollIntoViewIfNeeded();
    await pause(page, 600);
  }),
  'preview-answer': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-math]').last().scrollIntoViewIfNeeded();
    await pause(page, 1200);
  }),
  'preview-lightbox': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    const thumb = await findInChat(page, page.locator('[data-pdf-card] [data-tool-images] button'));
    await thumb.click();
    await pause(page, 900);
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
    await page.locator('textarea[aria-label="Message to Claude Code"]').click();
    await page.keyboard.type('Look at @docs/prev');
    await pause(page, 2500);
  }),
  ...Object.fromEntries(
    [
      ['markdown', 'guide.md'],
      ['image', 'chart.png'],
      ['svg', 'logo.svg'],
      ['json', 'package.json'],
      ['csv', 'files.csv'],
      ['log', 'server.log'],
      ['hex', 'tool.bin'],
    ].map(([name, file]) => [
      `preview-${name}`,
      mock('demo,previews,open:m1', async (page) => {
        await pause(page, 900);
        const span = page
          .locator('[data-path-link]')
          .filter({ hasText: `docs/previews/${file}` })
          .last();
        await span.scrollIntoViewIfNeeded();
        await span.click();
        // Data opens in Edit; its tree is a chip away.
        if (name === 'json') await page.getByRole('tab', { name: 'Preview' }).click();
        // A viewer is a chunk of its own: the first one may still be loading.
        await page
          .locator(
            '[data-file-preview] [data-image-viewer], [data-file-preview] [data-json-viewer="ok"], [data-file-preview] [data-table-viewer], [data-file-preview] [data-lines-viewer], [data-file-preview] [data-hex-viewer], [data-file-preview] [data-markdown-viewer]',
          )
          .first()
          .waitFor({ timeout: 15000 });
        await pause(page, 1500);
        if (name === 'json') {
          const toggles = page.locator('[data-json-viewer] [role="treeitem"] button');
          if ((await toggles.count()) > 2) await toggles.nth(2).click();
          await pause(page, 400);
        }
        if (name === 'hex') {
          await page.locator('[data-hex-viewer] button').nth(20).click();
          await pause(page, 300);
        }
      }),
    ]),
  ),

  // W5-05 on the dev mocks: one viewer per family, opened from a code span in the answer. The
  // YAML tree opens from the path menu.
  ...Object.fromEntries(
    [
      ['sheet', 'budget.xlsx', '[data-data-viewer="ok"] [role="gridcell"]'],
      ['sqlite', 'people.sqlite', '[data-data-viewer="ok"] [role="gridcell"]'],
      ['parquet', 'events.parquet', '[data-data-viewer="ok"] [role="gridcell"]'],
      ['archive', 'source.zip', '[data-archive-entry]'],
      ['docx', 'plan.docx', '[data-document-viewer="ok"]'],
      ['pptx', 'review.pptx', '[data-slide]'],
      ['old-office', 'old.doc', '[data-office-viewer]'],
      ['locked', 'locked.docx', '[data-preview-problem="encrypted"]'],
      ['epub', 'book.epub', '[data-epub-chapter]'],
      ['notebook', 'weekly.ipynb', '[data-notebook-viewer="ok"]'],
      ['font', 'sans.ttf', '[data-font-viewer]:not([data-font-viewer="loading"])'],
      ['picture', 'scan.tiff', '[data-image-viewer="picture"]'],
      ['tree', 'ci.yaml', '[data-json-viewer="ok"]'],
    ].map(([name, file, wait]) => [
      `preview-${name}`,
      mock('demo,previews,open:m1', async (page) => {
        await pause(page, 900);
        const span = await findInChat(
          page,
          page.locator('[data-path-link]').filter({ hasText: `docs/previews/${file}` }),
        );
        await span.click();
        // It opens in Edit.
        if (name === 'tree') await page.getByRole('tab', { name: 'Preview' }).click();
        await page.locator(wait).first().waitFor({ timeout: 15000 });
        await pause(page, 900);
        if (name === 'archive') {
          await page.locator('[data-archive-entry="src/main.rs"]').click();
          await page.locator('[data-archive-entry-view="text"]').waitFor({ timeout: 5000 });
        }
        if (name === 'parquet') {
          // The middle of two million rows.
          await page.locator('[data-data-viewer] [role="grid"]').evaluate((el) => {
            el.scrollTop = el.scrollHeight / 2;
          });
        }
        await pause(page, 900);
      }),
    ]),
  ),
};
