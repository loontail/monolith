// Scenes of the composer, its menus and lists, the dock, and New chat: the reference's New chat and
// the composer of its chats, the card and the rail of plates under it, each picker and its states
// (the effort and Ultracode under the models, in the one menu of the model plate), the `/` and `@`
// lists with and without matches, files, the queue, the context figure and its tooltip, Stop and
// "Stop now", the notices and the bars, narrow places.

import {
  attachImage,
  chatBox,
  checked,
  homeBox,
  mock,
  openModeMenu,
  pause,
  pickChip,
  ref,
  same,
  startFromHome,
  toggleUltracode,
  typeInComposer,
} from "./lib.mjs";
import { checkComposer } from "./sizes.mjs";

// ---- The reference ----

/** Send and Stop stand in the card's corner, 8 px into its 16: 8 round. */
const SEND = { send: { w: 32, h: 32, radius: 8 } };
/**
 * New chat (24.2 A): one card as wide as a chat's composer in the page's optical centre, 146 high
 * while empty: the task, and at its foot Attach and Send; 6 px under it the rail of plates, 28 high
 * (a hidden chat's composer is on the page too). Its head is a chat's, with the account alone; where
 * it starts is the first plate ("Starts in: main"), the project the side bar's switcher's.
 */
const IN_NEW = "[data-new-chat]";
const NEW = {
  "the New chat field": {
    at: `${IN_NEW} [data-measure="composer-field"]`,
    w: 700,
    h: 146,
    radius: 16,
  },
  "the New chat composer": {
    at: `${IN_NEW} [data-measure="composer"]`,
    w: 700,
    h: 179,
  },
  "the New chat rail": {
    at: `${IN_NEW} [data-measure="composer-rail"]`,
    w: 700,
    h: 28,
  },
  "the New chat Send": {
    at: `${IN_NEW} [data-send]`,
    w: 32,
    h: 32,
    radius: 8,
  },
  // Their words 10 from their start, their chevron 8 from their end: the end of a plate decided this
  // round, a pixel in from the 9 it was (the model plate 145.8 from 146.8).
  "start-plate": { h: 28, radius: 8, text: true, pad: "0px 8px 0px 10px" },
  "the model plate": {
    at: `${IN_NEW} [data-chip="model"]`,
    w: 145.8,
    h: 28,
    radius: 8,
    text: true,
  },
  "the mode plate": {
    at: `${IN_NEW} [data-chip="mode"]`,
    w: 83.8,
    h: 28,
    radius: 8,
    text: true,
  },
};
/**
 * A chat's composer of 700, one card as New chat's: its text of one line over Attach, Stop and Send,
 * 80 high; 6 px under it the rail of plates and the context, 28 high.
 */
const CHAT = {
  ...SEND,
  "composer-field": { w: 700, h: 80.25, radius: 16 },
  "composer-rail": { w: 700, h: 28 },
  composer: { w: 700, h: 113.25 },
};
const WORKING = { ...CHAT, stop: { w: 32, h: 32, radius: 8 } };

const NEW_CHAT = "ref,open:working,tabs:git=atlas+new=atlas,column:files";

/** The plate that has the keyboard's focus (`data-chip`), or what else has it. */
const focusedChip = (page) =>
  page.evaluate(
    () =>
      document.activeElement?.getAttribute("data-chip") ??
      document.activeElement?.tagName ??
      "nothing",
  );
/** A first message whose first line is longer than a title (cut at 80 characters). */
const FIRST_MESSAGE =
  "here I will write feedback about the app and in this same session you will fix everything I find, one item after another";
const FIRST_LINE = `${FIRST_MESSAGE.slice(0, 80)}…`;
const done = (flags = "") => `ref,open:done${flags ? `,${flags}` : ""}`;
const working = (flags = "") => `ref,open:working${flags ? `,${flags}` : ""}`;

/** Opens a plate's menu by the start of its name ("Model", "Permission mode", "Starts in"). */
const openChip = async (page, name) => {
  await page.getByRole("button", { name: new RegExp(`^${name}:`) }).click();
  await pause(page, 400);
};

/** New chat's account, picked in its header's menu. */
const pickDraftAccount = async (page, name) => {
  await page.locator("[data-draft-account]").click();
  await pause(page, 300);
  await page.getByRole("menuitemradio", { name }).click();
  await pause(page, 400);
};

/** The current level's ground, with any tint over it, while the focus is elsewhere. */
const restingLevel = (page) =>
  page.evaluate(() => {
    const at = document.querySelector(
      '[role="menu"][data-state="open"] [data-menu-segments] [aria-checked="true"]',
    );
    if (!at) return null;
    const look = getComputedStyle(at);
    return `${look.backgroundColor} ${look.backgroundImage}`;
  });

/**
 * The level the focus is at: its name, whether it is lit (a ground of its own; the current one, a
 * ground other than its `resting` one), and whether it has a ring.
 */
const litLevel = (page, resting = null) =>
  page.evaluate((rest) => {
    const at = document.activeElement;
    if (!(at instanceof HTMLElement) || !at.closest("[data-menu-segments]"))
      return { name: null };
    const look = getComputedStyle(at);
    const ground = `${look.backgroundColor} ${look.backgroundImage}`;
    const checked = at.getAttribute("aria-checked") === "true";
    return {
      name: at.textContent?.trim(),
      lit:
        at.hasAttribute("data-highlighted") &&
        (checked
          ? rest !== null && ground !== rest
          : look.backgroundColor !== "rgba(0, 0, 0, 0)"),
      ring: look.outlineStyle !== "none" && parseFloat(look.outlineWidth) > 0,
    };
  }, resting);

/** A chat beside a page: its composer is narrower than the window's half. */
const SPLIT = "ref,open:done,tabs:git=atlas+browser=localhost:5173,split";

/** A plate's words; its dots stand apart by the plate's gap. */
const plateWords = (text) =>
  text
    ?.replace(/\s*·\s*/gu, " · ")
    .replace(/\s+/gu, " ")
    .trim() ?? null;

/**
 * The composer on screen: its width, the room the rail under its card leaves the plates and the
 * context figure (the rail less its insets: what the plates' steps are measured against), what its
 * plates show and their tooltips say, and the plates whose words are cut.
 */
const narrowRow = (page) =>
  page.evaluate(() => {
    const seen = (at) =>
      [...document.querySelectorAll(at)].find((el) => el.offsetParent !== null);
    const words = (el) =>
      el?.textContent
        ?.replace(/\s*·\s*/gu, " · ")
        .replace(/\s+/gu, " ")
        .trim() ?? null;
    const model = seen('[data-chip="model"]');
    const row = seen("[data-composer-rail]");
    const look = getComputedStyle(row);
    const room =
      row.clientWidth -
      parseFloat(look.paddingLeft) -
      parseFloat(look.paddingRight);
    return {
      width: Math.round(
        seen('[data-measure="composer"]')?.getBoundingClientRect().width ?? 0,
      ),
      room: Math.round(room),
      model: words(model),
      modelTip: model?.getAttribute("data-tip") ?? null,
      context: words(seen("[data-context-meter]")),
      cut: [...row.querySelectorAll("[data-chip] .truncate")]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.closest("[data-chip]").dataset.chip),
    };
  });

/** What the tooltip on screen says, once it shows. */
/**
 * The model rows of a menu: each one's lines (its name with what stands after it, what it is for;
 * More models, one line), its height and its tooltip.
 */
const modelLines = (rows) =>
  rows.evaluateAll((all) =>
    all.map((r) => {
      const words = (el) => el.textContent?.replace(/\s+/gu, " ").trim() ?? "";
      const lines = r.querySelector(":scope > .grid");
      return {
        lines: lines ? [...lines.children].map(words) : [words(r)],
        height: Math.round(r.getBoundingClientRect().height),
        tip: r.getAttribute("data-tip"),
      };
    }),
  );

const tooltip = async (page) => {
  const tip = page.locator('[role="tooltip"][data-state="open"]');
  await tip.waitFor({ timeout: 3_000 });
  return (await tip.textContent())?.replace(/\s+/gu, " ").trim() ?? "";
};

