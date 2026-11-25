// Scenes of the chat's previews of files: rich cards, path links, a local image, the path menu and
// the `@` picker. The viewers' own scenes are viewers.mjs.

import { findInChat, mock, pause } from "./lib.mjs";

export const scenes = {
  // W3-06b: chat previews on the dev mocks (`previews` adds m1's turn with rich cards, path
  // links, a local image and formulas). Each viewer opens from a code span in the answer.
  "preview-cards": mock("demo,previews,open:m1", async (page) => {
    await pause(page, 900);
    const read = await findInChat(
      page,
      page
        .locator('[data-tool-row="read"] > button')
        .filter({ hasText: "session.rs" }),
    );
    await read.click();
    await pause(page, 400);
    const group = page
      .locator('[data-tool-group="edit"] > button[aria-expanded="false"]')
      .last();
    if ((await group.count()) > 0) await group.click();
    await pause(page, 300);
    const edit = page
      .locator('[data-tool-row="edit"] > button')
      .filter({ hasText: "README.md" })
      .last();
    await edit.click();
    await pause(page, 600);
    await read.scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),
  "preview-cards-2": mock("demo,previews,open:m1", async (page) => {
    await pause(page, 900);
    const group = await findInChat(
      page,
      page.locator('[data-tool-group="edit"] > button[aria-expanded="false"]'),
    );
    await group.click();
    await pause(page, 300);
    for (const kind of ["write", "bash"]) {
      const row = page.locator(`[data-tool-row="${kind}"] > button`).last();
      await row.scrollIntoViewIfNeeded();
      await row.click();
      await pause(page, 400);
    }
    await page
      .locator('[data-tool-row="write"]')
      .last()
      .scrollIntoViewIfNeeded();
    await pause(page, 600);
  }),
  "preview-answer": mock("demo,previews,open:m1", async (page) => {
    await pause(page, 900);
    await page.locator("[data-math]").last().scrollIntoViewIfNeeded();
    await pause(page, 1200);
  }),
  "preview-lightbox": mock("demo,previews,open:m1", async (page) => {
    await pause(page, 900);
    const thumb = await findInChat(
      page,
      page.locator("[data-pdf-card] [data-tool-images] button"),
    );
    await thumb.click();
    await pause(page, 900);
  }),
  "preview-path-menu": mock("demo,previews,open:m1", async (page) => {
    await pause(page, 900);
    const span = page
      .locator("[data-path-link]")
      .filter({ hasText: "docs/previews/guide.md" })
      .last();
    await span.scrollIntoViewIfNeeded();
    await span.click({ button: "right" });
    await pause(page, 600);
  }),
  "preview-at": mock("demo,previews,open:m1", async (page) => {
    await pause(page, 900);
    await page.locator('textarea[aria-label="Message to Claude Code"]').click();
    await page.keyboard.type("Look at @docs/prev");
    await pause(page, 2500);
  }),
};
