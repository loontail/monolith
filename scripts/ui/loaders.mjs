// Loaders: one spinner in the middle of what it stands for, without words. Where nothing showed yet
// it comes after a moment; another thing asked for leaves what showed on screen for a shorter one
// (`GRACE_MS`), then what showed gives way, unseen where it stands, to the spinner, until the next is
// read; and what was shown before comes back at once. Over the mocks' `slow`, where the core answers
// every call 600 ms late, so the waits can be seen.
//
//   node scripts/ui-snapshot.mjs --launch=build --scenario=loaders:*

import { checked, findInChat, pause, same } from "./lib.mjs";

const GIT = "ref,open:working,tabs:git=atlas,slow,column:changes";
const CHAT = "ref,open:working,slow";
/** A file of atlas in its tab, over the slow core. */
const FILE = (path) =>
  `ref,open:working,tabs:git=atlas+file=atlas/${path},slow`;
/** The Files panel, whose searches answer after 2.5 s. */
const FILES = "ref,open:done,tabs:git=atlas+chat,panel:files,find-slow";

/** The loaders on screen: where each stands (its first data- name) and whether it says anything. */
const loaders = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-state-view="loading"]')]
      // A view that comes behind the one that shows (Handover) is not seen until it has something.
      .filter(
        (el) =>
          !el.closest('[inert], [data-handover-view="coming"]') &&
          el.getClientRects().length > 0,
      )
      .map((el) => {
        const own = [...el.attributes].find(
          (a) =>
            a.name.startsWith("data-") &&
            !["data-state-view", "data-loading"].includes(a.name),
        );
        const box = el.getBoundingClientRect();
        const spinner = el.querySelector(".spinner")?.getBoundingClientRect();
        return {
          at:
            own?.name ??
            el.parentElement?.closest("[data-panel], [data-tab-view]")
              ?.tagName ??
            "?",
          // What it shows: a screen reader's own words aside.
          words: [...el.querySelectorAll(".sr-only")]
            .reduce(
              (text, hidden) => text.replace(hidden.innerText, ""),
              el.innerText ?? "",
            )
            .trim(),
          // Its spinner's centre against its box's, px.
          off: spinner
            ? Math.round(
                Math.hypot(
                  spinner.x + spinner.width / 2 - (box.x + box.width / 2),
                  spinner.y + spinner.height / 2 - (box.y + box.height / 2),
                ),
              )
            : null,
        };
      }),
  );

/**
 * What a place keeps while the next is read: its own parts (laid out, seen or not), and the spinner
 * that stands in place of what showed.
 */
const kept = (page, place, part) =>
  page.evaluate(
    ([place, part]) => ({
      part: document.querySelectorAll(`${place} ${part}`).length,
      spinner:
        document.querySelectorAll(`${place} [data-steady-late]`).length > 0,
    }),
    [place, part],
  );

/** The loaders are spinners in place of what showed, each in the middle of its box, without words. */
const gaveWay = (loaders, count = 1) =>
  loaders.length === count &&
  loaders.every(
    (l) =>
      l.at === "data-steady-late" &&
      l.words === "" &&
      l.off !== null &&
      l.off <= 1,
  );

/** Waits until the Git tab lists its commits. */
const listed = (page) =>
  page
    .locator('[data-git-commits]:not([data-git-commits="0"])')
    .waitFor({ timeout: 20_000 });

