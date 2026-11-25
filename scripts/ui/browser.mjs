// Scenes of the browser pane on the dev mocks (docs/design/browser.md). The real engine needs a
// desktop.

import { mock, openFiles, openSettings, pause, ref } from "./lib.mjs";

/** "Manage profiles" from a new tab's chip: the settings have the focus and show the profiles. */
async function manage(page) {
  await pause(page, 600);
  await page.keyboard.press("Control+Shift+KeyB");
  await pause(page, 600);
  await page.locator("[data-browser-identity]").first().click();
  await page.locator("[data-browser-manage]").click();
  await page.locator("[data-browser-profiles]").waitFor();
  await pause(page, 500);
  if (
    !(await page.evaluate(() =>
      document.activeElement?.closest('[role="dialog"]'),
    ))
  )
    throw new Error("the settings do not have the focus");
  const seen = await page.evaluate(() => {
    const list = document
      .querySelector("[data-browser-profiles]")
      ?.getBoundingClientRect();
    const view = document
      .querySelector("[data-browser-profiles]")
      ?.closest(".overflow-y-auto")
      ?.getBoundingClientRect();
    return list && view
      ? Math.min(list.bottom, view.bottom) - Math.max(list.top, view.top)
      : 0;
  });
  // Its first rows at least.
  if (seen < 100)
    throw new Error(`the profiles are out of view (${seen} px seen)`);
}

