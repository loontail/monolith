// Scenes of the language servers in the editor,
// in Dusk and in Fog (`-light`), over the dev mocks' world `ref`, where a host in memory runs Rust's
// server for session.rs: a trusted folder starts it without a question; a server that stops, a folder
// without trust and a program inside the folder each have their strip; problems and references fill
// the Files panel's lists.

import { clickAfterWord, hoverWord, mock, pause } from "./lib.mjs";

const FILE = "ref,open:working,tabs:file=atlas/crates/runtime/src/session.rs";

/** The strip of a file, as `sizes.mjs` measures strips. */
const STRIP = { "the strip": { at: "[data-file-strip]", h: 48 } };

const editor = async (page) => {
  await page
    .locator("[data-file-tab] .cm-content")
    .first()
    .waitFor({ timeout: 15_000 });
  await pause(page, 400);
};

/** The scene in Dusk and in Fog. */
const both = (name, flags, run, sizes) => {
  const at = [FILE, flags].filter(Boolean).join(",");
  return {
    [name]: { ...mock(at, run), ...(sizes ? { sizes } : {}) },
    [`${name}-light`]: {
      ...mock(`${at},theme:light`, run),
      ...(sizes ? { sizes } : {}),
    },
  };
};

const strip = (id) => async (page) => {
  await editor(page);
  await page.locator(`[data-file-strip="${id}"]`).waitFor({ timeout: 15_000 });
  await pause(page, 300);
};

export const scenes = {
  // A trusted folder: the server runs, no strip, no card.
  ...both("lsp-running", "", async (page) => {
    await editor(page);
    await page
      .locator('[data-file-edit][data-lsp="running"]')
      .waitFor({ timeout: 15_000 });
    if ((await page.locator("[data-file-strip]").count()) > 0)
      throw new Error("a strip over a running server");
  }),
  ...both("lsp-stopped", "lang-crashed", strip("serverStopped"), STRIP),
  ...both("lsp-untrusted", "proj-untrusted", strip("untrusted"), STRIP),
  ...both("lsp-review", "lang-local", strip("review"), STRIP),
  ...both("lsp-review-dialog", "lang-local", async (page) => {
    await strip("review")(page);
    await page.locator('[data-strip-do="review"]').click();
    await page
      .locator("[data-lsp-review] [data-lsp-program]")
      .waitFor({ timeout: 5000 });
    await pause(page, 900);
  }),
  ...both("lsp-untrusted-trust", "proj-untrusted", async (page) => {
    await strip("untrusted")(page);
    await page.locator('[data-strip-do="trust"]').click();
    // The trust dialog says that the servers run the folder's code.
    await page
      .locator("[data-trust-dialog] [data-trust-servers]")
      .waitFor({ timeout: 5000 });
    await pause(page, 400);
  }),
  // The popover's row: what the server is, and what can be done.
  ...both("lsp-popover", "", async (page) => {
    await editor(page);
    await page
      .locator('[data-file-edit][data-lsp="running"]')
      .waitFor({ timeout: 15_000 });
    // The server's actions open from its item in the status line (no longer the name's popover).
    await page.locator('[data-file-status] [data-status="server"]').first().click();
    await page.locator('[data-file-status-list="server"]').waitFor();
    await pause(page, 400);
  }),
  ...both("lsp-problems", "lang-problems", async (page) => {
    await editor(page);
    await page.locator("[data-file-problems]").click({ timeout: 15_000 });
    await page
      .locator("[data-files-panel] [data-problems] [data-problem]")
      .first()
      .waitFor({ timeout: 10_000 });
    await pause(page, 400);
  }),
  // Over an item's name the server's hover: its module, its signature, a rule and its docs.
  ...both("lsp-hover", "", async (page) => {
    await editor(page);
    await page
      .locator('[data-file-edit][data-lsp="running"]')
      .waitFor({ timeout: 15_000 });
    await hoverWord(page, "FALLBACK");
    const card = page.locator(".cm-tooltip .cm-lsp-hover");
    await card.waitFor({ timeout: 5000 });
    await pause(page, 400);
    const words = await card.innerText();
    for (const want of ["atlas_runtime::session", "const FALLBACK: (u16, u16) = (80, 24)", "What a console without a window gets."])
      if (!words.includes(want)) throw new Error(`the hover has no ${want}: ${words}`);
  }),
  // As one types, the server's completions: a function with its parameters' types, its docs beside
  // it; picked, its parameters to fill in.
  ...both("lsp-completion", "", async (page) => {
    await editor(page);
    await page
      .locator('[data-file-edit][data-lsp="running"]')
      .waitFor({ timeout: 15_000 });
    await clickAfterWord(page, "FALLBACK", 2);
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("size", { delay: 60 });
    const list = page.locator(".cm-tooltip-autocomplete");
    await list.waitFor({ timeout: 5000 });
    await page.locator(".cm-completionInfo").waitFor({ timeout: 5000 });
    await pause(page, 400);
    const words = await list.innerText();
    for (const want of ["size_for(…)", "fn(u16, u16) -> (u16, u16)"])
      if (!words.includes(want)) throw new Error(`the list has no ${want}: ${words}`);
  }),
  ...both("lsp-references", "", async (page) => {
    await editor(page);
    await page
      .locator('[data-file-edit][data-lsp="running"]')
      .waitFor({ timeout: 15_000 });
    // A word of the file: its references in the Files panel.
    await clickAfterWord(page, "FALLBACK", 2);
    await page.keyboard.press("Shift+F12");
    await page
      .locator("[data-files-panel] [data-references] [data-reference]")
      .first()
      .waitFor({ timeout: 10_000 });
    await pause(page, 400);
  }),
};
