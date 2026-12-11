// Scenes of Settings: its window, General,
// Appearance, Keyboard, Projects, Editor and terminal and About as the reference draws them, every
// state of their rows, and a walk with the keyboard. The sections of other areas are in their own
// files.

import { checked, mock, openSettings, pause, ref, same } from "./lib.mjs";

// ---- What the window measures, as the reference does ----

const WINDOW = {
  "settings-window": { w: 1040, h: 720, radius: 22 },
  // A side bar's row, 8 px in from the menu's sides as from the side bar's: what would end it ends
  // 8 px in.
  "settings-nav-row": { w: 200, h: 30, radius: 6, pad: "0px 8px 0px 10px" },
  "the settings menu": { at: "[data-settings] > div:first-child", w: 216 },
  // 10 px into the page island's 14: 4 round.
  "the close button": {
    at: '[data-settings] button[aria-label^="Close"]',
    w: 30,
    h: 30,
    radius: 4,
  },
};
const ROWS = {
  "setting-switch": { w: 34, h: 20 },
  "a settings card": {
    at: "[data-settings-page] [data-card]",
    w: 748,
    radius: 8,
  },
  "a settings label": {
    at: "[data-settings-page] section > :first-child",
    h: 20,
    lines: true,
  },
};

// The controls at a row's end are 24 high and 6 round: the last stands in the card's corner, as far
// from its edge as from the row's top and foot, 8 (as far in as the card is round); a switch, 20
// high, 10.
const CONTROL = {
  "a control at a row's end": {
    at: "[data-settings-page] [data-card] [data-row-control]:last-child",
    of: "[data-card]",
    h: 24,
    radius: 6,
    right: 8,
  },
};
const ENDS = {
  ...CONTROL,
  "a switch at a row's end": {
    at: "[data-settings-page] [data-card] [role=switch]:last-child",
    of: "[data-card]",
    right: 10,
  },
};

const TILES = {
  "a tile": {
    at: '[data-setting-row="theme"] [role="radio"]',
    h: 140,
    radius: 8,
  },
};

const LIST = {
  "master-list": { w: 224 },
  "master-row": { w: 203, h: 48, radius: 6 },
  "the row that adds": { at: "[data-master-add]", w: 203, h: 40, radius: 6 },
  "a card beside the list": {
    at: "[data-settings-page] [data-card]",
    w: 516,
    radius: 8,
  },
};
const LANGUAGES = {
  ...ROWS,
  "language-row": { w: 748 },
  // One line is 40 whatever ends it, 41 with the line over it.
  "a row with a switch": {
    at: '[data-language-row="rust"]',
    h: 40,
    lines: true,
  },
  "a row with a button": { at: '[data-language-row="python"]', h: 41 },
  "the shell": { at: '[data-setting-row="terminal-shell"]', h: 40 },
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

/** The text of what `selector` finds. */
const textOf = (page, selector) =>
  page.evaluate(
    (at) => document.querySelector(at)?.textContent?.trim() ?? "nothing",
    selector,
  );
/** Throws unless the text of `selector` has `want` in it. */
const says = async (page, selector, want) => {
  const text = await textOf(page, selector);
  if (!text.includes(want))
    throw new Error(`"${want}" is not in "${text.slice(0, 200)}"`);
};
const language = (id) => `[data-language-row="${id}"]`;
const pressIn = async (page, at, name) => {
  await page.locator(at).getByRole("button", { name }).click();
  await pause(page, 250);
};
const projectMenu = async (page, item) => {
  await page
    .locator("[data-detail-head]")
    .getByRole("button", { name: "More" })
    .click();
  await page.locator('[data-overlay="menu"]').waitFor();
  await pause(page, 200);
  if (!item) return;
  await page
    .locator('[data-overlay="menu"]')
    .getByRole("menuitem", { name: item })
    .click();
  await pause(page, 250);
};
/** One project of the list, by its name. */
const pickProject = async (page, name) => {
  await page
    .locator("[data-master]")
    .getByRole("tab", { name, exact: true })
    .click();
  await pause(page, 250);
};

/** Where the first and the last of an element's words are, px: [left, right]. */
const wordsOf = (page, selector) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const box = range.getBoundingClientRect();
      return [Math.round(box.left), Math.round(box.right)];
    });
