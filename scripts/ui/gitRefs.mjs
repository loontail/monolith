// Scenes of the names at a commit of the Git graph: all of them whole under the pointer, over the
// lanes, the row as it was; the menu of a branch's pill; a worktree's pill, no chats beside it, and
// its menu, the branch's own as a submenu.

import { checked, openRefs, pause } from "./lib.mjs";

const TABS = "ref,open:working,tabs:git=atlas,git-worktree,column:changes";

const ready = async (page) => {
  await page.locator("[data-git-tab]").waitFor({ timeout: 10_000 });
  await page
    .locator("[data-git-rows] [data-git-row]")
    .nth(3)
    .waitFor({ timeout: 10_000 });
  await pause(page, 500);
};
/** The pill of a name in the rows (its whole name in `data-git-ref`). */
const pill = (page, full) =>
  page
    .locator(`[data-git-rows] [data-git-row] [data-git-ref="${full}"]`)
    .first();
/** The row a name stands in. */
const rowOf = (page, full) =>
  page
    .locator("[data-git-rows] [data-git-row]")
    .filter({ has: page.locator(`[data-git-ref="${full}"]`) });
/**
 * A right click on a name's pill: under the pointer the pill of several names, or of one that is cut,
 * is the list's, which stands over it.
 */
async function menuOn(page, full) {
  await pill(page, full).hover({ force: true });
  await pause(page, 200);
  const listed = page.locator(`[data-git-refs-all] [data-git-ref="${full}"]`);
  await ((await listed.count()) > 0 ? listed : pill(page, full)).click({
    button: "right",
  });
  await page.locator('[role="menu"]').waitFor();
  await pause(page, 300);
}
const items = (page) =>
  page
    .locator('[role="menu"] [role^="menuitem"]')
    .evaluateAll((all) => all.map((m) => m.textContent?.trim()));