export const scenes = {
  // A commit picked over the uncommitted changes: the right column turns to Commit details, whose
  // head says what comes and whose body has nothing to show yet, its one spinner in the middle. Another
  // commit picked there: the column keeps what it showed for a moment, then its spinner, until it is
  // read.
  "loaders:commit": checked("loaders:commit", GIT, async (page, { shot }) => {
    await listed(page);
    await pause(page, 1500);
    await page.locator('[data-git-rows] [role="option"]').nth(3).click();
    await pause(page, 400);
    const first = await loaders(page);
    same(
      "Commit details before its first read: one spinner in the middle, no words",
      first.every(
        (l) =>
          ["ASIDE", "data-steady-late"].includes(l.at) &&
          l.words === "" &&
          l.off !== null &&
          l.off <= 1,
      ) && first.length <= 1,
      true,
    );
    same(
      "its head says what comes",
      await page
        .locator('aside[data-panel="commit"] [data-git-column-head]')
        .count(),
      1,
    );
    await shot("loaders-commit-first");
    await pause(page, 1000);
    same(
      "the column once the commit is read",
      await kept(page, "[data-git-column]", "[data-git-details]"),
      {
        part: 1,
        spinner: false,
      },
    );
    await page.locator('[data-git-rows] [role="option"]').nth(5).click();
    await pause(page, 400);
    same(
      "loaders while another commit is read",
      gaveWay(await loaders(page)),
      true,
    );
    same(
      "the column while another commit is read",
      await kept(page, "[data-git-column]", "[data-git-details]"),
      {
        part: 1,
        spinner: true,
      },
    );
    await shot("loaders-commit-reading");
    await pause(page, 1000);
    // Picked again: at once.
    await page.locator('[data-git-rows] [role="option"]').nth(3).click();
    await pause(page, 250);
    same("the column of a commit read before", await loaders(page), []);
  }),

  // A file of a commit: the graph stays as it was for a moment, then gives way to a spinner, until the
  // diff is read, which then takes its place; back, the graph is where it was; again, at once.
  "loaders:diff": checked("loaders:diff", GIT, async (page, { shot }) => {
    await listed(page);
    // Short enough for the rows to scroll.
    await page.setViewportSize({ width: 1280, height: 600 });
    await pause(page, 1500);
    const rows = page.locator("[data-git-rows]");
    await rows.evaluate((el) => (el.scrollTop = 160));
    await pause(page, 300);
    const top = await rows.evaluate((el) => el.scrollTop);
    same("the rows scrolled", top > 0, true);
    await page.locator('[data-git-rows] [role="option"]').nth(9).click();
    await pause(page, 1200);
    const file = page
      .locator('aside[data-panel="commit"] [data-file-row]')
      .first();
    await file.click();
    await pause(page, 450);
    same("loaders while the diff is read", gaveWay(await loaders(page)), true);
    same(
      "the graph while the diff is read",
      {
        top: await rows.evaluate((el) => el.scrollTop),
        coming: await page.locator("[data-git-file-coming][inert]").count(),
        spinner: await page
          .locator(
            '[data-git-middle] > [data-steady="pending"] > [data-steady-late]',
          )
          .count(),
      },
      { top, coming: 1, spinner: 1 },
    );
    await shot("loaders-diff-reading");
    await pause(page, 1000);
    same(
      "the diff once it is read",
      {
        graph: await rows.count(),
        coming: await page.locator("[data-git-file-coming]").count(),
        diff: await page.locator("[data-git-diff-rows]").count(),
      },
      { graph: 0, coming: 0, diff: 1 },
    );
    // Esc in the right column goes to the file in the graph's place; there it goes back.
    await page.keyboard.press("Escape");
    await pause(page, 200);
    await page.keyboard.press("Escape");
    await pause(page, 300);
    same(
      "the graph back where it was",
      await rows.evaluate((el) => el.scrollTop),
      top,
    );
    await file.click();
    await pause(page, 250);
    same("a diff read before", await loaders(page), []);
    same("a diff read before: in the graph’s place", await rows.count(), 0);
  }),

  // Another file of the Changes window while a diff shows: that diff stays for a moment, then gives
  // way to a spinner under the other's header, until the other's is read; then the other at once.
  "loaders:diff-switch": checked(
    "loaders:diff-switch",
    GIT,
    async (page, { shot }) => {
      await listed(page);
      await pause(page, 1500);
      const rows = page.locator('[data-git-pane="tab"] [data-file-row]');
      await rows.first().click();
      await page.locator("[data-git-diff-rows]").waitFor({ timeout: 10_000 });
      const first = await page
        .locator("[data-git-file]")
        .getAttribute("data-git-file");
      await rows.nth(1).click();
      await pause(page, 400);
      same(
        "loaders while another diff is read",
        gaveWay(await loaders(page)),
        true,
      );
      same(
        "the file while another is read",
        {
          other:
            (await page
              .locator("[data-git-file]")
              .getAttribute("data-git-file")) !== first,
          diff: await page
            .locator("[data-git-diff]")
            .getAttribute("data-git-diff"),
        },
        { other: true, diff: first },
      );
      await shot("loaders-diff-switching");
      await pause(page, 1000);
      same(
        "the other file once it is read",
        (await page
          .locator("[data-git-file]")
          .getAttribute("data-git-file")) !== first,
        true,
      );
    },
  ),

  // Another repository: the one that shows stays, busy, for a moment, then gives way to a spinner in
  // the middle of the graph's island (whose frame stays) and of the Changes window, until the other's
  // state, names and first commits are read; then the other whole.
  "loaders:repository": checked(
    "loaders:repository",
    `${GIT},git-repos`,
    async (page, { shot }) => {
      await listed(page);
      await pause(page, 1500);
      const commits = await page
        .locator("[data-git-graph]")
        .getAttribute("data-git-commits");
      await page.locator("[data-git-toolbar]:visible [data-git-repository]").click();
      await pause(page, 300);
      await page
        .locator('[role="menuitemradio"][aria-checked="false"]')
        .first()
        .click();
      await pause(page, 400);
      same(
        "loaders while the repository is read",
        gaveWay(await loaders(page), 2),
        true,
      );
      same(
        "the repository while the other is read",
        {
          commits: await page
            .locator("[data-git-graph]")
            .getAttribute("data-git-commits"),
          busy: await page
            .locator('[data-git-tab] > [data-steady="pending"]')
            .count(),
          spinner: await page
            .locator("[data-git-graph-island] [data-steady-late]")
            .count(),
          spinners: await page
            .locator("[data-git-tab] [data-steady-late]")
            .count(),
          island: await page
            .locator("[data-git-graph-island]")
            .evaluate((el) => getComputedStyle(el).visibility),
        },
        { commits, busy: 1, spinner: 1, spinners: 1, island: "visible" },
      );
      await shot("loaders-repository-reading");
      await page
        .locator('[data-git-tab] > [data-steady="ready"]')
        .waitFor({ timeout: 10_000 });
      same("loaders once the other is read", await loaders(page), []);
    },
  ),

  // Another chat: its head names it at once; the chat that shows stays as it was, its Agents panel
  // too, for a moment, then each gives way to a spinner, until the other's stored events are read;
  // then the other whole, with what was typed meanwhile in its composer. A chat read before comes a
  // frame after the click, which paints first.
  "loaders:chat": checked(
    "loaders:chat",
    `${CHAT},panel:agents`,
    async (page, { shot }) => {
      const view = () =>
        page.locator("[data-chat-view]").getAttribute("data-chat-view");
      await page
        .locator('[data-chat-view="working"] [data-composer]')
        .waitFor({ timeout: 20_000 });
      await pause(page, 1500);
      // The frames from the one the other chat comes in: its rows, at its end.
      await page.evaluate(() => {
        const seen = [];
        window.__arrival = seen;
        const look = () => {
          const log = document.querySelector(
            '[data-chat-view="sketch"] [role="log"]',
          );
          if (log || seen.length > 0)
            seen.push({
              rows: log ? log.querySelectorAll("[data-key]").length > 0 : false,
              end: log
                ? Math.round(
                    log.scrollHeight - log.scrollTop - log.clientHeight,
                  ) <= 2
                : false,
            });
          if (seen.length < 4) requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
      await page.locator('[data-chat-row="sketch"]').click();
      // Typed at once, before the chat is there: it waits in its draft.
      await page.keyboard.type("next");
      // The chat that stays is held, laid out as it was, unseen past the moment under a spinner.
      await page.locator("[data-chat-held]").waitFor({ timeout: 5_000 });
      await pause(page, 350);
      same(
        "loaders while the chat is read",
        gaveWay(await loaders(page), 2),
        true,
      );
      same(
        "the chat and its panel while the other is read",
        {
          head: await page
            .locator("[data-chat-head]")
            .getAttribute("data-chat-head"),
          chat: await view(),
          seen: await page
            .locator("[data-chat-held]")
            .evaluate((el) => getComputedStyle(el).visibility),
          agents: await page
            .locator("[data-agents]")
            .getAttribute("data-agents"),
          spinner: await page
            .locator(
              '[data-chat-tab][data-steady="pending"] > [data-steady-late]',
            )
            .count(),
        },
        {
          head: "sketch",
          chat: "working",
          seen: "hidden",
          agents: "working",
          spinner: 1,
        },
      );
      await shot("loaders-chat-reading");
      await page
        .locator('[data-chat-view="sketch"]')
        .waitFor({ timeout: 10_000 });
      same(
        "the agents of the other",
        await page.locator("[data-agents]").getAttribute("data-agents"),
        "sketch",
      );
      await pause(page, 200);
      same(
        "the frames the other comes in",
        (await page.evaluate(() => window.__arrival)).filter(
          (f) => !f.rows || !f.end,
        ),
        [],
      );
      same(
        "what was typed meanwhile, the caret after it",
        await page.evaluate(() => {
          const box = document.querySelector(
            '[data-chat-view="sketch"] [data-composer] textarea',
          );
          return box
            ? [box.value, box === document.activeElement, box.selectionStart]
            : null;
        }),
        ["next", true, 4],
      );
      // Back: a frame after the click, which paints first; its rows in its first frame, at its end.
      await page.locator('[data-chat-row="working"]').click();
      const frames = await page.evaluate(
        () =>
          new Promise((done) => {
            const seen = [];
            const look = () => {
              const log = document.querySelector(
                '[data-chat-view] [role="log"]',
              );
              seen.push({
                chat: document
                  .querySelector("[data-chat-view]")
                  ?.getAttribute("data-chat-view"),
                rows: log
                  ? log.querySelectorAll("[data-key]").length > 0
                  : false,
                end: log
                  ? Math.round(
                      log.scrollHeight - log.scrollTop - log.clientHeight,
                    ) <= 2
                  : false,
              });
              if (seen.length < 6) requestAnimationFrame(look);
              else done(seen);
            };
            requestAnimationFrame(look);
          }),
      );
      const from = frames.findIndex((f) => f.chat === "working");
      same(
        "the frame a chat read before comes in",
        from >= 0 && from <= 2,
        true,
      );
      same(
        "the frames of a chat read before",
        frames
          .slice(from)
          .filter((f) => f.chat !== "working" || !f.rows || !f.end),
        [],
      );
    },
  ),

  // The Files panel opened again, and after another panel: its tree at once.
  "loaders:files-again": checked(
    "loaders:files-again",
    CHAT,
    async (page, { shot }) => {
      const button = (id) => page.locator(`[data-panel-button="${id}"]`);
      await button("files").waitFor({ timeout: 20_000 });
      await pause(page, 4000);
      await button("files").click();
      await page
        .locator("[data-files-panel] [data-tree-settled]")
        .waitFor({ timeout: 10_000 });
      await button("changes").click();
      await pause(page, 800);
      await button("files").click();
      // The first frame has the tree.
      const rows = await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() =>
              done(
                document.querySelectorAll("[data-files-panel] [data-file-row]")
                  .length,
              ),
            ),
          ),
      );
      same("rows in the first frame of the Files panel again", rows > 0, true);
      await shot("loaders-files-again");
    },
  ),

  // Another pill of a file: the body that shows stays for a moment, then gives way to a spinner,
  // until the next has read.
  "loaders:file-mode": checked(
    "loaders:file-mode",
    FILE("README.md"),
    async (page, { shot }) => {
      await page
        .locator('[data-file-preview="markdown"] article')
        .waitFor({ timeout: 20_000 });
      await page.getByRole("tab", { name: "Edit" }).click();
      await page
        .locator("[data-file-edit] .cm-content")
        .waitFor({ timeout: 10_000 });
      await pause(page, 800);
      await page.getByRole("tab", { name: "Preview" }).click();
      await pause(page, 400);
      same("loaders while Preview reads", gaveWay(await loaders(page)), true);
      same(
        "the tab while Preview reads",
        await kept(
          page,
          "[data-file-bodies]",
          '[data-handover-view="hidden"] .cm-content',
        ),
        { part: 1, spinner: true },
      );
      await shot("loaders-file-mode-reading");
      await page
        .locator('[data-file-bodies][data-handover="ready"]')
        .waitFor({ timeout: 10_000 });
      same(
        "the tab once Preview read",
        await kept(
          page,
          "[data-file-bodies]",
          "[data-markdown-viewer] article",
        ),
        {
          part: 1,
          spinner: false,
        },
      );
    },
  ),

  // Another entry of an archive: the entry that shows stays for a moment, then gives way to a spinner,
  // until the next is read.
  "loaders:archive-entry": checked(
    "loaders:archive-entry",
    "demo,previews,open:m1,slow",
    async (page, { shot }) => {
      await pause(page, 900);
      const link = page
        .locator("[data-path-link]")
        .filter({ hasText: "docs/previews/source.zip" });
      await (await findInChat(page, link)).click();
      await page
        .locator('[data-archive-entry="README.md"]')
        .waitFor({ timeout: 20_000 });
      await page.locator('[data-archive-entry="README.md"]').click();
      await page
        .locator('[data-archive-entry-view="markdown"]')
        .waitFor({ timeout: 10_000 });
      await pause(page, 600);
      await page.locator('[data-archive-entry="Cargo.toml"]').click();
      await pause(page, 400);
      same(
        "loaders while the entry is read",
        gaveWay(await loaders(page)),
        true,
      );
      same(
        "the entry while the next is read",
        await kept(
          page,
          "[data-archive-pane]",
          '[data-handover-view="hidden"] [data-archive-entry-view="markdown"]',
        ),
        { part: 1, spinner: true },
      );
      await shot("loaders-archive-entry-reading");
      await page
        .locator('[data-archive-pane][data-handover="ready"]')
        .waitFor({ timeout: 10_000 });
      same(
        "the entry once read",
        await kept(
          page,
          "[data-archive-pane]",
          '[data-archive-entry-view="text"]',
        ),
        {
          part: 1,
          spinner: false,
        },
      );
    },
  ),

  // Find in files: the tree stays as it is until the first results come, the field's own spinner
  // saying it searches, with no spinner of the panel's; the results of a search stay while the next
  // one runs.
  "loaders:find-again": checked(
    "loaders:find-again",
    FILES,
    async (page, { shot }) => {
      const query = page.locator("[data-files-panel] [data-find-query]");
      const found = page.locator(
        "[data-files-panel] [data-find-results] [data-find-file]",
      );
      await page
        .locator("[data-files-panel] [data-tree-settled]")
        .waitFor({ timeout: 20_000 });
      await query.click();
      // Words no file's name has: the results are the lines found alone, which take their time.
      await page.keyboard.type("unpack");
      await page.keyboard.press("Enter");
      await pause(page, 300);
      same("loaders while the first results come", await loaders(page), []);
      const tree = await kept(
        page,
        "[data-files-view]",
        '[data-handover-view="shown"] [data-file-row]',
      );
      same(
        "the tree while the first results come",
        tree.part > 0 && !tree.spinner,
        true,
      );
      same(
        "the field's spinner",
        await page.locator("[data-files-panel] [data-find-chips] [data-spinner]").count(),
        1,
      );
      await shot("loaders-find-first");
      await found.first().waitFor({ timeout: 10_000 });
      await pause(page, 600);
      const before = await found.count();
      await query.fill("archive");
      await page.keyboard.press("Enter");
      await pause(page, 300);
      same("loaders while the next results come", await loaders(page), []);
      same(
        "the results while the next come",
        (await found.count()) === before,
        true,
      );
      await shot("loaders-find-again");
    },
  ),
};
