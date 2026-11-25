// Scenes of Settings (docs/design/redesign/accounts-settings.md 2.1-2.4, 2.9): its window, General,
// Appearance, Keyboard and About as the reference draws them, every state of their rows, and a walk
// with the keyboard. The sections of other areas are in their own files.

import { mock, openSettings, pause, ref } from "./lib.mjs";

// ---- What the window measures, as the reference does ----

const WINDOW = {
  "settings-window": { w: 1040, h: 720, radius: 14 },
  "settings-nav-row": { w: 195, h: 30, radius: 6, pad: "0px 10px" },
  "the settings menu": { at: "[data-settings] > div:first-child", w: 216 },
  "the close button": {
    at: '[data-settings] button[aria-label^="Close"]',
    w: 30,
    h: 30,
    radius: 6,
  },
};
const ROWS = {
  "setting-switch": { w: 34, h: 20 },
  "a settings card": {
    at: "[data-settings-page] [data-card]",
    w: 754,
    radius: 8,
  },
  "a settings label": {
    at: "[data-settings-page] section > :first-child",
    h: 20,
    lines: true,
  },
};

const TILES = {
  "a tile": {
    at: '[data-setting-row="theme"] [role="radio"]',
    h: 140,
    radius: 8,
  },
};

/** The page of a section in the open window. */
const page_ = "[data-settings-page]";
/** As after a click: the focus has no ring. */
const byPointer = async (page) => {
  await page.locator(`${page_} h3`).click();
  await pause(page, 150);
};

/** Throws unless the window looks as `what` says. */
const expectThat = async (page, what, check, arg) => {
  const said = await page.evaluate(check, arg);
  if (said !== true) throw new Error(`${what}: ${said}`);
};
const isOpen = (page) => page.locator("[data-settings]").count();
const focusedText = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return (
      el?.getAttribute("aria-label") ||
      el?.textContent?.trim() ||
      el?.tagName ||
      ""
    );
  });

/** A scene over a section of the reference's window. */
const at = (section, flags = "", run = async () => {}) =>
  mock(
    `ref,open:working,tabs:git=atlas+chat,panel:agents,settings:${section}${flags}`,
    async (page, tools) => {
      await page.locator(page_).waitFor();
      await pause(page, 400);
      await run(page, tools);
    },
  );

/** Both themes of a state. */
const both = (name, section, flags = "", run) => ({
  [name]: at(section, flags, run),
  [`${name}-light`]: at(section, `${flags},theme:light`, run),
});

/** Every state of one look at 900 x 560: nothing scrolls sideways. */
const narrow = (section) =>
  mock(`ref,open:working,settings:${section},narrow`, async (page) => {
    await page.locator(page_).waitFor();
    await pause(page, 300);
    await expectThat(page, "nothing scrolls sideways", () => {
      const wide = [...document.querySelectorAll("[data-settings] *")].filter(
        (el) =>
          el.scrollWidth > el.clientWidth + 1 &&
          ["auto", "scroll"].includes(getComputedStyle(el).overflowX) &&
          el.clientWidth > 0,
      );
      const window_ = document
        .querySelector("[data-settings]")
        .getBoundingClientRect();
      if (window_.right > innerWidth || window_.bottom > innerHeight)
        return "the window does not fit";
      return wide.length === 0 || `${wide.length} elements scroll sideways`;
    });
  });

const record = async (page, row) => {
  await page.locator(`[data-setting-row="key-${row}"] button`).last().click();
  await pause(page, 150);
};