/**
 * Where the open menu, Ultracode and the plate (`model`, `mode`) stand: these menus hang from their
 * plate, not from the composer.
 */
const menuBoxes = (page, within, chip = "model") =>
  page.evaluate(
    ([scope, name]) => {
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r
          ? { top: r.top, bottom: r.bottom, left: r.left }
          : { top: NaN, bottom: NaN, left: NaN };
      };
      const root = scope ? document.querySelector(scope) : document;
      const plate = [
        ...(root?.querySelectorAll(`[data-chip="${name}"]`) ?? []),
      ].find((el) => el.offsetParent);
      return {
        menu: box(document.querySelector('[role="menu"][data-state="open"]')),
        ultracode: box(
          document.querySelector(
            '[role="menu"][data-state="open"] [role="menuitemcheckbox"]',
          ),
        ),
        plate: box(plate),
      };
    },
    [within, chip],
  );

/**
 * Where a plate's menu stands: `over` or `under` the box it hangs from, 6 px from it, its left at
 * the box's; else how far it is from there. The box is the plate (the model's and the mode's menus),
 * or the `card` of the composer whose rail holds the plate (where New chat starts, as the `/` and `@`
 * lists' left is the card's).
 */
const besidePlate = ({ menu, plate, card = plate }) => {
  const near = (a, b) => Math.abs(a - b) <= 1.5;
  if (!near(menu.left, card.left))
    return `left ${Math.round(menu.left - card.left)} px off`;
  if (near(card.top - menu.bottom, 6)) return "over";
  if (near(menu.top - card.bottom, 6)) return "under";
  return `${Math.round(card.top - menu.bottom)} px over it`;
};