export const scenes = {
  // W4-08b: the browser pane on the dev mocks (the mock page is a box over the app, as the
  // engine's window is). The real engine needs a desktop: docs/reports/w4-08b.md.
  "browser-page": mock("demo,open:m1,browser,browser-two", (page) =>
    pause(page, 1600),
  ),
  "browser-start": mock("demo,open:m1", async (page) => {
    await pause(page, 600);
    await page.keyboard.press("Control+Shift+KeyB");
    await pause(page, 900);
  }),
  // Words that are no address: nothing is sent before an engine is picked. Over a page the bar
  // keeps the page's own address (writes browser-search-1-page.png).
  "browser-search": mock(
    "demo,open:m1,browser,browser-search",
    async (page, { shot }) => {
      await pause(page, 1600);
      await page.getByRole("tab", { name: "Issue tracker" }).click();
      await pause(page, 500);
      await page
        .locator("[data-browser-address]")
        .fill("accounts.example.com secure sign-in");
      await page.keyboard.press("Enter");
      await pause(page, 500);
      await shot("browser-search-1-page");
      await page.getByRole("tab", { name: "New tab" }).click();
      await pause(page, 500);
    },
  ),
  // What was typed stays while the profiles are read.
  "browser-pending": mock("demo,open:m1,browser-slow", async (page) => {
    await pause(page, 600);
    await page.keyboard.press("Control+Shift+KeyB");
    await pause(page, 600);
    await page.locator("[data-browser-address]").fill("localhost:3000/issues");
    await page.keyboard.press("Enter");
    await pause(page, 500);
  }),
  // A site that does not answer: the address stays, and can be copied.
  "browser-silent": mock("demo,open:m1,browser-silent", async (page) => {
    await pause(page, 600);
    await page.keyboard.press("Control+Shift+KeyB");
    await pause(page, 600);
    await page
      .locator("[data-browser-address]")
      .fill("https://slow.example.org/report");
    await page.keyboard.press("Enter");
    await pause(page, 900);
    await page.locator("[data-browser-menu]").click();
    await pause(page, 300);
  }),
  // Find in page: the strip under the bar, the matches in the page, and the next one. `Next` from
  // the keyboard, then nothing found (writes browser-find-1-found.png).
  "browser-find": mock("demo,open:m1,browser", async (page, { shot }) => {
    await pause(page, 1600);
    await page.keyboard.press("Control+KeyF");
    await page.locator("[data-browser-find-text]").waitFor();
    await page.keyboard.type("is");
    await pause(page, 500);
    await page.keyboard.press("Enter");
    await pause(page, 400);
    await shot("browser-find-1-found");
    await page.keyboard.type(" not there");
    await pause(page, 500);
  }),
  // Larger by the keys; the page alone changes.
  "browser-zoom": mock("demo,open:m1,browser", async (page) => {
    await pause(page, 1600);
    for (let i = 0; i < 4; i++) await page.keyboard.press("Control+Equal");
    await pause(page, 500);
  }),
  "browser-ask": mock("demo,open:m1,browser-ask", (page) => pause(page, 1600)),
  "browser-dialog": mock("demo,open:m1,browser-dialog", (page) =>
    pause(page, 1600),
  ),
  "browser-download": mock("demo,open:m1,browser-download", (page) =>
    pause(page, 1600),
  ),
  "browser-error": mock("demo,open:m1,browser-error", (page) =>
    pause(page, 1600),
  ),
  "browser-guard": mock("demo,open:m1,browser-guard", (page) =>
    pause(page, 1600),
  ),

  // An HTML file: offline with the popover open (the page is frozen under it).
  "browser-file": mock("demo,open:m1,browser-file", async (page) => {
    await pause(page, 1600);
    await page.locator("[data-browser-web]").click();
    await pause(page, 500);
  }),
  "browser-web": mock("demo,open:m1,browser-web", async (page) => {
    await pause(page, 2200);
    await page.locator("[data-browser-web]").click();
    await pause(page, 500);
  }),
  // Whose sign-ins: the profiles, Work (its project's) the one of the page.
  ...ref("webp", {
    run: async (page) => {
      await page.locator('[data-browser-identity="profile:b2"]').click();
      await page
        .locator('[data-browser-pick="profile:b2"][data-state="checked"]')
        .waitFor();
    },
  }),
  "browser-identity": mock("demo,open:m1,browser", async (page) => {
    await pause(page, 1600);
    await page.locator("[data-browser-identity]").first().click();
    await pause(page, 500);
  }),
  // "Manage profiles", also from a new tab, whose address does not take the focus then; the
  // settings open at the profiles, also in the smallest window.
  "browser-manage": mock("demo,open:m1", async (page) => manage(page)),
  "browser-manage-narrow": mock("demo,open:m1", async (page, { resize }) => {
    await resize(900, 560);
    await manage(page);
  }),
  // A profile with a page open goes: its tab closes, and the focus is on the next row (writes
  // browser-remove-1-question.png).
  "browser-remove": mock(
    "demo,open:m1,browser,browser-two",
    async (page, { shot }) => {
      await pause(page, 1600);
      await page.getByRole("tab", { name: /Conpty notes/u }).waitFor();
      await openSettings(page, "Browser");
      await pause(page, 600);
      await page.locator("[data-browser-profiles]").scrollIntoViewIfNeeded();
      await page.locator('[data-profile-menu="b2"]').click();
      await page.locator("[data-profile-remove]").click();
      await pause(page, 400);
      await shot("browser-remove-1-question");
      await page.locator('[data-browser-confirm="remove"]').click();
      await pause(page, 700);
      const focused = await page.evaluate(() =>
        document.activeElement instanceof HTMLElement
          ? document.activeElement.dataset.profileMenu
          : null,
      );
      if (focused !== "b3")
        throw new Error(`the focus is on ${focused ?? "nothing of the list"}`);
      await page.keyboard.press("Escape");
      await pause(page, 500);
      if ((await page.getByRole("tab", { name: /Conpty notes/u }).count()) > 0)
        throw new Error("its page stayed");
    },
  ),
  // A name of 40 letters in one word: the question breaks it and keeps its buttons in its box.
  "browser-profiles-long": mock("demo,open:m1", async (page, { resize }) => {
    await resize(900, 560);
    await openSettings(page, "Browser");
    await pause(page, 600);
    await page.locator("[data-profile-add]").scrollIntoViewIfNeeded();
    await page.locator("[data-profile-add]").click();
    await page.keyboard.type("W".repeat(40));
    await page.keyboard.press("Enter");
    await pause(page, 400);
    await page.locator('[data-profile-menu^="new"]').click();
    await page.locator("[data-profile-remove]").click();
    await pause(page, 400);
    const dialog = await page.locator('[role="alertdialog"]').boundingBox();
    for (const button of await page
      .locator('[role="alertdialog"] button')
      .all()) {
      const box = await button.boundingBox();
      if (
        !dialog ||
        !box ||
        box.x < dialog.x ||
        box.x + box.width > dialog.x + dialog.width
      )
        throw new Error("a button stands outside the question");
    }
  }),
  // The profiles are not known: Private is all there is to pick.
  "browser-private": mock("demo,open:m1,browser,browser-none", async (page) => {
    await pause(page, 1600);
    await page.locator("[data-browser-identity]").first().click();
    await pause(page, 500);
  }),
  "browser-link": mock("demo,open:m1,browser", async (page) => {
    await pause(page, 1600);
    await page.locator("[data-browser-menu]").click();
    await pause(page, 300);
    await page
      .getByRole("menuitem", { name: "Open in system browser…" })
      .click();
    await pause(page, 600);
  }),
  "browser-settings": mock("demo,open:m1,browser-stale", async (page) => {
    await pause(page, 600);
    await openSettings(page, "Browser");
    await pause(page, 600);
    await page.locator("[data-browser-sites]").scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),
  // The browser profiles: a row with its menu, a row that is edited, and one that is made with a name
  // another has (writes browser-profiles-1-menu.png, -2-edit.png).
  "browser-profiles": mock("demo,open:m1", async (page, { shot }) => {
    await pause(page, 600);
    await openSettings(page, "Browser");
    await pause(page, 600);
    const list = page.locator("[data-browser-profiles]");
    await list.scrollIntoViewIfNeeded();
    await page.locator('[data-profile-row="b2"]').hover();
    await page.locator('[data-profile-menu="b2"]').click();
    await pause(page, 400);
    await shot("browser-profiles-1-menu");
    await page.locator("[data-profile-edit]").click();
    await pause(page, 400);
    await shot("browser-profiles-2-edit");
    await page.keyboard.press("Escape");
    await pause(page, 300);
    // Escape closed the form alone.
    if (!(await list.isVisible())) throw new Error("the settings closed");
    if (await page.locator("[data-profile-form]").isVisible())
      throw new Error("the form stayed");
    await page.locator("[data-profile-add]").click();
    await page.keyboard.type("work");
    await page.keyboard.press("Enter");
    await page.getByText("Another profile has this name.").waitFor();
    await pause(page, 300);
  }),
  // A row that is dragged, then moved with the arrows (browser-profiles-order-1-drag.png); the
  // identity menu has the same order.
  "browser-profiles-order": mock(
    "demo,open:m1,browser",
    async (page, { shot }) => {
      await pause(page, 1600);
      await openSettings(page, "Browser");
      await pause(page, 600);
      const order = () =>
        page
          .locator("[data-profile-row]")
          .evaluateAll((rows) => rows.map((r) => r.dataset.profileRow).join());
      const handle = page.locator('[data-profile-handle="b1"]');
      await page.locator("[data-browser-profiles]").scrollIntoViewIfNeeded();
      await page.locator('[data-profile-row="b1"]').hover();
      const from = await handle.boundingBox();
      const to = await page.locator('[data-profile-row="b3"]').boundingBox();
      if (!from || !to) throw new Error("no handle");
      await page.mouse.move(from.x + 8, from.y + 12);
      await page.mouse.down();
      await page.mouse.move(from.x + 8, to.y + to.height - 4, { steps: 12 });
      await pause(page, 200);
      await shot("browser-profiles-order-1-drag");
      await page.mouse.up();
      await pause(page, 300);
      if ((await order()) !== "b2,b3,b1")
        throw new Error(`dragged: ${await order()}`);
      await handle.focus();
      await page.keyboard.press("ArrowUp");
      await pause(page, 300);
      if ((await order()) !== "b2,b1,b3")
        throw new Error(`moved: ${await order()}`);
      if (!(await handle.evaluate((el) => el === document.activeElement)))
        throw new Error("the handle lost the focus");
      await page.keyboard.press("Escape");
      await pause(page, 400);
      await page.locator("[data-browser-identity]").first().click();
      await pause(page, 500);
    },
  ),
  // The first profile alone: it stays, and has nothing to be moved among.
  "browser-profiles-first": mock("demo,open:m1,browser-first", async (page) => {
    await pause(page, 600);
    await openSettings(page, "Browser");
    await pause(page, 600);
    await page.locator("[data-browser-profiles]").scrollIntoViewIfNeeded();
    await page.locator("[data-profile-menu]").click();
    await pause(page, 400);
  }),
  // Without the database they are not known.
  "browser-profiles-unknown": mock(
    "demo,open:m1,browser-none",
    async (page) => {
      await pause(page, 600);
      await openSettings(page, "Browser");
      await pause(page, 600);
      await page.locator("[data-browser-profiles]").scrollIntoViewIfNeeded();
      await pause(page, 300);
    },
  ),
  // The questions before a profile is removed and before its data is cleared, and the row while its
  // data goes (writes browser-clear-1-remove.png, -2-question.png).
  "browser-clear": mock("demo,open:m1,browser-slow", async (page, { shot }) => {
    await pause(page, 600);
    await openSettings(page, "Browser");
    await pause(page, 5200);
    await page.locator('[data-profile-menu="b2"]').click();
    await page.locator("[data-profile-remove]").click();
    await pause(page, 400);
    await shot("browser-clear-1-remove");
    await page.keyboard.press("Escape");
    await pause(page, 300);
    await page.locator('[data-profile-menu="b2"]').click();
    await page.locator("[data-profile-clear]").click();
    await pause(page, 400);
    await shot("browser-clear-2-question");
    await page.locator('[data-browser-confirm="clear"]').click();
    await pause(page, 500);
  }),

  // Writes browser-file-entry-1-tree.png; the screenshot is the preview tab's own button.
  "browser-file-entry": mock("demo,open:m1", async (page, { shot }) => {
    await pause(page, 600);
    await openFiles(page);
    for (const dir of ["docs", "docs/previews"]) {
      await page.locator(`[data-file-row="${dir}"]`).click();
      await pause(page, 300);
    }
    await page
      .locator('[data-file-row="docs/previews/page.html"]')
      .click({ button: "right" });
    await pause(page, 500);
    await shot("browser-file-entry-1-tree");
    await page.keyboard.press("Escape");
    await page.locator('[data-file-row="docs/previews/page.html"]').click();
    await pause(page, 900);
  }),

  // 900 × 560: a web page has the whole content, whichever panel is open beside a chat.
  "browser-narrow": mock(
    "demo,open:m1,browser,panel:changes",
    async (page, { resize }) => {
      await resize(900, 560);
      await pause(page, 1800);
    },
  ),
};