/** An element's edges, px: [left, right]. */
const edgesOf = (page, selector) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const box = el.getBoundingClientRect();
      return [Math.round(box.left), Math.round(box.right)];
    });

export const scenes = {
  // Both ends of a head are even: a pencil at a picture's corner keeps the 8 px the picture keeps
  // from the name; a group's label starts at its card's edge and the words of its action end there.
  "settings-heads-even": checked(
    "settings-heads-even",
    "ref,open:working",
    async (page) => {
      await pause(page, 900);
      await openSettings(page, "AI accounts");
      await page.locator("[data-limits-check]").waitFor();
      for (const section of ["AI accounts", "Git profiles", "Projects"]) {
        if (section !== "AI accounts")
          await page
            .locator("[data-settings]")
            .getByRole("tab", { name: section, exact: true })
            .click();
        await page.locator("[data-detail-head] [data-mark-pen]").waitFor();
        await pause(page, 300);
        const [, pen] = await edgesOf(
          page,
          "[data-detail-head] [data-mark-pen]",
        );
        const [name] = await edgesOf(page, "[data-detail-head] h3");
        same(`${section}: from the pencil to the name`, name - pen, 8);
        if (section !== "AI accounts") continue;
        const group = '[data-settings-group="limits"]';
        const [cardLeft, cardRight] = await edgesOf(
          page,
          `${group} > [data-card]`,
        );
        const [label] = await wordsOf(page, `${group} > :first-child > *`);
        const [, action] = await wordsOf(page, "[data-limits-check]");
        same(
          "Limits: its label and its Check",
          [label - cardLeft, cardRight - action],
          [0, 0],
        );
      }
    },
  ),
  // Its cross has no tooltip: a cross that closes says so itself.
  "settings-close-plain": mock("ref,open:done", async (page) => {
    await pause(page, 900);
    await openSettings(page, "General");
    await page.getByRole("button", { name: "Close settings" }).hover();
    await pause(page, 700);
    const tip = page.locator('[role="tooltip"]');
    if ((await tip.count()) > 0)
      throw new Error(`the cross says ${await tip.innerText()}`);
  }),
  // The reference.
  ...ref("set", { run: byPointer, sizes: { ...WINDOW, ...ROWS, ...ENDS } }),
  ...ref("slook", { run: byPointer, sizes: { ...WINDOW, ...TILES } }),
  ...ref("skeys", {
    run: byPointer,
    sizes: {
      ...WINDOW,
      "a settings card": ROWS["a settings card"],
      ...CONTROL,
      // One height on every page: the title stands where every page has it.
      "the page head": { at: "[data-settings-page] [data-page-head]", h: 32 },
    },
  }),
  ...ref("sproj", {
    run: async (page) => {
      await page.locator('[data-project-trust="trusted"]').waitFor();
      await byPointer(page);
    },
    sizes: { ...WINDOW, ...LIST },
  }),
  ...ref("sedit", {
    run: async (page) => {
      await page.locator(language("go")).waitFor();
      await page
        .locator('[data-setting-row="terminal-shell"] button')
        .waitFor();
      await byPointer(page);
    },
    sizes: { ...WINDOW, ...LANGUAGES },
  }),
  // A build that checks for updates has the drawn button.
  ...ref("sdata", {
    flags: "update-feed",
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
      return row.hasAttribute("data-sought") || "it is not lit";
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
  // One dark theme: the tiles are Dusk, Fog and System (Fog chosen here), and nothing picks colours
  // for the dark one; Dusk applies with its own ground.
  "settings-themes": at("appearance", ",theme:light", async (page) => {
    await expectThat(page, "Dusk, Fog and System, Fog chosen", () => {
      const radios = [
        ...document.querySelectorAll(
          '[data-setting-row="theme"] [role="radio"]',
        ),
      ];
      const names = radios.map((r) => r.textContent.trim()).join(",");
      const chosen = radios.find(
        (r) => r.getAttribute("aria-checked") === "true",
      );
      const palette = document.querySelector('[data-setting-row="palette"]');
      return (
        (names === "Dusk,Fog,System" &&
          chosen?.textContent.trim() === "Fog" &&
          palette === null) ||
        `${names}; ${chosen?.textContent}; ${palette ? "a palette row" : ""}`
      );
    });
    await page.getByRole("radio", { name: "Dusk" }).click();
    await pause(page, 250);
    await expectThat(
      page,
      "Dusk applies",
      () =>
        (document.documentElement.dataset.theme === "dark" &&
          document.documentElement.dataset.palette === undefined &&
          getComputedStyle(document.documentElement)
            .getPropertyValue("--ground")
            .trim() === "#1b1917") ||
        JSON.stringify(document.documentElement.dataset),
    );
  }),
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
  // Why the keys pressed are refused, the keys it names as caps (settings-keys-modifier).
  "settings-keys-refused": at("keyboard", "", async (page, { shot }) => {
    await record(page, "search");
    await page.keyboard.press("KeyQ");
    await pause(page, 150);
    await expectThat(page, "a bare key is refused", () => {
      const row = document.querySelector('[data-setting-row="key-search"]');
      const text = row?.textContent ?? "";
      const caps = [
        ...(row?.querySelectorAll('[data-keys-tone="inherit"] kbd') ?? []),
      ];
      return (
        (text.includes("Needs Ctrl or Alt") &&
          caps.map((cap) => cap.textContent).join(" ") === "Ctrl Alt") ||
        text
      );
    });
    await shot("settings-keys-modifier");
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
    // While Search has them, the keys pressed stand in the row as caps: Replace takes them.
    await is("terminal", "Ctrl Alt S");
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
    ",about-old,cli-old,update-available",
    async (page) => {
      // About's own button (the side bar's update notice has one too).
      await page
        .locator(page_)
        .getByRole("button", { name: "Restart to update" })
        .waitFor();
      await pause(page, 200);
      // The mark stands on the page's edge, under its title's start, its box the slab's own.
      const off = await page.locator("[data-about-head]").evaluate((head) => {
        const drawn = [...head.querySelector("svg").querySelectorAll("polygon")];
        const left = Math.min(...drawn.map((p) => p.getBoundingClientRect().left));
        return Math.round(left - head.getBoundingClientRect().left);
      });
      if (off !== 0) throw new Error(`About's mark stands ${off} px in from the page's edge`);
    },
  ),
  "settings-about-missing": at(
    "about",
    ",about-missing,cli-missing,update-feed",
    async (page) => {
      await page.getByRole("button", { name: "Check for updates" }).click();
      await page.locator('[data-update="newest"]').waitFor();
      await pause(page, 200);
    },
  ),
  "settings-about-offline": at(
    "about",
    ",update-offline,about-failed",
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

  // Projects.
  ...both("settings-project-menu", "projects", "", (page) => projectMenu(page)),
  // A ghost button the pointer leaves goes back as anywhere else: the page paints only the row it
  // was opened at (`data-sought`) with the chosen tone, never that button.
  ...both("settings-ghost-left", "projects", "", async (page) => {
    const more = page
      .locator("[data-detail-head]")
      .getByRole("button", { name: "More" });
    const b = await more.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 3 });
    await pause(page, 300);
    await more.evaluate((el) => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--selected)";
      el.parentElement.append(probe);
      const chosen = getComputedStyle(probe).backgroundColor;
      probe.remove();
      window.__left = { chosen, seen: [], lit: getComputedStyle(el).backgroundColor };
      const start = performance.now();
      const look = () => {
        window.__left.seen.push(getComputedStyle(el).backgroundColor);
        if (performance.now() - start < 450) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height + 160, { steps: 2 });
    await pause(page, 600);
    await expectThat(page, "the button left fades as anywhere", () => {
      const { chosen, seen, lit } = window.__left;
      if (seen[0] !== lit) return "the pointer did not light it";
      const flashed = seen.filter((tone) => tone === chosen).length;
      return flashed === 0 || `${flashed} of ${seen.length} frames paint the chosen tone ${chosen}`;
    });
  }),
  ...both(
    "settings-project-missing",
    "projects",
    ",proj-missing",
    async (page) => {
      await page.locator("[data-project-missing]").waitFor();
      await expectThat(
        page,
        "the rest waits for the folder",
        () => document.querySelector('[data-settings-group="trust"]') === null,
      );
    },
  ),
  "settings-project-locate": at("projects", ",proj-missing", async (page) => {
    await pressIn(page, "[data-project-missing]", "Locate");
    await page.locator('[data-project-trust="untrusted"]').waitFor();
    await says(page, "[data-detail-head]", "C:\\src\\picked");
    if (await page.locator("[data-project-missing]").count())
      throw new Error("it is still said to be missing");
  }),
  ...both(
    "settings-project-refused",
    "projects",
    ",proj-missing,proj-refused",
    async (page) => {
      await pressIn(page, "[data-project-missing]", "Locate");
      await says(
        page,
        "[data-project-missing]",
        "Not located: Access is denied.",
      );
    },
  ),
  ...both("settings-project-folders", "projects", ",proj-folders", (page) =>
    page.locator('[data-settings-group="folders"]').waitFor(),
  ),
  "settings-project-folder-add": at("projects", "", async (page) => {
    await projectMenu(page, "Add folder");
    const added = page.locator('[data-project-folder="C:\\\\src\\\\picked"]');
    await added.waitFor();
    await pause(page, 200);
    await added.getByRole("button").click();
    await pause(page, 250);
    if (await page.locator('[data-settings-group="folders"]').count())
      throw new Error("the card stays without a folder");
  }),
  "settings-project-folder-refused": at(
    "projects",
    ",proj-folders,proj-refused",
    async (page) => {
      await page
        .locator("[data-project-folder]")
        .first()
        .getByRole("button")
        .click();
      await pause(page, 250);
      await says(
        page,
        "[data-project-folder]",
        "Not removed: Access is denied.",
      );
      await page.getByRole("button", { name: "Add folder" }).click();
      await pause(page, 250);
      await says(
        page,
        '[data-settings-group="folders"]',
        "Not added: Access is denied.",
      );
    },
  ),
  ...both("settings-project-untrusted", "projects", ",proj-untrusted", (page) =>
    page.locator('[data-project-trust="untrusted"]').waitFor(),
  ),
  ...both(
    "settings-project-changed",
    "projects",
    ",proj-untrusted,trust-changed",
    (page) => page.locator('[data-project-trust="changed"]').waitFor(),
  ),
  ...both("settings-project-blocked", "projects", ",trust-blocking", (page) =>
    page.locator('[data-project-trust="blocked"]').waitFor(),
  ),
  "settings-project-trust-slow": at("projects", ",proj-slow"),
  "settings-project-trust-unread": at(
    "projects",
    ",proj-unread",
    async (page) => {
      await says(page, '[data-setting-row="trust"]', "Trust could not be read");
      await pressIn(page, '[data-setting-row="trust"]', "Try again");
      await page.locator('[data-project-trust="trusted"]').waitFor();
    },
  ),
  // Review, Stop trusting, and trust again: the window stays, the row follows.
  "settings-project-review": at("projects", "", async (page) => {
    const row = '[data-setting-row="trust"]';
    await pressIn(page, row, "Review");
    await page.locator("[data-trust-revoke]").waitFor();
    await pause(page, 300);
  }),
  "settings-project-trust": at("projects", "", async (page) => {
    const row = '[data-setting-row="trust"]';
    await pressIn(page, row, "Review");
    await page.locator("[data-trust-revoke]").waitFor();
    await page.keyboard.press("Escape");
    await pause(page, 300);
    if (!(await isOpen(page)))
      throw new Error("Esc of the trust dialog closed the window");
    await says(page, row, "Trusted");
    await pressIn(page, row, "Review");
    await page.locator("[data-trust-revoke]").click();
    await page.locator('[data-project-trust="untrusted"]').waitFor();
    await pressIn(page, row, "Review");
    await page.getByRole("button", { name: "Trust", exact: true }).click();
    await page.locator('[data-project-trust="trusted"]').waitFor();
    if (!(await isOpen(page)))
      throw new Error("the trust dialog closed the window");
  }),
  // A project's icon at the pencil on its mark: the icon editor's Letters with what its name suggests
  // (settings-project-look-1-letters.png); its menu's Change icon… opens the same; Escape leaves the
  // look as it was.
  ...both(
    "settings-project-look",
    "projects",
    "",
    async (page, { shot } = {}) => {
      await page.locator("[data-project-icon] [data-mark-pen]").click();
      const editor = page.locator('[data-icon-editor="project"]');
      await editor.waitFor();
      await editor
        .locator("[data-sign-tabs] [role=radio]", { hasText: "Letters" })
        .click();
      await editor.locator("[data-letters-suggestion]").first().click();
      await pause(page, 400);
      await shot?.("settings-project-look-1-letters");
      await page.keyboard.press("Escape");
      await editor.waitFor({ state: "detached" });
      if (!(await isOpen(page)))
        throw new Error("Escape of the editor closed the window");
      await projectMenu(page, "Change icon…");
      await editor.waitFor();
      await pause(page, 300);
    },
  ),
  // Renaming stays in Settings: by the menu and by F2, saved, refused and given up.
  "settings-project-rename": at("projects", "", async (page) => {
    await projectMenu(page, "Rename");
    const field = page.locator("[data-detail-head] input");
    await field.fill("atlas core");
    await field.press("Enter");
    await pause(page, 250);
    if (!(await isOpen(page))) throw new Error("renaming closed the window");
    await says(page, "[data-detail-head]", "atlas core");
    await pickProject(page, "atlas core");
    await page.keyboard.press("F2");
    await field.waitFor();
    await field.fill("");
    await field.press("Enter");
    await says(page, "[data-detail-head]", "Enter a name");
    await field.press("Escape");
    await pause(page, 150);
    if (!(await isOpen(page)))
      throw new Error("Esc of the name closed the window");
    await says(page, "[data-detail-head]", "atlas core");
  }),
  "settings-project-rename-refused": at(
    "projects",
    ",proj-refused",
    async (page) => {
      await projectMenu(page, "Rename");
      const field = page.locator("[data-detail-head] input");
      await field.fill("atlas core");
      await field.press("Enter");
      await pause(page, 250);
      await says(page, "[data-detail-head]", "disk full");
    },
  ),
  ...both("settings-project-remove", "projects", ",proj-idle", async (page) => {
    await pickProject(page, "loontail-launcher");
    await projectMenu(page, "Remove");
    await page.locator("[data-remove-project]").waitFor();
    await pause(page, 300);
    await expectThat(
      page,
      "Cancel has the focus",
      () => document.activeElement?.textContent?.trim() === "Cancel",
    );
  }),
  ...both("settings-project-running", "projects", "", async (page) => {
    await projectMenu(page, "Remove");
    await says(page, "[data-remove-project]", "running");
    await pause(page, 300);
    if (
      await page
        .locator("[data-remove-project]")
        .getByRole("button", { name: "Remove" })
        .count()
    )
      throw new Error("a project with a chat that works can be removed");
  }),
  "settings-project-remove-refused": at(
    "projects",
    ",proj-idle,proj-refused",
    async (page) => {
      await pickProject(page, "loontail-launcher");
      await projectMenu(page, "Remove");
      await pressIn(page, "[data-remove-project]", "Remove");
      await page.getByRole("button", { name: "Try again" }).waitFor();
      await says(page, "[data-remove-project]", "Access is denied.");
    },
  ),
  "settings-project-removed": at("projects", ",proj-idle", async (page) => {
    await pickProject(page, "loontail-launcher");
    await projectMenu(page, "Remove");
    await pressIn(page, "[data-remove-project]", "Remove");
    await page.locator("[data-remove-project]").waitFor({ state: "detached" });
    if (!(await isOpen(page))) throw new Error("the removal closed the window");
    const names = await page
      .locator("[data-master] [role=tab]")
      .allTextContents();
    if (names.some((name) => name.includes("loontail")))
      throw new Error(`it is still listed: ${names.join(", ")}`);
  }),
  "settings-project-add": at("projects", "", async (page) => {
    await page.locator("[data-master-add]").click();
    // The switcher's way: the new project's card, over the page.
    await page.locator("[data-added-project]").waitFor();
    await pause(page, 400);
    await says(page, "[data-added-project]", "picked");
    await pressIn(page, "[data-added-project]", "Later");
    await page.locator("[data-added-project]").waitFor({ state: "detached" });
    await says(page, "[data-detail-head]", "picked");
    // The same folder again: it is there, and chosen.
    await pickProject(page, "atlas");
    await page.locator("[data-master-add]").click();
    await pause(page, 400);
    await says(page, "[data-detail-head]", "picked");
    if (await page.locator("[data-notices] [role=status]").count())
      throw new Error("a notice says what the page shows");
  }),
  "settings-project-many": at("projects", ",proj-many", async (page) => {
    await page.locator("[data-master] [role=tab]").last().click();
    await pause(page, 250);
    await expectThat(page, "the list scrolls on its own", () => {
      const list = document.querySelector('[data-measure="master-list"]');
      return list.scrollHeight > list.clientHeight && list.scrollTop > 0;
    });
    // An island of its own beside the page's, as high, 8 px from the window's top and bottom
    // edges (under glass the window has no border: its rim is inside its box), the frame between
    // them (8 px, no line) the edge that moves it.
    await expectThat(page, "the list is an island beside the page's", () => {
      const box = (s) => document.querySelector(s).getBoundingClientRect();
      const win = box("[data-settings]");
      const list = box("[data-island-side]");
      const page = box("[data-settings] [data-island-view]");
      const edge = box('[data-pane-edge="settingsList"]');
      const near = (a, b) => Math.abs(a - b) < 1;
      return (
        (near(list.top, win.top + 8) &&
          near(list.bottom, win.bottom - 8) &&
          near(page.top, list.top) &&
          near(page.bottom, list.bottom) &&
          near(page.left - list.right, 8) &&
          near(edge.left, list.right) &&
          near(edge.right, page.left)) ||
        JSON.stringify({ win, list, page, edge })
      );
    });
  }),
  // A Mac's world has a Mac's paths: the accounts' folders, the projects' and the program's, with
  // no drive, AppData or .exe in what the pages say.
  ...Object.fromEntries(
    ["aiAccounts", "projects", "gitProfiles", "about"].map((section) => [
      `settings-mac-paths-${section}`,
      at(section, ",os-mac", async (page) => {
        await pause(page, 600);
        await expectThat(page, "a Mac's paths", () => {
          const words = document.querySelector("[data-settings]")?.innerText ?? "";
          const windows = words.match(/[A-Z]:\\|AppData|Program Files|\.exe\b/u);
          return windows ? `it says ${windows[0]}` : true;
        });
        if (section === "projects")
          same("atlas's folder", await page.locator("[data-detail-head]").innerText().then((t) => t.includes("/Users/<user>/src/atlas")), true);
      }),
    ]),
  ),
  "settings-project-many-narrow": mock(
    "ref,open:working,settings:projects,narrow,proj-many",
    async (page) => {
      await page.locator("[data-master-current]").click();
      await pause(page, 300);
    },
  ),
  "settings-projects-none": mock("empty,settings:projects", async (page) => {
    await page.locator("[data-projects-empty]").waitFor();
    await pause(page, 300);
    await page.locator("[data-projects-empty]").getByRole("button").click();
    await page.locator("[data-added-project]").waitFor();
    await pressIn(page, "[data-added-project]", "Later");
    await page.locator("[data-added-project]").waitFor({ state: "detached" });
    await says(page, "[data-detail-head]", "picked");
  }),
  "settings-projects-unread": mock(
    "demo,lists-locked,projects-locked,settings:projects",
    async (page) => {
      await page.locator('[data-row-state="failed"]').waitFor();
      await says(
        page,
        '[data-row-state="failed"]',
        "Projects could not be read",
      );
      await says(page, '[data-row-state="failed"]', "The database is locked");
      await pause(page, 300);
    },
  ),

  // Editor and terminal.
  ...both("settings-editor-found", "editor", ",lang-found", async (page) => {
    await says(page, language("rust"), "Found: rust-analyzer from rustup");
    await page.locator(`${language("rust")} [role="switch"]`).click();
    await pause(page, 200);
    await expectThat(
      page,
      "the click is the consent",
      (at) =>
        document
          .querySelector(`${at} [role="switch"]`)
          ?.getAttribute("aria-checked") === "true",
      language("rust"),
    );
  }),
  ...both(
    "settings-editor-states",
    "editor",
    ",lang-update,lang-off,lang-needs",
    async (page) => {
      await says(page, language("rust"), "2026-11-23 is available");
      await says(page, language("svelte"), "25 MB");
      await says(page, language("go"), "Needs Go 1.27 or newer");
    },
  ),
  ...both("settings-editor-install", "editor", "", async (page) => {
    await pressIn(page, language("python"), "Install");
    await page.locator("[data-install-dialog]").waitFor();
    await pause(page, 300);
  }),
  "settings-editor-install-go": at("editor", "", async (page) => {
    await pressIn(page, language("go"), "Install");
    await says(
      page,
      "[data-install-dialog]",
      "go install golang.org/x/tools/gopls@v0.24.0",
    );
  }),
  ...both(
    "settings-editor-installing",
    "editor",
    ",lang-installing",
    async (page) => {
      await pressIn(page, language("python"), "Install");
      await pressIn(page, "[data-install-dialog]", "Install");
      await page
        .locator(`${language("python")}[data-language-state="installing"]`)
        .waitFor();
      await pause(page, 900);
      await says(page, language("python"), "of 5.9 MB");
    },
  ),
  "settings-editor-installed": at("editor", "", async (page) => {
    await pressIn(page, language("python"), "Install");
    await pressIn(page, "[data-install-dialog]", "Install");
    await page
      .locator(`${language("python")} [role="switch"][aria-checked="true"]`)
      .waitFor();
    // It stays where it was pressed.
    const rows = await page.locator("[data-language-row]").allTextContents();
    if (rows.map((r) => r.trim()).indexOf("Python") !== 3)
      throw new Error(`the rows moved: ${rows.join(", ")}`);
  }),
  "settings-editor-cancel": at("editor", ",lang-installing", async (page) => {
    await pressIn(page, language("python"), "Install");
    await pressIn(page, "[data-install-dialog]", "Install");
    await pause(page, 500);
    await pressIn(page, language("python"), "Cancel");
    await page
      .locator(language("python"))
      .getByRole("button", { name: "Install" })
      .waitFor();
  }),
  ...both("settings-editor-failed", "editor", ",lang-failed", async (page) => {
    await pressIn(page, language("python"), "Install");
    await pressIn(page, "[data-install-dialog]", "Install");
    await page
      .locator(language("python"))
      .getByRole("button", { name: "Try again" })
      .waitFor();
    await says(
      page,
      language("python"),
      "the file does not match its pinned hash",
    );
    await pause(page, 200);
  }),
  "settings-editor-removed": at("editor", ",lang-off", async (page) => {
    await pressIn(page, language("svelte"), "Remove");
    await page
      .locator(language("svelte"))
      .getByRole("button", { name: "Install" })
      .waitFor();
  }),
  ...both(
    "settings-editor-refused",
    "editor",
    ",settings-refused",
    async (page) => {
      await page.locator(`${language("rust")} [role="switch"]`).click();
      await page
        .locator('[data-setting-row="autosave"] [role="switch"]')
        .click();
      await pause(page, 300);
      for (const at of [language("rust"), '[data-setting-row="autosave"]']) {
        await says(page, at, "Not saved: disk full");
        await expectThat(
          page,
          "it goes back",
          (row) =>
            document
              .querySelector(`${row} [role="switch"]`)
              ?.getAttribute("aria-checked") === "true",
          at,
        );
      }
    },
  ),
  "settings-editor-slow": at("editor", ",lang-slow"),
  "settings-editor-unread": at("editor", ",lang-unread", async (page) => {
    await says(
      page,
      '[data-settings-group="languages"]',
      "Languages could not be read",
    );
    await pause(page, 100);
  }),
  "settings-editor-unread-again": at("editor", ",lang-unread", async (page) => {
    await pressIn(page, '[data-settings-group="languages"]', "Try again");
    await page.locator(language("rust")).waitFor();
  }),
  "settings-editor-shells": at("editor", "", async (page) => {
    await page.locator('[data-setting-row="terminal-shell"] button').click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await pause(page, 250);
  }),
  ...both("settings-editor-shell-gone", "editor", ",shell-gone", (page) =>
    says(page, '[data-setting-row="terminal-shell"]', "Not found"),
  ),
  "settings-editor-row": at("editor=python", "", async (page) => {
    await expectThat(page, "the row has the focus", () => {
      const row = document.querySelector('[data-setting-row="python"]');
      return row?.contains(document.activeElement) ?? false;
    });
  }),
  // The list of the whole catalog.
  "settings-editor-all": mock("demo,lsp,settings:editor", (page) =>
    pause(page, 700),
  ),
  // A server that keeps ending, with a file of it open.
  "settings-editor-crashed": mock(
    "ref,open:working,tabs:file=atlas/crates/runtime/src/session.rs,lang-crashed",
    async (page) => {
      await page
        .locator('[data-file-strip="serverStopped"]')
        .waitFor({ timeout: 20_000 });
      await openSettings(page, "Editor and terminal");
      await says(page, language("rust"), "Stopped after 2 crashes");
      await pause(page, 200);
    },
  ),
  // Saved on demand only: an edited file stays unsaved, and closing its tab asks.
  "settings-editor-autosave-off": mock(
    "ref,open:working,tabs:file=atlas/crates/runtime/src/session.rs,settings:editor",
    async (page) => {
      await page
        .locator('[data-setting-row="autosave"] [role="switch"]')
        .click();
      await page.keyboard.press("Escape");
      await pause(page, 300);
      await page.locator(".cm-content").click();
      await page.keyboard.type("// kept");
      await pause(page, 1800);
      await page.keyboard.press("Control+KeyW");
      await page.getByText("Save your changes?").waitFor();
      await pause(page, 300);
    },
  ),

  // The pages of other areas, as they were, in the window.
  "settings-tools": mock("demo", (page) => openSettings(page, "Tools")),
};
