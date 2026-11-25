// Scenes of files: the Files panel (its tree, find in files, Problems and References;
// files-editor.md 2.1-2.3), the viewers opened from the chat, and the language servers' question.

import { findInChat, mock, pause, ref } from "./lib.mjs";

// ---- The Files panel ----

/** What the screen `files` measures (the reference's markup). */
const PANEL = "[data-files-panel]";
const FILES = {
  "the field of the Files panel": {
    at: `${PANEL} [data-measure="find-field"]`,
    w: 375,
    h: 30,
    radius: 8,
  },
  "a row of the tree": {
    at: `${PANEL} [data-measure="tree-row"]`,
    h: 28,
    radius: 6,
  },
  "a top row of the tree": {
    at: `${PANEL} [data-measure="tree-row"][aria-level="1"]`,
    pad: "0px 8px",
  },
};
/** The folders the picture shows open. */
const DRAWN = [
  "crates",
  "crates/pty",
  "crates/pty/src",
  "crates/runtime",
  "crates/runtime/src",
  "crates/runtime/tests",
];
const SCREEN = "ref,open:done,tabs:git=atlas+chat,panel:files";
const FILE =
  "ref,open:done,tabs:git=atlas+file=atlas/crates/runtime/src/session.rs,lsp-problems";

const row = (page, path) => page.locator(`${PANEL} [data-file-row="${path}"]`);
/** Opens these folders of the tree, top first. */
const unfold = async (page, dirs = DRAWN) => {
  for (const dir of dirs) {
    const at = row(page, dir);
    await at.waitFor({ timeout: 10_000 });
    if ((await at.getAttribute("aria-expanded")) !== "true") await at.click();
    await pause(page, 150);
  }
};
const query = (page) => page.locator(`${PANEL} [data-find-query]`);
const RESULT = `${PANEL} [data-find-results] [data-row-key]`;
/** Types into "Find in files" and waits for what it finds. */
const find = async (page, text, wait = RESULT) => {
  await query(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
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
          .split("\n")
          .slice(0, 4)
          .join("\n    ")}`,
      );
    }
  });
/** What has the focus: a tree row's path, a result's key, else its name. */
const focused = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return (
      el?.dataset.fileRow ??
      el?.dataset.rowKey ??
      el?.getAttribute("aria-label") ??
      el?.tagName ??
      ""
    );
  });
/** The editor of the file tab on screen, its caret on the first `word` of the line that holds `line`. */
const caretOn = async (page, line, word) => {
  const text = page.locator("[data-file-tab] .cm-content").first();
  await text.waitFor({ timeout: 15_000 });
  const at = page
    .locator("[data-file-tab] .cm-line", { hasText: line })
    .first();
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

export const scenes = {
  ...ref("files", {
    run: async (page) => {
      await unfold(page);
      // Nothing selected, as drawn: a click beside the rows.
      await page
        .locator(`${PANEL} [data-tree-top]`)
        .click({ position: { x: 200, y: 600 } });
      await page.mouse.move(700, 600);
      await pause(page, 400);
    },
    sizes: FILES,
  }),

  // The tree's menu, the name box with its problem, the question before Delete, an empty folder.
  "files-menu": mock(SCREEN, async (page) => {
    await unfold(page, ["crates", "crates/runtime", "crates/runtime/src"]);
    await row(page, "crates/runtime/src/session.rs").click({ button: "right" });
    await pause(page, 500);
  }),
  "files-name": mock(SCREEN, async (page) => {
    await unfold(page, ["crates"]);
    await row(page, "crates/bridge").click({ button: "right" });
    await page.getByRole("menuitem", { name: "New file" }).click();
    await pause(page, 300);
    await page.keyboard.type("what?");
    await page.keyboard.press("Enter");
    await pause(page, 400);
  }),
  "files-delete": mock(SCREEN, async (page) => {
    await row(page, "README.md").click();
    await row(page, "README.md").press("Delete");
    await pause(page, 500);
  }),
  "files-empty": mock(`${SCREEN},files-empty`, (page) => pause(page, 900)),
  "files-failed": mock(`${SCREEN},files-fail`, (page) => pause(page, 900)),

  // The keys of the tree and of the results, and Esc in the field.
  "files-keys": checked("files-keys", SCREEN, async (page) => {
    await row(page, "Cargo.toml").click();
    same("a click", await focused(page), "Cargo.toml");
    await page.keyboard.press("Home");
    same("Home", await focused(page), "apps");
    await page.keyboard.press("ArrowDown");
    same("Down", await focused(page), "crates");
    await page.keyboard.press("ArrowRight");
    await pause(page, 300);
    await page.keyboard.press("ArrowRight");
    same("Right twice", await focused(page), "crates/bridge");
    await page.keyboard.press("ArrowLeft");
    same("Left", await focused(page), "crates");
    await page.keyboard.press("End");
    same("End", await focused(page), "README.md");
    await page.keyboard.press("Home");
    same("Home", await focused(page), "apps");
    await page.keyboard.type("sc");
    same("typing", await focused(page), "scripts");
  }),
  "find-keys": checked("find-keys", `${SCREEN},find-perf`, async (page) => {
    await find(page, "resize");
    await pause(page, 1500);
    // 200 rows down by keys: the focus moves with them however far the list is windowed.
    await query(page).press("ArrowDown");
    for (let i = 0; i < 200; i++) await page.keyboard.press("ArrowDown");
    const at = await focused(page);
    if (!at.startsWith("l:"))
      throw new Error(`after 200 rows the focus is on ${at}`);
    const mounted = await page.locator(RESULT).count();
    if (mounted > 90)
      throw new Error(`${mounted} rows are drawn: the list is not windowed`);
    await page.keyboard.press("Escape");
    const back = await page.evaluate(
      () => document.activeElement?.hasAttribute("data-find-query") ?? false,
    );
    same("Esc goes back to the field", back, true);
  }),
  "find-esc": checked("find-esc", `${SCREEN},find-slow`, async (page) => {
    await query(page).click();
    await page.keyboard.type("size");
    await page.keyboard.press("Enter");
    await pause(page, 300);
    await page.keyboard.press("Escape");
    same(
      "Esc stops the search",
      await page.locator(`${PANEL} [data-find-stop]`).count(),
      0,
    );
    await page.keyboard.press("Escape");
    same("then clears the field", await query(page).inputValue(), "");
    await page.keyboard.press("Escape");
    const tree = await page.evaluate(
      () => !!document.activeElement?.closest("[data-tree-top]"),
    );
    same("then goes to the tree", tree, true);
  }),

  // Find in files: results, replace with its preview and question, filters, the states.
  find: mock(SCREEN, async (page) => {
    await find(page, "size");
    await page.mouse.move(700, 600);
  }),
  "find-replace": mock(`${SCREEN},mcp-file`, async (page) => {
    await find(page, "size");
    await replaceWith(page, "dims");
    await page.locator(`${RESULT}[data-row-key^="l:"]`).first().click();
    await pause(page, 500);
  }),
  "find-confirm": mock(SCREEN, async (page) => {
    await find(page, "size");
    await replaceWith(page, "dims");
    await page.locator(`${PANEL} [data-find-replace-all]`).click();
    await page.locator("[data-replace-dialog]").waitFor();
    await pause(page, 600);
  }),
  "find-replaced": mock(SCREEN, async (page) => {
    await find(page, "size");
    await replaceWith(page, "dims");
    await page.locator(`${PANEL} [data-find-replace-all]`).click();
    await page.locator("[data-replace-confirm]").click();
    await pause(page, 800);
  }),
  "find-filter": mock(SCREEN, async (page) => {
    await find(page, "size");
    await page.locator(`${PANEL} [data-find-chip="filter"]`).click();
    await page
      .locator(`${PANEL} input[data-find-include]`)
      .fill("crates/runtime/**");
    await pause(page, 900);
  }),
  "find-context": mock(SCREEN, async (page) => {
    await find(page, "last_size");
    await page.locator(`${PANEL} [data-find-chip="context"]`).click();
    await pause(page, 900);
  }),
  "find-error": mock(SCREEN, async (page) => {
    await query(page).click();
    await page.keyboard.press("Alt+KeyR");
    await page.keyboard.type("size_for(");
    await page.keyboard.press("Enter");
    await pause(page, 600);
  }),
  "find-none": mock(SCREEN, async (page) => {
    await find(page, "nothing like this", `${PANEL} [data-find-none]`);
  }),
  "find-limit": mock(`${SCREEN},find-many`, async (page) => {
    await find(page, "resize");
    await page
      .locator(`${PANEL} [data-find-results] [role="tree"]`)
      .evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
    await page
      .locator(`${PANEL} [data-find-note="limit"]`)
      .waitFor({ timeout: 10_000 });
    await pause(page, 400);
  }),
  // No file is named so: nothing is found until the slow search ends.
  "find-searching": mock(`${SCREEN},find-slow`, async (page) => {
    await find(page, "unpack", `${PANEL} [data-find-searching]`);
  }),
  "find-recent": mock(SCREEN, async (page) => {
    await find(page, "size");
    await page.locator(`${RESULT}[data-row-key^="l:"]`).first().click();
    await query(page).fill("");
    await pause(page, 300);
    await query(page).press("ArrowDown");
    await pause(page, 500);
  }),
  // The first batch on screen from Enter, and 20,000 lines that scroll (the perf scene).
  "find-perf": checked("find-perf", `${SCREEN},find-perf`, async (page) => {
    await query(page).click();
    await page.keyboard.type("resize");
    await pause(page, 400);
    const shown = await page.evaluate(
      (panel) =>
        new Promise((resolve) => {
          const field = document.querySelector(`${panel} [data-find-query]`);
          const start = performance.now();
          const look = () => {
            if (
              document.querySelector(
                `${panel} [data-find-results] [data-row-key]`,
              )
            )
              resolve(performance.now() - start);
            else requestAnimationFrame(look);
          };
          field?.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
          );
          requestAnimationFrame(look);
        }),
      PANEL,
    );
    await page
      .locator(`${PANEL} [data-find-fold]`)
      .waitFor({ timeout: 10_000 });
    await pause(page, 600);
    const frames = await page.evaluate(
      (panel) =>
        new Promise((resolve) => {
          const list = document.querySelector(
            `${panel} [data-find-results] [role="tree"]`,
          );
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
    if (shown > 100)
      throw new Error(`the first batch took ${Math.round(shown)} ms`);
    if (p95 > 1000 / 60 + 2)
      throw new Error(`scrolling 20,000 lines: p95 frame ${p95.toFixed(1)} ms`);
  }),

  // Problems and References in the Files panel, from the mock's Rust server.
  problems: mock(FILE, async (page) => {
    await page
      .locator("[data-file-tab] .cm-content")
      .first()
      .waitFor({ timeout: 15_000 });
    await pause(page, 800);
    await page.keyboard.press("Control+Shift+KeyM");
    await page
      .locator(`${PANEL} [data-problems] [data-problem]`)
      .first()
      .waitFor({ timeout: 10_000 });
    await pause(page, 500);
  }),
  references: mock(FILE, async (page) => {
    await pause(page, 800);
    await caretOn(page, "pub fn size_for", "size_for");
    await page.keyboard.press("Shift+F12");
    await page
      .locator(`${PANEL} [data-references] [data-reference]`)
      .first()
      .waitFor({ timeout: 10_000 });
    await pause(page, 600);
  }),

  "lsp-prompt": mock("demo,lsp-prompt", (page) => pause(page, 700)),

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
  ...Object.fromEntries(
    [
      ["markdown", "guide.md"],
      ["image", "chart.png"],
      ["svg", "logo.svg"],
      ["json", "package.json"],
      ["csv", "files.csv"],
      ["log", "server.log"],
      ["hex", "tool.bin"],
    ].map(([name, file]) => [
      `preview-${name}`,
      mock("demo,previews,open:m1", async (page) => {
        await pause(page, 900);
        const span = page
          .locator("[data-path-link]")
          .filter({ hasText: `docs/previews/${file}` })
          .last();
        await span.scrollIntoViewIfNeeded();
        await span.click();
        // Data opens in Edit; its tree is a chip away.
        if (name === "json")
          await page.getByRole("tab", { name: "Preview" }).click();
        // A viewer is a chunk of its own: the first one may still be loading.
        await page
          .locator(
            '[data-file-preview] [data-image-viewer], [data-file-preview] [data-json-viewer="ok"], [data-file-preview] [data-table-viewer], [data-file-preview] [data-lines-viewer], [data-file-preview] [data-hex-viewer], [data-file-preview] [data-markdown-viewer]',
          )
          .first()
          .waitFor({ timeout: 15000 });
        await pause(page, 1500);
        if (name === "json") {
          const toggles = page.locator(
            '[data-json-viewer] [role="treeitem"] button',
          );
          if ((await toggles.count()) > 2) await toggles.nth(2).click();
          await pause(page, 400);
        }
        if (name === "hex") {
          await page.locator("[data-hex-viewer] button").nth(20).click();
          await pause(page, 300);
        }
      }),
    ]),
  ),

  // W5-05 on the dev mocks: one viewer per family, opened from a code span in the answer. The
  // YAML tree opens from the path menu.
  ...Object.fromEntries(
    [
      ["sheet", "budget.xlsx", '[data-data-viewer="ok"] [role="gridcell"]'],
      ["sqlite", "people.sqlite", '[data-data-viewer="ok"] [role="gridcell"]'],
      [
        "parquet",
        "events.parquet",
        '[data-data-viewer="ok"] [role="gridcell"]',
      ],
      ["archive", "source.zip", "[data-archive-entry]"],
      ["docx", "plan.docx", '[data-document-viewer="ok"]'],
      ["pptx", "review.pptx", "[data-slide]"],
      ["old-office", "old.doc", "[data-office-viewer]"],
      ["locked", "locked.docx", '[data-preview-problem="encrypted"]'],
      ["epub", "book.epub", "[data-epub-chapter]"],
      ["notebook", "weekly.ipynb", '[data-notebook-viewer="ok"]'],
      [
        "font",
        "sans.ttf",
        '[data-font-viewer]:not([data-font-viewer="loading"])',
      ],
      ["picture", "scan.tiff", '[data-image-viewer="picture"]'],
      ["tree", "ci.yaml", '[data-json-viewer="ok"]'],
    ].map(([name, file, wait]) => [
      `preview-${name}`,
      mock("demo,previews,open:m1", async (page) => {
        await pause(page, 900);
        const span = await findInChat(
          page,
          page
            .locator("[data-path-link]")
            .filter({ hasText: `docs/previews/${file}` }),
        );
        await span.click();
        // It opens in Edit.
        if (name === "tree")
          await page.getByRole("tab", { name: "Preview" }).click();
        await page.locator(wait).first().waitFor({ timeout: 15000 });
        await pause(page, 900);
        if (name === "archive") {
          await page.locator('[data-archive-entry="src/main.rs"]').click();
          await page
            .locator('[data-archive-entry-view="text"]')
            .waitFor({ timeout: 5000 });
        }
        if (name === "parquet") {
          // The middle of two million rows.
          await page
            .locator('[data-data-viewer] [role="grid"]')
            .evaluate((el) => {
              el.scrollTop = el.scrollHeight / 2;
            });
        }
        await pause(page, 900);
      }),
    ]),
  ),
};