export const scenes = {
  "git-refs-names": checked("git-refs-names", TABS, async (page) => {
    await ready(page);
    // A branch here and on origin at one commit: one pill, two names (a computer and a cloud); cut in
    // its column, it stands whole under the pointer, alone, in no panel.
    const row = rowOf(page, "refs/heads/task/usage-ring");
    const before = await row.locator("[data-git-subject]").boundingBox();
    await pill(page, "refs/heads/task/usage-ring").hover({ force: true });
    await pause(page, 300);
    const names = await page
      .locator("[data-git-refs-all] [data-git-ref]")
      .evaluateAll((all) =>
        all.map((p) => `${p.dataset.ref} ${p.textContent?.trim()} ${p.querySelector("[data-ref-places]")?.dataset.refPlaces}`),
      );
    console.log(`ui-snapshot: git-refs-names: ${JSON.stringify(names)}`);
    if (JSON.stringify(names) !== JSON.stringify(["local task/usage-ring local remote"]))
      throw new Error(`not the one pill of both: ${names}`);
    if ((await page.locator("[data-git-refs-all].shadow-pop").count()) > 0)
      throw new Error("one name in a panel");
    const after = await row.locator("[data-git-subject]").boundingBox();
    if (JSON.stringify(before) !== JSON.stringify(after))
      throw new Error("the row moved under the pointer");
    // The pointer leaves: they go.
    await page.mouse.move(5, 5);
    await pause(page, 200);
    if ((await page.locator("[data-git-refs-all]").count()) > 0)
      throw new Error("the names stay");
    await pill(page, "refs/heads/task/usage-ring").hover({ force: true });
    await pause(page, 300);
  }),
  // Fifty names at a commit near the foot of the rows: the list goes up, as high as the rows at most,
  // and scrolls in itself.
  "git-refs-names-many": checked(
    "git-refs-names-many",
    `${TABS},git-refs-many`,
    async (page) => {
      await ready(page);
      const rows = page.locator("[data-git-rows] [data-git-row]");
      const last = rows.nth((await rows.count()) - 9);
      await last.locator("[data-ref]").first().hover({ force: true });
      await pause(page, 300);
      const list = await page.locator("[data-git-refs-all]").boundingBox();
      const box = await page.locator("[data-git-rows]").boundingBox();
      console.log(
        `ui-snapshot: git-refs-names-many: ${JSON.stringify({ list, box })}`,
      );
      if (
        !list ||
        !box ||
        list.y < box.y ||
        list.y + list.height > box.y + box.height + 1
      )
        throw new Error("the list is not within the rows");
    },
  ),
  // A worktree whose branch has a tag at its commit and in which every chat works: in the column's
  // default width its pill keeps a few letters, all of it stays in the cell, and no chat is drawn
  // there, in the row or in the list under the pointer.
  "git-refs-crowd": checked(
    "git-refs-crowd",
    `${TABS},git-worktree-crowd`,
    async (page) => {
      await ready(page);
      const row = rowOf(page, "refs/heads/task/git-hunks");
      const cell = await row.locator("[data-git-refs-cell]").boundingBox();
      const parts = await row
        .locator("[data-git-refs-cell] [data-ref], [data-ref-more]")
        .evaluateAll((all) =>
          all.map((el) => {
            const box = el.getBoundingClientRect();
            const what = el.dataset.ref ?? "chip";
            return {
              what,
              left: box.left,
              right: box.right,
              width: box.width,
            };
          }),
        );
      console.log(`ui-snapshot: git-refs-crowd: ${JSON.stringify(parts)}`);
      const pill = parts.find((p) => p.what === "worktree");
      if (!cell || !pill || pill.width < 64) throw new Error(`the pill is ${pill?.width} px wide`);
      if (parts.some((p) => p.left < cell.x || p.right > cell.x + cell.width))
        throw new Error("the names do not stay in their cell");
      await row.locator("[data-ref]").first().hover({ force: true });
      await pause(page, 300);
      const chats = await page.locator("[data-git-rows] [data-git-chat]").count();
      if (chats > 0) throw new Error(`the graph has ${chats} chats`);
    },
  ),
  // HEAD's pill is drawn on its line's colour: the ellipsis of its cut name is in its words' colour,
  // not in the line's, where it would not show.
  "git-refs-head-cut": checked("git-refs-head-cut", TABS, async (page) => {
    await ready(page);
    await openRefs(page);
    await page.locator('[data-ref-row="local task/usage-ring"]').dblclick();
    const head = pill(page, "refs/heads/task/usage-ring");
    await head.locator("[data-cut]").waitFor({ timeout: 5000 });
    await pause(page, 300);
    const [words, ellipsis] = await head.evaluate((el) => [
      getComputedStyle(el).color,
      getComputedStyle(el.querySelector("[data-cut] .mark"), "::before").color,
    ]);
    console.log(`ui-snapshot: git-refs-head-cut: ${JSON.stringify({ words, ellipsis })}`);
    if (words !== ellipsis) throw new Error(`the ellipsis is ${ellipsis}, the words ${words}`);
  }),
  // In the smallest window a branch's menu of a right click in the refs (the head's Filters) stands
  // inside the window, moved up to fit; taller than the window, it scrolls to its last rows (Rename,
  // Copy name, Delete), which are not hidden under the window's edge.
  "git-refs-menu-narrow": checked("git-refs-menu-narrow", `${TABS},narrow`, async (page) => {
    await ready(page);
    await openRefs(page);
    await page.locator('[data-ref-row="local task/usage-ring"]').click({ button: "right" });
    const menu = page.locator('[role="menu"]');
    await menu.waitFor();
    await pause(page, 400);
    const fit = await menu.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const scroller = [el, ...el.querySelectorAll("*")].find((n) => n.scrollHeight > n.clientHeight + 1);
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
      return {
        inside: box.bottom <= innerHeight && box.top >= 0,
        scrolls: !scroller || ["auto", "scroll"].includes(getComputedStyle(scroller).overflowY),
      };
    });
    console.log(`ui-snapshot: git-refs-menu-narrow: ${JSON.stringify(fit)}`);
    if (!fit.inside || !fit.scrolls) throw new Error(`the menu is cut: ${JSON.stringify(fit)}`);
    await pause(page, 200);
    if (!(await page.getByRole("menuitem", { name: /^Delete/ }).isVisible())) throw new Error("no Delete in sight");
  }),
  "git-refs-menu": checked("git-refs-menu", TABS, async (page) => {
    await ready(page);
    await menuOn(page, "refs/heads/task/usage-ring");
    const local = await items(page);
    console.log(`ui-snapshot: git-refs-menu: ${JSON.stringify(local)}`);
    for (const want of [
      "Check out",
      "Merge task/usage-ring into main",
      "Rebase main onto task/usage-ring",
      "Delete",
    ])
      if (!local.includes(want)) throw new Error(`no ${want} in ${local}`);
  }),
  "git-refs-worktree": checked("git-refs-worktree", TABS, async (page) => {
    await ready(page);
    const row = rowOf(page, "refs/heads/task/git-hunks");
    const chats = await row.locator("[data-git-chat]").count();
    if (chats > 0) throw new Error(`${chats} chats beside the worktree`);
    await menuOn(page, "refs/heads/task/git-hunks");
    const menu = await items(page);
    console.log(`ui-snapshot: git-refs-worktree menu: ${JSON.stringify(menu)}`);
    // The worktree's rows and its branch's in one menu: nothing nested.
    for (const want of [
      "Open",
      "Merge task/git-hunks into main",
      "Rebase main onto task/git-hunks",
      "Rename",
      "Copy path",
      "Remove…",
    ])
      if (!menu.includes(want)) throw new Error(`no ${want} in ${menu}`);
    // Reset's modes are its own submenu, as in every commit's menu.
    const nested = await page.locator('[role="menu"] [aria-haspopup="menu"]:not(:has-text("Reset"))').count();
    if (nested > 0) throw new Error(`${nested} submenus in ${menu}`);
  }),
};