export const scenes = {
  ...ref("new", { sizes: NEW }),
  ...ref("work", { sizes: WORKING }),
  ...ref("limit", { sizes: CHAT }),

  // The pickers, each from its plate: over the plate, its left at the plate's, as a dropdown that
  // opens up, in a chat and in New chat. The model plate has the effort and Ultracode under the
  // models. A model is a row of two lines: its name, after it what it is ("Default") and what limits
  // it ("Uses credits", "up to High"), and under it what it is for, no tooltip saying it again. The
  // effort is named alone, and no line under its switch: each level's tooltip says what it does.
  // The modes have their signs.
  "composer-model-menu": checked(
    "composer-model-menu",
    done(),
    async (page) => {
      await openChip(page, "Model");
      same("the menu", besidePlate(await menuBoxes(page, "")), "over");
      const menu = page.locator('[role="menu"][data-state="open"]');
      same(
        "the width of the menu",
        Math.round((await menu.boundingBox())?.width ?? 0),
        390,
      );
      const rows = menu.locator('[data-menu-scroll] [role="menuitemradio"]');
      const said = await modelLines(rows);
      same(
        "the models",
        said.map(({ lines }) => lines),
        [
          [
            "Fable 5.2 Uses credits",
            "For the hardest, longest-running tasks · may use usage credits",
          ],
          ["Opus 5.5 Default", "Complex reasoning and long tasks"],
          ["Sonnet 5.5", "Everyday coding"],
          ["Haiku 5.5 up to High", "Quick, simple tasks"],
        ],
      );
      same(
        "the model rows are two lines",
        [...new Set(said.map(({ height }) => height))],
        [48],
      );
      same(
        "a model's tooltip",
        said.filter(({ tip }) => tip !== null).length,
        0,
      );
      same(
        "the effort's label",
        (
          await menu
            .getByText(/^Effort/u)
            .first()
            .textContent()
        )?.trim(),
        "Effort",
      );
      same(
        "a line under the switch",
        await menu.locator("[data-segments-hint]").count(),
        0,
      );
      same(
        "Ultracode",
        await menu
          .getByRole("menuitemcheckbox", { name: /^Ultracode/u })
          .count(),
        1,
      );
    },
  ),
  // A catalog as the CLI lists it, the earlier versions after the newest: the menu shows the newest
  // of each family, the others behind "More models", which picks nothing and leaves the menu open.
  // Opened, all 14 of them scroll inside the menu, which stays in the window; the keys go down the
  // models, More models, the effort and Ultracode.
  "composer-model-more": checked(
    "composer-model-more",
    done("many-models"),
    async (page, tools) => {
      await tools.resize(900, 560);
      await pause(page, 600);
      await openChip(page, "Model");
      const rows = page.locator(
        '[role="menu"][data-state="open"] [data-menu-scroll] [role="menuitemradio"]',
      );
      const names = async () =>
        (await modelLines(rows)).map(({ lines }) => lines[0]);
      same("the models", await names(), [
        "Fable 5.2 Uses credits",
        "Opus 5.5 Default",
        "Sonnet 5.5",
        "Haiku 5.5 up to High",
        "More models",
      ]);
      // From the picked model the keys go down to More models; Enter there shows the others.
      const focusedName = () =>
        page.evaluate(() => {
          const at = document.activeElement;
          const name = at?.querySelector(":scope > .grid > :first-child") ?? at;
          return name?.textContent?.replace(/\s+/gu, " ").trim();
        });
      for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
      await pause(page, 200);
      same("the keys are at", await focusedName(), "More models");
      await page.keyboard.press("Enter");
      await pause(page, 300);
      same("the models with the earlier ones", (await names()).length, 14);
      same("the keys are at", await focusedName(), "Fewer models");
      const plate = page.locator('[data-chip="model"]:visible');
      same(
        "nothing picked",
        (await plate.getAttribute("aria-label"))?.startsWith("Model: Opus 5.5"),
        true,
      );
      const { menu, ultracode } = await menuBoxes(page, "");
      const height = await page.evaluate(() => window.innerHeight);
      same(
        "the menu in the window",
        menu.top >= 0 && menu.bottom <= height,
        true,
      );
      same(
        "Ultracode is in the menu",
        ultracode.bottom <= menu.bottom + 0.5,
        true,
      );
      // Down the earlier versions, past the last of them into the switch, then Ultracode.
      for (let i = 0; i < 9; i++) await page.keyboard.press("ArrowDown");
      await pause(page, 200);
      same("the keys are at", await focusedName(), "Sonnet 4.6");
      await page.keyboard.press("ArrowDown");
      await pause(page, 200);
      same(
        "the keys are in the switch",
        await page.evaluate(
          () => document.activeElement?.closest("[data-menu-segments]") !== null,
        ),
        true,
      );
      await page.keyboard.press("ArrowDown");
      await pause(page, 200);
      same(
        "the keys are at",
        await page.evaluate(() => document.activeElement?.getAttribute("role")),
        "menuitemcheckbox",
      );
    },
  ),
  "composer-mode-menu": checked("composer-mode-menu", done(), async (page) => {
    await openChip(page, "Permission mode");
    same("the menu", besidePlate(await menuBoxes(page, "", "mode")), "over");
    const signs = await page
      .locator('[role="menu"][data-state="open"] [role="menuitemradio"]')
      .evaluateAll((rows) => rows.map((r) => r.querySelector("svg") !== null));
    same(
      "each mode has its sign",
      signs,
      signs.map(() => true),
    );
  }),
  "composer-effort-hint": checked(
    "composer-effort-hint",
    done(),
    async (page) => {
      await openChip(page, "Model");
      await page
        .getByRole("menuitemradio", { name: "High", exact: true })
        .hover();
      await pause(page, 900);
      const hint = await tooltip(page);
      same("the level's tooltip", hint.startsWith("High:"), true);
    },
  ),
  // Haiku stops at High: picked in the menu, the menu stays and Extra high and Max stay in the
  // switch, faded, and say why; lit under the pointer, Max keeps its faded words.
  "composer-effort-haiku": checked(
    "composer-effort-haiku",
    "demo,open:m1",
    async (page) => {
      await pause(page, 700);
      await openChip(page, "Model");
      await page
        .getByRole("menuitemradio", { name: /^Haiku/ })
        .first()
        .click();
      await pause(page, 600);
      same(
        "the menu",
        await page.locator('[role="menu"][data-state="open"]').count(),
        1,
      );
      const max = page.getByRole("menuitemradio", { name: "Max", exact: true });
      same("Max", await max.getAttribute("aria-disabled"), "true");
      await max.hover();
      await pause(page, 900);
      const ink = (name) =>
        page
          .getByRole("menuitemradio", { name, exact: true })
          .evaluate((el) => getComputedStyle(el).color);
      same("Max's words under the pointer", await ink("Max"), await ink("Extra high"));
    },
  ),
  // Across the switch the pointer lights each level as a row of a menu is lit, and the keys light
  // theirs the same way, without a ring; Up and Down come into it on the current level.
  "composer-effort-hover": checked(
    "composer-effort-hover",
    done(),
    async (page) => {
      await openChip(page, "Model");
      for (const name of ["High", "Extra high", "Max"]) {
        await page.getByRole("menuitemradio", { name, exact: true }).hover();
        await pause(page, 150);
      }
      await pause(page, 300);
      same("the lit level", await litLevel(page), {
        name: "Max",
        lit: true,
        ring: false,
      });
    },
  ),
  // The keys come into the switch on the current level, and it shows they are there: its ground
  // takes the tint of a lit row.
  "composer-effort-keys": checked(
    "composer-effort-keys",
    done(),
    async (page) => {
      await page.locator('[data-chip="model"]').focus();
      await page.keyboard.press("Enter");
      await pause(page, 400);
      const rest = await restingLevel(page);
      await page.keyboard.press("End");
      await page.keyboard.press("Home");
      // Up from the first model wraps to the last row, Ultracode; Up again comes into the switch.
      await page.keyboard.press("ArrowUp");
      await pause(page, 200);
      same(
        "the last row",
        await page.evaluate(() => document.activeElement?.getAttribute("role")),
        "menuitemcheckbox",
      );
      await page.keyboard.press("ArrowUp");
      await pause(page, 300);
      same("Up comes in on", await litLevel(page, rest), {
        name: "Medium",
        lit: true,
        ring: false,
      });
      await page.keyboard.press("ArrowRight");
      await pause(page, 300);
      same("the lit level", await litLevel(page, rest), {
        name: "High",
        lit: true,
        ring: false,
      });
    },
  ),
  // Opened by a click, then Down past the models: the keys are at the current level, and it says so.
  "composer-effort-keys-in": checked(
    "composer-effort-keys-in",
    done(),
    async (page) => {
      await openChip(page, "Model");
      const rest = await restingLevel(page);
      const models = await page
        .locator(
          '[role="menu"][data-state="open"] [data-menu-scroll] [role="menuitemradio"]',
        )
        .count();
      const at = await page.evaluate(() => {
        const rows = [
          ...document.querySelectorAll(
            '[role="menu"][data-state="open"] [data-menu-scroll] [role="menuitemradio"]',
          ),
        ];
        return rows.indexOf(document.activeElement);
      });
      for (let i = at; i < models; i++) await page.keyboard.press("ArrowDown");
      await pause(page, 300);
      same("the keys are at", await litLevel(page, rest), {
        name: "Medium",
        lit: true,
        ring: false,
      });
    },
  ),
  // The window at its smallest: the models scroll, the effort switch and Ultracode stay in the
  // menu, which stays over its plate.
  "composer-model-menu-min": checked(
    "composer-model-menu-min",
    done(),
    async (page, tools) => {
      await tools.resize(900, 560);
      await pause(page, 600);
      await openChip(page, "Model");
      await pause(page, 300);
      const boxes = await menuBoxes(page, "");
      const { menu, ultracode } = boxes;
      same(
        "Ultracode is in the menu",
        ultracode.bottom <= menu.bottom + 0.5,
        true,
      );
      same("the menu", besidePlate(boxes), "over");
    },
  ),
  // Picked on, then a model without it: the plate does not name it, and in the menu its switch holds
  // a dot and says why; a click there takes the pick back.
  "composer-ultracode-held": checked(
    "composer-ultracode-held",
    "demo,open:m1",
    async (page) => {
      await pause(page, 700);
      await toggleUltracode(page);
      await pause(page, 500);
      await pickChip(page, "Model", /^Haiku/);
      await pause(page, 500);
      const plate = page.locator('[data-chip="model"]');
      same(
        "the plate",
        (await plate.getAttribute("aria-label"))?.includes("Ultracode"),
        false,
      );
      await openChip(page, "Model");
      const row = page.getByRole("menuitemcheckbox", { name: /^Ultracode/u });
      same("Ultracode", await row.getAttribute("aria-checked"), "false");
      same(
        "its switch",
        await row
          .locator("[data-switch-mark]")
          .getAttribute("data-switch-mark"),
        "held",
      );
      await row.hover();
      await pause(page, 900);
    },
  ),
  // While the chat waits, Ultracode and then a level: the plate has the dot of the next message.
  "composer-ultracode-later": checked(
    "composer-ultracode-later",
    "demo,open:m3",
    async (page) => {
      await pause(page, 700);
      const dot = () => page.locator('[data-chip="model"] .later').count();
      await toggleUltracode(page);
      await pause(page, 500);
      same("the dot after Ultracode", await dot(), 1);
      same(
        "the plate",
        plateWords(
          await page.locator('[data-chip="model"]').textContent(),
        )?.endsWith("· Ultracode"),
        true,
      );
      await pickChip(page, "Model", /^High$/u);
      same("the dot after a level", await dot(), 1);
      await page.mouse.move(0, 0);
      await pause(page, 300);
    },
  ),
  // A level picked while the chat waits: the plate says it, with the dot of the next message.
  "composer-effort-later": checked(
    "composer-effort-later",
    "demo,open:m3",
    async (page) => {
      await pause(page, 700);
      await pickChip(page, "Model", /^High$/u);
      const plate = page.locator('[data-chip="model"]');
      same(
        "the plate",
        plateWords(await plate.textContent()),
        "Opus 5.5 · High",
      );
      await plate.hover();
      await pause(page, 900);
    },
  ),
  // Ultracode, switched on in the model plate's menu: the plate names it after the level, which stays.
  "composer-ultracode-on": checked(
    "composer-ultracode-on",
    "demo,open:m1",
    async (page) => {
      await pause(page, 700);
      await toggleUltracode(page);
      await pause(page, 500);
      same(
        "the plate",
        plateWords(await page.locator('[data-chip="model"]').textContent()),
        "Opus 5.5 · Ultracode",
      );
      await page.mouse.move(0, 0);
      await pause(page, 300);
    },
  ),
  // And its menu: the switch on, under the effort.
  "composer-ultracode-menu": checked(
    "composer-ultracode-menu",
    "demo,open:m1",
    async (page) => {
      await pause(page, 700);
      await toggleUltracode(page);
      await pause(page, 500);
      await openChip(page, "Model");
      const row = page.getByRole("menuitemcheckbox", { name: /^Ultracode/u });
      same("Ultracode", await row.getAttribute("aria-checked"), "true");
      same(
        "its switch",
        await row
          .locator("[data-switch-mark]")
          .getAttribute("data-switch-mark"),
        "on",
      );
    },
  ),
  "composer-model-loading": mock("demo,no-catalog,open:m1", (page) =>
    openChip(page, "Model"),
  ),
  "composer-mode-policy": mock("policy,open:m1", (page) =>
    openChip(page, "Permission mode"),
  ),
  "composer-pick-pending": mock("demo,slow-options,open:m1", async (page) => {
    await pause(page, 700);
    await pickChip(page, "Permission mode", /^Plan/);
    await pause(page, 500);
  }),
  // A model picked in a running chat whose CLI is slow: the menu stays, and until the CLI answered
  // the other models and the switch wait, faded, and say so; a click on one of them takes nothing.
  "composer-model-waiting": checked(
    "composer-model-waiting",
    "demo,slow-options,open:m1",
    async (page) => {
      await pause(page, 700);
      await openChip(page, "Model");
      await page
        .getByRole("menuitemradio", { name: /^Haiku/ })
        .first()
        .click();
      await pause(page, 400);
      const sonnet = page
        .getByRole("menuitemradio", { name: /^Sonnet/ })
        .first();
      same("Sonnet waits", await sonnet.getAttribute("aria-disabled"), "true");
      // A row that waits is reachable, so a click comes to it (the pointer is not kept off it).
      await sonnet.click({ force: true });
      await pause(page, 300);
      same(
        "the menu",
        await page.locator('[role="menu"][data-state="open"]').count(),
        1,
      );
      const haiku = page.getByRole("menuitemradio", { name: /^Haiku/ }).first();
      same("the pick", await haiku.getAttribute("aria-checked"), "true");
      same(
        "the switch says",
        await page
          .locator(
            '[role="menu"][data-state="open"] [data-menu-segments] [role="menuitemradio"]',
          )
          .first()
          .getAttribute("aria-description"),
        "One moment: the last change is being applied",
      );
      await sonnet.hover();
      await pause(page, 900);
    },
  ),
  "composer-pick-refused": mock("demo,action-error,open:m1", async (page) => {
    await pause(page, 700);
    await pickChip(page, "Model", /^Haiku/);
    await pause(page, 700);
  }),
  "composer-pick-later": mock("demo,open:m3", async (page) => {
    await pause(page, 700);
    await pickChip(page, "Model", /^Sonnet/);
    await page.locator('[data-chip="model"]').hover();
    await pause(page, 900);
  }),
  "composer-credits": mock("demo,open:m1", async (page) => {
    await pause(page, 700);
    await pickChip(page, "Model", /^Fable/);
    await pause(page, 500);
  }),
  // The project is not picked here (the side bar's switcher switches it): where in it the chat starts
  // is the first plate under the card, "Starts in: main", and its list over that plate, as every
  // plate's: its folder and New worktree, no projects. The page's head is a chat's: the account alone, no project.
  "new-start-menu": checked("new-start-menu", NEW_CHAT, async (page) => {
    same(
      "a project plate",
      await page.locator(`${IN_NEW} [data-chip="project"]`).count(),
      0,
    );
    same(
      "its head: a chat's, the account alone",
      [
        await page.locator(`${IN_NEW} [data-pane-head]`).count(),
        await page.locator(`${IN_NEW} [data-chat-head] [data-draft-account]`).count(),
        await page.locator(`${IN_NEW} [data-new-chat-project]`).count(),
      ],
      [1, 1, 0],
    );
    same(
      "the plates under the card",
      await page
        .locator(`${IN_NEW} [data-composer-rail] [data-chip]`)
        .evaluateAll((all) => all.map((el) => el.dataset.chip)),
      ["start", "model", "mode"],
    );
    same(
      "the start plate",
      (await page.locator(`${IN_NEW} [data-chip="start"]`).innerText()).trim(),
      "Starts in: main",
    );
    await openChip(page, "Starts in");
    const box = async (at) => {
      const r = await page.locator(at).first().boundingBox();
      return { top: r.y, bottom: r.y + r.height, left: r.x };
    };
    same(
      "the list",
      besidePlate({
        menu: await box('[data-overlay="popover"]'),
        plate: await box(`${IN_NEW} [data-chip="start"]`),
      }),
      "over",
    );
    same(
      "the places",
      await page
        .locator('[data-overlay="popover"] [role="option"]')
        .evaluateAll((all) => all.map((o) => o.dataset.value)),
      ["project.folder", "project.newWorktree"],
    );
  }),
  // A project folder of several repositories is on no one branch: the chat starts in the folder, which
  // its list says holds them, as the side bar's switcher names the folder and not a branch.
  "new-start-repos": checked(
    "new-start-repos",
    `${NEW_CHAT},git-repos`,
    async (page) => {
      const plate = page.locator(`${IN_NEW} [data-chip="start"]`);
      await plate
        .filter({ hasText: "The project folder" })
        .waitFor({ timeout: 5000 });
      await openChip(page, "Starts in");
      same(
        "the folder",
        (
          await page
            .locator('[data-overlay="popover"] [data-value="project.folder"]')
            .innerText()
        ).split("\n"),
        ["The project folder", "6 repositories in it"],
      );
    },
  ),
  // In the card mid-page the menus open at their plates too, over them, never at the top of the
  // card.
  "new-model-menu": checked("new-model-menu", NEW_CHAT, async (page) => {
    await openChip(page, "Model");
    same("the menu", besidePlate(await menuBoxes(page, IN_NEW)), "over");
  }),
  // An account no chat of which named its catalog (just linked): the menu's open asks its CLI, the
  // menu loads, then lists the models.
  "new-model-unlisted": mock(`${NEW_CHAT},unlisted`, async (page) => {
    await pickDraftAccount(page, /^Claude Client/);
    await openChip(page, "Model");
  }),
  "new-model-unlisted-loaded": checked(
    "new-model-unlisted-loaded",
    `${NEW_CHAT},unlisted`,
    async (page) => {
      await pickDraftAccount(page, /^Claude Client/);
      await openChip(page, "Model");
      await pause(page, 1600);
      const rows = await page
        .locator('[role="menu"][data-state="open"] [role="menuitemradio"]')
        .count();
      same("the models", rows > 2, true);
    },
  ),
  "new-mode-menu": checked("new-mode-menu", NEW_CHAT, async (page) => {
    await openChip(page, "Permission mode");
    same(
      "the menu",
      besidePlate(await menuBoxes(page, IN_NEW, "mode")),
      "over",
    );
  }),
  // The window at its smallest: the model menu, taller than the room over its plate, stays at its
  // plate, over it or under it, its models scrolling.
  "new-model-menu-min": checked(
    "new-model-menu-min",
    NEW_CHAT,
    async (page, tools) => {
      await tools.resize(900, 560);
      await pause(page, 600);
      await openChip(page, "Model");
      const side = besidePlate(await menuBoxes(page, IN_NEW));
      same(
        "the menu is at its plate",
        side === "over" || side === "under" ? "at it" : side,
        "at it",
      );
    },
  ),
  "new-ultracode": checked("new-ultracode", NEW_CHAT, async (page) => {
    await toggleUltracode(page, IN_NEW);
    await pause(page, 400);
    same(
      "the plate",
      (
        await page
          .locator(`${IN_NEW} [data-chip="model"]`)
          .getAttribute("aria-label")
      )?.endsWith("· Ultracode"),
      true,
    );
  }),
  "new-account-menu": mock(NEW_CHAT, async (page) => {
    await page.locator("[data-draft-account]").click();
    await pause(page, 400);
  }),

  // Bypass: per chat, behind its dialog; New chat's for the chat its Send starts.
  "new-bypass-dialog": mock(NEW_CHAT, async (page) => {
    await openChip(page, "Permission mode");
    await page.getByRole("menuitemradio", { name: /^Bypass/ }).click();
    await pause(page, 600);
  }),
  "new-bypass-on": checked("new-bypass-on", NEW_CHAT, async (page) => {
    await openChip(page, "Permission mode");
    await page.getByRole("menuitemradio", { name: /^Bypass/ }).click();
    // "Turn on" takes a click once the dialog was on screen for its settle time.
    await pause(page, 900);
    await page.locator("[data-bypass-confirm]").click();
    await pause(page, 400);
    const plate = page.locator(`${IN_NEW} [data-chip="mode"]`);
    same("the plate", await plate.getAttribute("data-mode-chip"), "bypass");
  }),
  // The chat New chat's Send starts comes up in the Bypass its draft picked.
  "new-bypass-start": checked("new-bypass-start", NEW_CHAT, async (page) => {
    await openChip(page, "Permission mode");
    await page.getByRole("menuitemradio", { name: /^Bypass/ }).click();
    await pause(page, 900);
    await page.locator("[data-bypass-confirm]").click();
    await pause(page, 400);
    await startFromHome(page, "Map the session runtime", 1500);
    await page.locator(IN_NEW).waitFor({ state: "hidden" });
    await pause(page, 1200);
    const plate = page.locator('[data-chip="mode"]:visible');
    same("the plate", await plate.getAttribute("data-mode-chip"), "bypass");
  }),
  "composer-bypass-dialog": mock("demo,open:m1", async (page) => {
    await openModeMenu(page);
    await page.getByRole("menuitemradio", { name: /^Bypass/ }).click();
    await pause(page, 600);
  }),
  // A quiet chat restarts on "Turn on": Bypass applies at once, no dot on the plate, and the focus
  // is back on the plate it was picked at.
  "composer-bypass-now": checked(
    "composer-bypass-now",
    "demo,open:m1",
    async (page) => {
      await openModeMenu(page);
      await page.getByRole("menuitemradio", { name: /^Bypass/ }).click();
      await pause(page, 900);
      await page.locator("[data-bypass-confirm]").click();
      await pause(page, 1200);
      const plate = page.locator('[data-chip="mode"]:visible');
      same("the plate", await plate.getAttribute("data-mode-chip"), "bypass");
      same("applies now", await plate.locator(".later").count(), 0);
      same("the focus", await focusedChip(page), "mode");
    },
  ),
  // A mode picked by keys in a running chat whose CLI is slow: until it answered the plate waits,
  // faded, says so and opens nothing, and it keeps the focus throughout.
  "composer-mode-keys-waiting": checked(
    "composer-mode-keys-waiting",
    "demo,slow-options,open:m1",
    async (page) => {
      await pause(page, 700);
      const plate = page.locator('[data-chip="mode"]:visible');
      await plate.focus();
      await page.keyboard.press("Enter");
      await pause(page, 400);
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await pause(page, 600);
      same("the focus while it goes", await focusedChip(page), "mode");
      same(
        "the plate waits",
        await plate.getAttribute("aria-disabled"),
        "true",
      );
      same(
        "the plate says",
        await plate.getAttribute("aria-description"),
        "One moment: the last change is being applied",
      );
      await page.keyboard.press("Enter");
      await pause(page, 300);
      same(
        "the menu while it goes",
        await page.locator('[role="menu"][data-state="open"]').count(),
        0,
      );
      await page.waitForFunction(
        () =>
          !document
            .querySelector('[data-chip="mode"]')
            ?.hasAttribute("aria-disabled"),
        null,
        { timeout: 10_000 },
      );
      same("the focus once it applied", await focusedChip(page), "mode");
      same(
        "the plate",
        (await plate.getAttribute("aria-label")) ?? "",
        "Permission mode: Accept edits",
      );
      await pause(page, 400);
    },
  ),
  // A chat at work: Bypass shows at once, its dot says it applies after the answer (the chat
  // restarts once its work is done).
  "composer-bypass-at-work": checked(
    "composer-bypass-at-work",
    working(),
    async (page) => {
      await openModeMenu(page);
      await page.getByRole("menuitemradio", { name: /^Bypass/ }).click();
      await pause(page, 900);
      await page.locator("[data-bypass-confirm]").click();
      await pause(page, 800);
      const plate = page.locator('[data-chip="mode"]:visible');
      same("the plate", await plate.getAttribute("data-mode-chip"), "bypass");
      same(
        "applies after the answer",
        await plate.locator(".later").count(),
        1,
      );
    },
  ),
  "composer-bypass-policy": mock("worktree,policy,open:mw1", (page) =>
    openModeMenu(page),
  ),
  "composer-bypass-on": mock("worktree,bypass,open:mw1", (page) =>
    pause(page, 900),
  ),
  // Bypass on, its menu open: the plate a step stronger, its row amber with its check.
  "composer-bypass-menu": checked(
    "composer-bypass-menu",
    "worktree,bypass,open:mw1",
    async (page) => {
      await openModeMenu(page);
      const row = page.getByRole("menuitemradio", { name: /^Bypass/u });
      same("Bypass", await row.getAttribute("aria-checked"), "true");
      // Every row says its words whole: Plan's hint for an opted-in chat too.
      const cut = await page
        .locator('[role="menuitemradio"] .truncate')
        .evaluateAll((spans) =>
          spans
            .filter((s) => s.scrollWidth > s.clientWidth)
            .map((s) => s.textContent),
        );
      same("rows cut", cut, []);
    },
  ),
  // Left for another mode: no row turns the opt-in off, and Bypass comes back without a question.
  "composer-bypass-off": checked(
    "composer-bypass-off",
    "worktree,bypass,open:mw1",
    async (page) => {
      await openModeMenu(page);
      same(
        "a row that turns it off",
        await page.getByRole("menuitemradio", { name: /turn off/iu }).count(),
        0,
      );
      await page.getByRole("menuitemradio", { name: /^Ask first/u }).click();
      await pause(page, 900);
      const plate = page.locator('[data-chip="mode"]:visible');
      same(
        "the plate",
        await plate.getAttribute("aria-label"),
        "Permission mode: Ask first",
      );
      await openModeMenu(page);
      await page.getByRole("menuitemradio", { name: /^Bypass/u }).click();
      await pause(page, 900);
      same(
        "no question",
        await page.locator("[data-bypass-confirm]").count(),
        0,
      );
      same(
        "the plate again",
        await plate.getAttribute("data-mode-chip"),
        "bypass",
      );
    },
  ),

  // The `/` and `@` lists: matches, none, Esc closes and nothing stops.
  "composer-slash": mock("demo,ext,open:m1", async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type("/");
    await pause(page, 400);
  }),
  "composer-slash-match": mock("demo,ext,open:m1", async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type("/tri");
    await pause(page, 400);
  }),
  "composer-slash-none": mock("demo,ext,open:m1", async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type("/zzzz");
    await pause(page, 400);
  }),
  "composer-slash-esc": mock(working(), async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type("/zzzz");
    await pause(page, 300);
    await page.keyboard.press("Escape");
    await pause(page, 400);
    if ((await page.locator("[data-slash-list]").count()) > 0)
      throw new Error("Esc left the list open");
    if ((await page.locator("[data-stop]").count()) === 0)
      throw new Error("Esc stopped the turn");
  }),
  "composer-mention": mock(done(), async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type("Look at @src");
    await pause(page, 900);
  }),
  // With a worktree picked, `@` lists the folder its chat will run in.
  "new-worktree-mention": mock("worktree", async (page) => {
    await openChip(page, "Starts in");
    await page.getByRole("option", { name: /cedar-3f2/u }).click();
    await pause(page, 400);
    await homeBox(page).click();
    await page.keyboard.type("Look at @");
    await pause(page, 900);
    if (
      (await page.locator('[data-mention-list] [role="option"]').count()) === 0
    )
      throw new Error("the @ list of the worktree is empty");
  }),
  "new-slash": mock(NEW_CHAT, async (page) => {
    await pause(page, 700);
    await homeBox(page).click();
    await page.keyboard.type("/");
    await pause(page, 400);
  }),

  // Files: a picture and a refused file.
  "composer-files": mock(done(), async (page) => {
    await pause(page, 600);
    await attachImage(page);
    await chatBox(page).click();
    await page.keyboard.type("What is wrong with this frame?");
    await pause(page, 300);
  }),
  "composer-file-refused": mock(done(), async (page) => {
    await pause(page, 600);
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: "photo.bmp",
        mimeType: "image/bmp",
        buffer: Buffer.from("BM"),
      });
    await pause(page, 500);
  }),
  "new-files-only": mock(NEW_CHAT, async (page) => {
    await pause(page, 600);
    await attachImage(page);
    await pause(page, 300);
  }),

  // The dock: the queue, Edit, the context figure.
  "dock-queue": mock(working("chat-queue"), (page) => pause(page, 900)),
  // A turn runs, a message waits, the context runs low and Ultracode is on: as 11 C draws it.
  "dock-queue-busy": checked(
    "dock-queue-busy",
    working("chat-queue,chat-context-low"),
    async (page) => {
      await pause(page, 900);
      await chatBox(page).click();
      await page.keyboard.type("And keep the last size when the host restarts");
      await toggleUltracode(page);
      await pause(page, 500);
      const meter = page.locator("[data-context-meter]");
      same(
        "the context figure",
        await meter.getAttribute("data-context-meter"),
        "low",
      );
      await page.mouse.move(0, 0);
      await pause(page, 300);
    },
  ),
  "dock-queue-edit": mock(working("chat-queue"), async (page) => {
    await pause(page, 900);
    await chatBox(page).click();
    await page.keyboard.type("and keep the tests green");
    await page.locator("[data-queue-edit]").first().click();
    await pause(page, 900);
  }),
  "dock-context-low": mock(working("chat-context-low"), (page) =>
    pause(page, 900),
  ),
  "dock-goal": mock("demo,goal,open:m1", (page) => pause(page, 900)),

  // Stop and Send together; Stop that nothing ends becomes "Stop now".
  "composer-queues": mock(working(), async (page) => {
    await pause(page, 700);
    await typeInComposer(page, "Also check the bridge.");
    await pause(page, 600);
  }),
  "composer-stop-now": mock(working("stop-hangs"), async (page) => {
    await pause(page, 700);
    await page.locator("[data-stop]").click();
    await pause(page, 8600);
    await page.locator("[data-stop]").hover();
    await pause(page, 600);
  }),
  // Stop goes with the turn it stopped, clicked or pressed with Enter: the keys go to the box, never
  // to the page. The webview fires a blur on a control it takes away.
  ...Object.fromEntries(
    [
      ["composer-stop-focus", (stop) => stop.click()],
      [
        "composer-stop-focus-key",
        (stop) => stop.focus().then(() => stop.press("Enter")),
      ],
    ].map(([name, press]) => [
      name,
      mock("demo,open:m1", async (page) => {
        await pause(page, 900);
        await typeInComposer(page, "Tell me a long story");
        const stop = page.locator("[data-stop]");
        await stop.waitFor();
        await pause(page, 300);
        await press(stop);
        await stop.waitFor({ state: "detached", timeout: 20_000 });
        await pause(page, 300);
        const at = await page.evaluate(
          () =>
            document.activeElement?.getAttribute("aria-label") ?? "the page",
        );
        same("the focus after Stop", at, "Message");
      }),
    ]),
  ),

  // Bars in the composer's place.
  "dock-archived": mock("demo,archived,open:m3", (page) => pause(page, 900)),
  "dock-worktree-removed": mock("worktree,worktree-removed,open:mw1", (page) =>
    pause(page, 900),
  ),
  "dock-cannot-continue": mock("ref,chat-failed:start,open:limit", (page) =>
    pause(page, 900),
  ),

  // A new chat is named by its first line at once, then by the title the CLI made of it; the
  // header, the tab and the sidebar follow.
  ...Object.fromEntries(
    [
      ["new-named-first-line", 700, FIRST_LINE],
      ["new-named-generated", 2600, "Here I will write feedback"],
    ].map(([name, wait, title]) => [
      name,
      checked(name, NEW_CHAT, async (page) => {
        await startFromHome(page, FIRST_MESSAGE, wait);
        same(
          "the header",
          (
            await page.locator("[data-chat-title]").first().textContent()
          )?.trim(),
          title,
        );
      }),
    ]),
  ),
  // New chat: a refused start keeps text and files; a signed-out account signs in in Send's place.
  "new-refused": mock(`${NEW_CHAT},refusal-busy`, (page) =>
    startFromHome(page, "Add a Usage pane", 900),
  ),
  "new-signed-out": mock(`${NEW_CHAT},acc-signedout`, (page) =>
    pause(page, 900),
  ),
  // The project's folder is missing: Locate picks it (the mock's picker answers at once), or says why not.
  "new-missing": mock(`${NEW_CHAT},proj-missing`, (page) => pause(page, 900)),
  "new-missing-located": mock(`${NEW_CHAT},proj-missing`, async (page) => {
    await page.getByRole("button", { name: "Locate", exact: true }).click();
    await pause(page, 900);
  }),
  "new-missing-refused": mock(
    `${NEW_CHAT},proj-missing,proj-refused`,
    async (page) => {
      await page.getByRole("button", { name: "Locate", exact: true }).click();
      await pause(page, 900);
    },
  ),
  // The project's Files beside New chat from the start (the project's two panel buttons, wherever the
  // window keeps them): a file opens in a tab of the project's set before anything is written, and no
  // chat starts.
  "new-files": checked("new-files", NEW_CHAT, async (page) => {
    await page
      .locator('[data-files-panel] [data-file-row="README.md"]')
      .waitFor();
    same(
      "the panel buttons",
      await page
        .locator("[data-panel-button]")
        .evaluateAll((all) => all.map((b) => b.dataset.panelButton)),
      ["changes", "files"],
    );
    const chats = await page.locator('[data-side-row^="chat:"]').count();
    const names = () =>
      page.locator('[data-tab-strip] [role="tab"]').evaluateAll((all) =>
        // The name shown (a hidden copy beside it keeps the tab as wide); the head, a square, by its label.
        all.map(
          (tab) =>
            tab
              .querySelector("[data-tab-name]")
              ?.textContent?.replace(/\s+/gu, " ")
              .trim() ?? tab.getAttribute("aria-label"),
        ),
      );
    await page
      .locator('[data-files-panel] [data-file-row="README.md"]')
      .click();
    await pause(page, 900);
    // The project's set: New chat at its head, then the project's documents, the file last.
    same("the tabs", await names(), ["New chat", "atlas", "README.md"]);
    same(
      "the chats",
      await page.locator('[data-side-row^="chat:"]').count(),
      chats,
    );
  }),
  // A chat had Agents open: New chat has no chat for it, Files stands in, also as a file opens from
  // it; the chat has Agents again.
  "new-files-after-agents": checked(
    "new-files-after-agents",
    working("panel:agents"),
    async (page) => {
      const shown = () =>
        page.locator("[data-panel]").getAttribute("data-panel");
      const buttons = () =>
        page
          .locator("[data-panel-button]")
          .evaluateAll((all) => all.map((b) => b.dataset.panelButton));
      await page.locator('[data-panel="agents"]').waitFor();
      await page.keyboard.press("Control+KeyN");
      await page
        .locator('[data-files-panel] [data-file-row="README.md"]')
        .waitFor();
      same("beside New chat", await shown(), "files");
      await page
        .locator('[data-files-panel] [data-file-row="README.md"]')
        .click();
      await pause(page, 900);
      same(
        "the tabs",
        await page.locator('[data-tab-strip] [role="tab"]').count(),
        2,
      );
      same(
        "beside its file",
        [await shown(), await buttons()],
        ["files", ["changes", "files"]],
      );
      await page.locator('[data-side-row="chat:working"]').click();
      await pause(page, 700);
      same("beside the chat", await shown(), "agents");
    },
  ),
  // A common window with Files beside: the card's foot says where it starts alone ("main", the
  // whole in its tooltip) and the model plate leaves its level out. Wider, they come back.
  "new-1120": checked("new-1120", NEW_CHAT, async (page, { resize, shot }) => {
    await resize(1120, 760);
    await page.locator("[data-files-panel]").waitFor();
    await pause(page, 900);
    const names = () =>
      page
        .locator('[data-new-chat] [data-chip="start"] .truncate')
        .evaluateAll((all) =>
          all.map((el) =>
            el.scrollWidth <= el.clientWidth + 1
              ? el.textContent?.trim()
              : "cut",
          ),
        );
    const model = () =>
      page.locator('[data-new-chat] [data-chip="model"]').textContent();
    same("the start plate", await names(), ["main"]);
    same(
      "its tooltip",
      await page
        .locator('[data-new-chat] [data-chip="start"]')
        .getAttribute("data-tip"),
      "Starts in: main",
    );
    same("the model plate", plateWords(await model()), "Opus 5.5");
    await shot("new-1120-narrow");
    await resize(1440, 900);
    await pause(page, 600);
    same("wide, the start plate", await names(), ["Starts in: main"]);
    same(
      "wide, the model plate",
      plateWords(await model()),
      "Opus 5.5 · Medium",
    );
  }),
  // The least room Files leaves New chat (the panel at its widest beside the narrowest window that has
  // it beside): the start plate keeps the first characters of its words, and nothing goes past the
  // card's foot.
  "new-tight": checked("new-tight", NEW_CHAT, async (page, { resize }) => {
    await resize(1100, 700);
    await page.locator("[data-files-panel]").waitFor();
    await pause(page, 600);
    // The panel's edge: the frame between the sheet and its island.
    const edge = await page
      .locator('[data-island-gap] [role="separator"]')
      .boundingBox();
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x - 300, edge.y + edge.height / 2, { steps: 6 });
    await page.mouse.up();
    await pause(page, 600);
    const kept = await page
      .locator('[data-new-chat] [data-chip="start"] .truncate')
      .evaluateAll((all) =>
        all.map((el) => el.clientWidth >= Math.min(el.scrollWidth, 30)),
      );
    same("the start plate keeps its first characters", kept, [true]);
    same(
      "within the rail",
      await page
        .locator("[data-new-chat] [data-composer-rail]")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
  }),
  // The smallest window: Files would float over the field, so only its buttons show; opened, it
  // floats, and a click into the field puts it away without closing it for a wide window.
  "new-narrow": checked(
    "new-narrow",
    "ref,open:working,narrow,tabs:new=atlas",
    async (page, { resize, shot }) => {
      await homeBox(page).waitFor();
      await pause(page, 900);
      await shot("new-narrow-start");
      same("the panel", await page.locator("[data-panel]").count(), 0);
      same(
        "its buttons",
        await page
          .locator("[data-panel-button]")
          .evaluateAll((all) => all.map((b) => b.dataset.panelButton)),
        ["changes", "files"],
      );
      const send = await page
        .locator("[data-new-chat] [data-send]")
        .boundingBox();
      same(
        "Send is not covered",
        await page.evaluate(
          ([x, y]) =>
            document.elementFromPoint(x, y)?.closest("[data-send]") != null,
          [send.x + send.width / 2, send.y + send.height / 2],
        ),
        true,
      );
      await page.locator('[data-panel-button="files"]').click();
      await page.locator('[data-panel="files"][data-panel-floating]').waitFor();
      await shot("new-narrow-opened");
      // At its left end: the panel floats over the rest of it.
      await homeBox(page).click({ position: { x: 24, y: 8 } });
      await pause(page, 400);
      same("put away", await page.locator("[data-panel]").count(), 0);
      await resize(1440, 900);
      await page
        .locator('[data-panel="files"]:not([data-panel-floating])')
        .waitFor();
    },
  ),
  // Send keeps the column as it was: Files, which stood in for Agents beside New chat, gives Agents
  // its place back beside the chat it started.
  "new-send-column": checked(
    "new-send-column",
    working("column:agents,tabs:new=atlas"),
    async (page) => {
      await page.locator('[data-panel="files"]').waitFor();
      await startFromHome(page, "Map the session runtime", 1500);
      await page.locator("[data-new-chat]").waitFor({ state: "hidden" });
      same(
        "beside the chat",
        await page.locator("[data-panel]").getAttribute("data-panel"),
        "agents",
      );
    },
  ),
  // Where it starts with a worktree: each says where its folder is, New worktree closes the list.
  "new-start-worktrees": mock("worktree", (page) =>
    openChip(page, "Starts in"),
  ),
  // A worktree picked from the branch's plate: the plate says its branch, Files shows its folder.
  "new-worktree-start": checked(
    "new-worktree-start",
    "worktree,panel:files",
    async (page) => {
      await openChip(page, "Starts in");
      await page.getByRole("option", { name: /cedar-3f2/u }).click();
      await pause(page, 900);
      same(
        "the branch plate",
        await page.locator('[data-chip="start"]').getAttribute("aria-label"),
        "Starts in: cedar-3f2",
      );
    },
  ),
  // New worktree from the branch plate is Git's dialog; Create picks the new worktree for the draft.
  "new-worktree": mock("worktree", async (page) => {
    await openChip(page, "Starts in");
    await page.getByRole("option", { name: "New worktree" }).click();
    await pause(page, 900);
  }),
  // The Folder's path cut at its start stands where the From select's words do, the ellipsis first,
  // and the worktree's own name right after its parent's words; at a narrow window too.
  "new-worktree-folder": checked("new-worktree-folder", "worktree", async (page, tools) => {
    await openChip(page, "Starts in");
    await page.getByRole("option", { name: "New worktree" }).click();
    await page.locator("[data-worktree-folder]").waitFor();
    for (const [width, height] of [
      [1280, 820],
      [900, 560],
    ]) {
      await tools.resize(width, height);
      await pause(page, 600);
      const at = await page.evaluate(() => {
        const field = document.querySelector("[data-worktree-folder]");
        const icon = field.querySelector("svg").getBoundingClientRect();
        const mark = field.querySelector("[data-cut-align] .mark");
        // The From select: the trigger before the Folder's label, its glyph and its words.
        const from = [...document.querySelectorAll("[data-worktree-create] button")].find(
          (b) => b.textContent.trim() === "main",
        );
        const glyph = from.querySelector("svg").getBoundingClientRect();
        const range = document.createRange();
        const words = [...from.querySelectorAll("*")].find((el) => el.children.length === 0 && el.textContent.trim() === "main");
        range.selectNodeContents(words);
        const parent = field.querySelector("[data-worktree-path] > [data-cut-text]");
        const own = field.querySelector("[data-worktree-path] > span:last-child");
        return {
          cut: parent.getAttribute("data-cut"),
          gap: mark ? mark.getBoundingClientRect().left - icon.right : null,
          from: range.getBoundingClientRect().left - glyph.right,
          between: own.getBoundingClientRect().left - parent.getBoundingClientRect().right,
        };
      });
      if (at.cut !== "start") throw new Error(`the path is not cut at ${width} px: ${JSON.stringify(at)}`);
      if (Math.abs(at.gap - at.from) > 0.5)
        throw new Error(`at ${width} px its ellipsis stands ${at.gap} px from the icon, From's words ${at.from}`);
      if (Math.abs(at.between) > 0.5) throw new Error(`at ${width} px its own name stands ${at.between} px after it`);
    }
  }),
  "new-worktree-picked": mock("worktree", async (page) => {
    await openChip(page, "Starts in");
    await page.getByRole("option", { name: "New worktree" }).click();
    await pause(page, 900);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await pause(page, 1200);
  }),

  // The card while a task is written (24.2 A, its second state): a worktree to start in, a file over
  // the text, a file named with `@`, Plan; the card grows with the text and Send is lit. Nothing is
  // sent until the user sends.
  "new-typing": checked("new-typing", "worktree", async (page) => {
    await openChip(page, "Starts in");
    await page.getByRole("option", { name: /cedar-3f2/u }).click();
    await pause(page, 400);
    await attachImage(page);
    await homeBox(page).click();
    await page.keyboard.type(
      "Explain how @crates/runtime/src/session.rs hands a turn to lifecycle.rs, then find why the attached trace shows two resizes for one drag.",
    );
    await pickChip(page, "Permission mode", /^Plan/u);
    await homeBox(page).click();
    await page.keyboard.press("End");
    await pause(page, 400);
    const card = await page
      .locator(`${IN_NEW} [data-composer-card]`)
      .boundingBox();
    same("the card grew", (card?.height ?? 0) > 146, true);
    same("Send", await page.locator(`${IN_NEW} [data-send]`).isEnabled(), true);
    same("nothing was sent", await page.locator(IN_NEW).count(), 1);
  }),
  // The field of signs under the page: near the pointer the signs brighten, change and step aside,
  // and its way fades behind it. The canvas takes no input: what is over it, and the page around the
  // card, keep the pointer.
  "new-glyphs": checked("new-glyphs", NEW_CHAT, async (page) => {
    await pause(page, 600);
    const stage = await page.locator("[data-new-stage]").boundingBox();
    const [x0, y0] = [
      stage.x + stage.width * 0.06,
      stage.y + stage.height * 0.86,
    ];
    await page.mouse.move(x0, y0);
    for (let i = 1; i <= 14; i++) {
      await page.mouse.move(x0 + i * 20, y0 - i * 7);
      await pause(page, 35);
    }
    await pause(page, 150);
    same("the field", await page.locator("[data-glyph-field]").count(), 1);
    same(
      "what the pointer is over",
      await page.evaluate(
        ([x, y]) => {
          const card = document.querySelector(
            "[data-new-chat] [data-composer-card]",
          );
          const box = card?.getBoundingClientRect();
          const inCard =
            box &&
            document.elementFromPoint(
              box.x + box.width / 2,
              box.y + box.height / 2,
            );
          return [
            inCard?.closest("[data-composer-card]") === card,
            document.elementFromPoint(x, y)?.tagName,
          ];
        },
        [x0, y0],
      ),
      [true, "DIV"],
    );
  }),
  // Less motion: the field is one still frame, which the pointer does not change.
  "new-still": checked("new-still", NEW_CHAT, async (page) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await pause(page, 500);
    const field = page.locator("[data-glyph-field]");
    const stage = await page.locator("[data-new-stage]").boundingBox();
    // Under the card, at the left: the field alone.
    const clip = {
      x: stage.x + 8,
      y: stage.y + stage.height - 200,
      width: 320,
      height: 180,
    };
    const first = await page.screenshot({ clip });
    for (let i = 0; i < 8; i++) {
      await page.mouse.move(clip.x + 20 + i * 30, clip.y + 90);
      await pause(page, 60);
    }
    await pause(page, 400);
    same(
      "the frame stays",
      first.equals(await page.screenshot({ clip })),
      true,
    );
    await field.evaluate((c) => (c.style.visibility = "hidden"));
    const bare = await page.screenshot({ clip });
    await field.evaluate((c) => (c.style.visibility = ""));
    same("it is drawn", first.equals(bare), false);
    await page.emulateMedia({ reducedMotion: null });
  }),
  // Send: the chat comes in New chat's place as soon as it exists, the message in it, before its CLI
  // answered; its composer comes down from the card's place to the foot (a short move) as the
  // conversation fades in.
  "new-handoff": checked("new-handoff", NEW_CHAT, async (page, { shot }) => {
    await homeBox(page).click();
    await page.keyboard.type("Map the session runtime");
    await page.keyboard.press("Enter");
    // Looked at in the frame the chat's dock comes in (a frame after New chat went: the click paints
    // first): the move is short, and the message is there.
    const coming = await page.evaluate(
      () =>
        new Promise((done) => {
          const look = () => {
            const chat = document.querySelector('[data-center-view="chat"]:not([inert])');
            if (document.querySelector("[data-new-chat]") || !chat?.querySelector("[data-dock]"))
              return requestAnimationFrame(look);
            const moves = document.getAnimations().filter((a) => {
              const [first] = a.effect?.getKeyframes?.() ?? [];
              return (
                a.effect?.target?.closest?.("[data-dock]") &&
                String(first?.transform).startsWith("translate")
              );
            });
            const log = chat.querySelector('[role="log"]');
            done({
              moves: moves.length,
              said: log?.textContent?.includes("Map the session runtime") ?? false,
            });
          };
          look();
        }),
    );
    await shot("new-handoff-moving");
    same("the composer comes down, under the message", coming, { moves: 1, said: true });
    await pause(page, 700);
    const dock = await page
      .locator('[data-center-view="chat"]:visible [data-dock]')
      .boundingBox();
    const view = await page
      .locator('[data-center-view="chat"]:visible')
      .boundingBox();
    same(
      "at the foot",
      Math.round(view.y + view.height - (dock.y + dock.height)),
      0,
    );
  }),

  // The smallest window, the Agents panel floating over the chat: a composer of about 600 keeps
  // every plate whole.
  "composer-narrow": checked(
    "composer-narrow",
    working("narrow,panel:agents"),
    async (page) => {
      await pause(page, 900);
      same("what leaves the composer", await checkComposer(page), []);
      const row = await narrowRow(page);
      same("the plates' room is over the first step", row.room >= 450, true);
      same("the model plate", row.model, "Opus 5.5 · Medium");
      same("cut plates", [...new Set(row.cut)], []);
    },
  ),
  // The rail gives way in steps as the room it leaves its plates narrows (the rail less its insets):
  // under 450 the model plate drops "· Medium", under 390 it says Ultracode short ("Ultra"; its
  // tooltip has the whole), under 350 the context figure its share. Beside a page, in windows of
  // 1440 and 1300, with Ultracode on; no plate is cut.
  "composer-narrow-level": checked(
    "composer-narrow-level",
    SPLIT,
    async (page, tools) => {
      await tools.resize(1440, 900);
      await pause(page, 1200);
      let row = await narrowRow(page);
      same(
        "the plates' room is between the steps",
        row.room > 390 && row.room < 450,
        true,
      );
      same(
        "the model plate",
        [row.model, row.modelTip],
        ["Opus 5.5", "Opus 5.5 · Medium"],
      );
      await toggleUltracode(page);
      await page.mouse.move(0, 0);
      await pause(page, 500);
      row = await narrowRow(page);
      same(
        "with Ultracode",
        [row.model, row.modelTip],
        ["Opus 5.5 · Ultracode", "Opus 5.5 · Medium · Ultracode"],
      );
      same("cut plates", [...new Set(row.cut)], []);
    },
  ),
  "composer-narrow-ultra": checked(
    "composer-narrow-ultra",
    SPLIT,
    async (page, tools) => {
      await tools.resize(1300, 900);
      await pause(page, 1200);
      await toggleUltracode(page);
      await page.mouse.move(0, 0);
      await pause(page, 500);
      const row = await narrowRow(page);
      same(
        "the plates' room is between the steps",
        row.room > 350 && row.room < 390,
        true,
      );
      same(
        "the model plate",
        [row.model, row.modelTip],
        ["Opus 5.5 · Ultra", "Opus 5.5 · Medium · Ultracode"],
      );
      same("the context figure", row.context, "42k / 200k");
      same("cut plates", [...new Set(row.cut)], []);
      same("what leaves the composer", await checkComposer(page), []);
    },
  ),
  "composer-split": mock(
    "ref,open:done,tabs:git=atlas+browser=localhost:5173,split",
    (page) => pause(page, 1200),
  ),
  // The context figure at the right of the rail, always there once a turn told it: its pie and
  // "42k / 200k"; its tooltip says the figures and the chat's tokens, and a click opens the Context
  // panel at its home (a second one closes it).
  "composer-context": checked("composer-context", done(), async (page) => {
    await pause(page, 900);
    const meter = page.locator("[data-context-meter]");
    same(
      "the context figure",
      (await meter.textContent())?.trim(),
      "42k / 200k",
    );
    const tip = (await meter.getAttribute("data-tip"))?.split("\n");
    same("its tooltip", tip?.[1], "42k of 200k · compacts at 167k");
    await meter.hover();
    await pause(page, 900);
  }),
  "composer-context-usage": checked(
    "composer-context-usage",
    done(),
    async (page) => {
      await pause(page, 900);
      const meter = page.locator("[data-context-meter]");
      await meter.click();
      await pause(page, 900);
      same(
        "the home",
        await page
          .locator("[data-context-page]")
          .getAttribute("data-context-page"),
        "home",
      );
      same("the figure", await meter.getAttribute("aria-pressed"), "true");
      await page.mouse.move(0, 0);
      await pause(page, 300);
    },
  ),
  // Low: what is left leads the tooltip, and the figure is amber.
  "composer-context-low-card": mock(
    working("chat-context-low"),
    async (page) => {
      await pause(page, 900);
      await page.locator("[data-context-meter]").hover();
      await pause(page, 900);
    },
  ),
  // A turn runs and the context runs low beside a page: Stop and Send stay in the card and take
  // nothing of the rail, so beside a page (a composer of 449) the figure stays whole; in a 360 px
  // column (a composer of 328) it is the share used only and the plates give way.
  ...Object.fromEntries(
    [
      ["composer-split-context", null, "176k / 200k"],
      ["composer-360-context", [1100, 700], "88%"],
    ].map(([name, size, figure]) => [
      name,
      checked(
        name,
        working("chat-context-low,tabs:git=atlas+browser=localhost:5173,split"),
        async (page, tools) => {
          if (size) await tools.resize(...size);
          await pause(page, 1200);
          same("what leaves the composer", await checkComposer(page), []);
          same(
            "the context figure",
            (
              await page.locator('[data-context-meter="low"]').textContent()
            )
              ?.replace(/\s+/gu, " ")
              .trim(),
            figure,
          );
        },
      ),
    ]),
  ),
};