export const scenes = {
  // The reference.
  ...ref("set", { run: byPointer, sizes: { ...WINDOW, ...ROWS } }),
  ...ref("slook", { run: byPointer, sizes: { ...WINDOW, ...TILES } }),
  ...ref("skeys", {
    run: byPointer,
    sizes: { ...WINDOW, "a settings card": ROWS["a settings card"] },
  }),
  // A build that can ask for a newer version has the drawn button.
  ...ref("sdata", {
    flags: "about-feed",
    run: byPointer,
    sizes: { ...WINDOW, "a settings card": ROWS["a settings card"] },
  }),

  // The window.
  ...both("settings-memory", "general", ",settings-memory"),
  "settings-general": at("general"),
  "settings-row": at("general=checklist", "", async (page) => {
    await expectThat(page, "the row has the focus", () => {
      const row = document.querySelector('[data-setting-row="checklist"]');
      if (!row?.contains(document.activeElement))
        return `it is on ${document.activeElement?.outerHTML.slice(0, 80)}`;
      return row.hasAttribute("data-lit") || "it is not lit";
    });
  }),
  ...Object.fromEntries(
    [
      "general",
      "appearance",
      "keyboard",
      "aiAccounts",
      "projects",
      "tools",
      "permissions",
      "editor",
      "browser",
      "about",
    ].map((section) => [`settings-narrow-${section}`, narrow(section)]),
  ),
  // The menu's keys, what closes the window, and where the focus goes.
  "settings-keys": mock("ref,open:working", async (page) => {
    await pause(page, 600);
    await page.locator("body").click({ position: { x: 600, y: 300 } });
    const before = await focusedText(page);
    // The element, not its words: a running agent's row counts its seconds.
    await page.evaluate(() =>
      document.activeElement?.setAttribute("data-focus-before", ""),
    );
    await openSettings(page);
    const tab = async () =>
      page.evaluate(() => document.activeElement?.getAttribute("data-section"));
    const keys = async (key, want) => {
      await page.keyboard.press(key);
      await pause(page, 120);
      const now = await tab();
      if (now !== want)
        throw new Error(`${key}: the menu is at ${now}, not at ${want}`);
      await expectThat(
        page,
        "the page follows the menu",
        (id) =>
          document
            .querySelector("#settings-page")
            ?.getAttribute("data-settings-section") === id,
        want,
      );
    };
    await keys("Home", "general");
    await keys("ArrowDown", "appearance");
    await keys("ArrowUp", "general");
    await keys("ArrowUp", "about");
    await keys("ArrowDown", "general");
    await keys("End", "about");
    await keys("Home", "general");
    await page.keyboard.press("Enter");
    await pause(page, 120);
    await expectThat(
      page,
      "Enter goes into the page",
      () =>
        document
          .querySelector("#settings-page")
          ?.contains(document.activeElement) ?? false,
    );
    // Nothing behind the window acts on keys.
    await page.keyboard.press("Control+KeyN");
    await pause(page, 150);
    if (!(await isOpen(page)))
      throw new Error("a key of the app acted behind the window");
    // Esc closes the select over it first.
    await page.locator('[data-setting-row="permissions"] button').click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await page.keyboard.press("Escape");
    await pause(page, 250);
    if (!(await isOpen(page)))
      throw new Error("Esc closed the window and not the menu");
    await page.keyboard.press("Escape");
    await pause(page, 250);
    if (await isOpen(page)) throw new Error("Esc does not close the window");
    const after = await focusedText(page);
    const back = await page.evaluate(
      () => document.activeElement?.hasAttribute("data-focus-before") ?? false,
    );
    if (!back)
      throw new Error(`the focus went to "${after}", not back to "${before}"`);
    // A click outside closes it, one inside does not; the last section is open the next time.
    await openSettings(page, "Keyboard");
    await page.locator("[data-settings] h3").click();
    if (!(await isOpen(page)))
      throw new Error("a click inside closed the window");
    await page.mouse.click(60, 880);
    await pause(page, 250);
    if (await isOpen(page))
      throw new Error("a click outside does not close the window");
    await openSettings(page);
    await page
      .getByRole("button", { name: /^Close/ })
      .last()
      .click();
    await pause(page, 250);
    if (await isOpen(page))
      throw new Error("the close button does not close the window");
    await openSettings(page);
    await expectThat(
      page,
      "the last section is open",
      () =>
        document
          .querySelector("#settings-page")
          ?.getAttribute("data-settings-section") === "keyboard",
    );
  }),

  // General.
  ...both("settings-refused", "general", ",settings-refused", async (page) => {
    await page
      .locator('[data-setting-row="checklist"] [role="switch"]')
      .click();
    await pause(page, 300);
    await expectThat(page, "it goes back and says why", () => {
      const row = document.querySelector('[data-setting-row="checklist"]');
      if (
        row?.querySelector('[role="switch"]')?.getAttribute("aria-checked") !==
        "true"
      )
        return "it did not go back";
      return (
        row.textContent.includes("Not saved: disk full") || row.textContent
      );
    });
  }),
  "settings-flag-missing": at("general", ",no-thinking-display"),
  "settings-modes": at("general", "", async (page) => {
    await page.locator('[data-setting-row="permissions"] button').click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await pause(page, 250);
  }),

  // Appearance.
  "settings-fonts": at("appearance", "", async (page) => {
    await page.locator('[data-setting-row="code-font"] button').click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await pause(page, 250);
  }),
  "settings-font-gone": at("appearance", ",font-gone"),
  "settings-look": at("appearance", "", async (page) => {
    // Each applies at once, with the arrows too.
    await page.getByRole("radio", { name: "Fog" }).click();
    await page.getByRole("radio", { name: "Large" }).click();
    await pause(page, 250);
    await expectThat(page, "the look applies", () => {
      const root = document.documentElement.dataset;
      return (
        (root.theme === "light" && root.textSize === "large") ||
        JSON.stringify(root)
      );
    });
    await page.keyboard.press("ArrowLeft");
    await pause(page, 150);
    await expectThat(
      page,
      "arrows apply",
      () => document.documentElement.dataset.textSize === "normal",
    );
  }),

  // Keyboard.
  ...both("settings-record", "keyboard", "", (page) => record(page, "search")),
  ...both("settings-conflict", "keyboard", "", async (page) => {
    await record(page, "search");
    await page.keyboard.press("Control+Backquote");
    await pause(page, 200);
    await expectThat(page, "it says who has the keys", () => {
      const text =
        document.querySelector('[data-setting-row="key-search"]')
          ?.textContent ?? "";
      return text.includes("Used by Terminal") || text;
    });
  }),
  "settings-keys-refused": at("keyboard", "", async (page) => {
    await record(page, "search");
    await page.keyboard.press("KeyQ");
    await pause(page, 150);
    await expectThat(page, "a bare key is refused", () => {
      const text =
        document.querySelector('[data-setting-row="key-search"]')
          ?.textContent ?? "";
      return text.includes("Needs Ctrl or Alt") || text;
    });
    await page.keyboard.press("Control+KeyC");
    await pause(page, 150);
    await expectThat(page, "a kept chord is refused", () => {
      const text =
        document.querySelector('[data-setting-row="key-search"]')
          ?.textContent ?? "";
      return text.includes("Windows keeps this one") || text;
    });
  }),
  // Recording, the keys that end it, a conflict replaced, cleared, and Reset with Undo.
  "settings-rebind": at("keyboard", "", async (page) => {
    const caps = (row) =>
      page.locator(`[data-setting-row="key-${row}"] kbd`).allTextContents();
    const is = async (row, want) => {
      const now = (await caps(row)).join(" ");
      if (now !== want) throw new Error(`${row} is "${now}", not "${want}"`);
    };
    await is("search", "Ctrl K");
    await record(page, "search");
    await page.keyboard.press("Escape");
    await pause(page, 150);
    if (!(await isOpen(page)))
      throw new Error("Esc of the recorder closed the window");
    await is("search", "Ctrl K");
    await record(page, "search");
    await page.keyboard.press("Control+Alt+KeyS");
    await pause(page, 200);
    await is("search", "Ctrl Alt S");
    await record(page, "terminal");
    await page.keyboard.press("Control+Alt+KeyS");
    await pause(page, 150);
    await is("terminal", "Ctrl `");
    await page.getByRole("button", { name: "Replace" }).click();
    await pause(page, 150);
    await is("terminal", "Ctrl Alt S");
    await is("search", "");
    await record(page, "terminal");
    await page.keyboard.press("Backspace");
    await pause(page, 150);
    await is("terminal", "");
    await page.getByRole("button", { name: "Reset" }).focus();
    await page.keyboard.press("Enter");
    await pause(page, 200);
    await is("search", "Ctrl K");
    await is("terminal", "Ctrl `");
    // Undo stands in the window and has the focus: the keyboard reaches it.
    const undo = await focusedText(page);
    if (undo !== "Undo")
      throw new Error(`after Reset the focus is on "${undo}"`);
    await page.keyboard.press("Enter");
    await pause(page, 200);
    await is("search", "");
    if (!(await isOpen(page))) throw new Error("Undo closed the window");
    const back = await focusedText(page);
    if (back !== "Reset")
      throw new Error(`after Undo the focus is on "${back}"`);
    await record(page, "git");
    await page.mouse.click(900, 170);
    await pause(page, 150);
    if (await page.locator("[data-recording]").count())
      throw new Error("a click elsewhere does not end the recording");
  }),

  // About.
  ...both(
    "settings-about-states",
    "about",
    ",about-old,cli-old,about-update",
    async (page) => {
      await page.getByRole("button", { name: "Check for updates" }).click();
      await page
        .getByRole("button", { name: "Open the download page" })
        .waitFor();
      await pause(page, 200);
    },
  ),
  "settings-about-missing": at(
    "about",
    ",about-missing,cli-missing,about-feed",
    async (page) => {
      await page.getByRole("button", { name: "Check for updates" }).click();
      await page.locator('[data-update="newest"]').waitFor();
      await pause(page, 200);
    },
  ),
  "settings-about-offline": at(
    "about",
    ",about-offline,about-failed",
    async (page) => {
      await page.getByRole("button", { name: "Check for updates" }).click();
      await page.locator('[data-update="noAnswer"]').waitFor();
      await pause(page, 200);
    },
  ),
  ...both(
    "settings-about-problems",
    "about",
    ",about-problems,about-folders",
    async (page) => {
      for (const folder of ["data", "logs", "licenses"])
        await page
          .locator(`[data-setting-row="folder-${folder}"] button`)
          .click();
      await pause(page, 300);
    },
  ),
  // Claude Code is new enough, but the launches cannot start it: why, and no "How to update".
  ...both(
    "settings-about-unusable",
    "about",
    ",about-unusable",
    async (page) => {
      await expectThat(page, "the row says why", () => {
        const row = document.querySelector(
          '[data-setting-row="program-claude"]',
        );
        const text = row?.textContent ?? "";
        if (row?.querySelector("button")) return "it offers a button";
        return text.includes("Not usable: could not read the version") || text;
      });
    },
  ),
  "settings-about-reading": at("about", ",settings-slow"),
  "settings-about-development": mock(
    "demo,about-problems,settings:about",
    (page) => pause(page, 700),
  ),
  "settings-link": at("about", ",about-missing", async (page) => {
    await page.locator('[data-setting-row="program-git"] button').click();
    await pause(page, 300);
    if (!(await isOpen(page)))
      throw new Error("the link dialog closed the window");
    await page.keyboard.press("Escape");
    await pause(page, 300);
    if (!(await isOpen(page)))
      throw new Error("Esc of the link dialog closed the window");
    await page.locator('[data-setting-row="program-git"] button').click();
    await pause(page, 300);
  }),
  "settings-licenses": at("about", "", async (page) => {
    await page.locator('[data-setting-row="folder-licenses"] button').click();
    await pause(page, 500);
    if (await isOpen(page))
      throw new Error("the window stays over the licences");
  }),

  // The pages of other areas, as they were, in the window.
  "settings-accounts": mock("demo", (page) =>
    openSettings(page, "AI accounts"),
  ),
  "settings-projects": mock("demo", (page) => openSettings(page, "Projects")),
  "settings-accounts-states": mock("accounts", (page) =>
    openSettings(page, "AI accounts"),
  ),
  "settings-account-menu": mock("accounts", async (page) => {
    await openSettings(page, "AI accounts");
    await page.getByRole("button", { name: "Actions for Work" }).click();
    await pause(page);
  }),
  "settings-account-signout": mock("accounts", async (page) => {
    await openSettings(page, "AI accounts");
    await page.getByRole("button", { name: "Actions for Work" }).click();
    await pause(page);
    await page.getByRole("menuitem", { name: /^Sign out/ }).click();
    await pause(page);
  }),
  "settings-account-edit": mock("accounts", async (page) => {
    await openSettings(page, "AI accounts");
    await page.getByRole("button", { name: "Actions for Work" }).click();
    await pause(page);
    await page.getByRole("menuitem", { name: /^Rename/ }).click();
    await pause(page);
  }),
  "settings-tools": mock("demo,library", (page) => openSettings(page, "Tools")),
  "settings-editor": mock("demo,lsp", (page) =>
    openSettings(page, "Editor and terminal"),
  ),
  "settings-lsp-download": mock("demo,lsp", async (page) => {
    await openSettings(page, "Editor and terminal");
    await page.getByRole("button", { name: "Download clangd" }).click();
    await pause(page, 700);
  }),
  "settings-lsp-notices": mock("demo,lsp", async (page) => {
    await openSettings(page, "Editor and terminal");
    await page.locator('[data-lsp-server="texlab"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
};
