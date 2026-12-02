// Scenes of the AI accounts: their
// page in Settings (what is known of each, where the vendor looks after the rest), linking one,
// signing in again, the questions before signing out and removing, the pill of a chat with its menu
// (the chat's own account as the card at its head) and the chip of New chat, the Continue dialog's
// two cards, as the reference draws them, and every state of them.

import { mock, openSettings, pause, ref } from "./lib.mjs";

// ---- What they measure, as the reference does ----

const WINDOW = {
  "settings-window": { w: 1040, h: 720, radius: 14 },
  "master-list": { w: 224 },
  "master-row": { h: 48 },
  "the settings menu": { at: "[data-settings] > div:first-child", w: 216 },
};
const PAGE = {
  "a row of a card": {
    at: '[data-settings-group="limits"] [data-measure="limit-row"]',
    w: 528,
  },
  "a bar": {
    at: '[data-settings-group="limits"] [role="meter"]',
    w: 120,
    h: 5,
  },
  // A circle.
  "its avatar": {
    at: "[data-detail-head] > span:first-child > * > :first-child",
    w: 44,
    h: 44,
    radius: 22,
  },
};
const LINK = {
  "link-dialog": { w: 480, radius: 12, pad: "18px 20px 20px" },
  // The name over its field, the field as wide as the dialog's content.
  "link-name": { w: 440, h: 32 },
};
// A pill.
const CHIP = { "account-chip": { h: 26, radius: 13 } };
const MENU = {
  // The chosen design (item 22, A): 20 px wider than before, for a label column of 76 px.
  "the account menu": {
    at: '[data-overlay="menu"]',
    w: 340,
    radius: 13,
    pad: "6px",
  },
  "the card of its own account": {
    at: "[data-account-card]",
    w: 326,
    radius: 6,
    pad: "12px 10px 12px 12px",
  },
  "its avatar": {
    at: "[data-account-card] [data-identity]",
    w: 34,
    h: 34,
    radius: 17,
  },
  "a window’s name": { at: "[data-account-limits] > span:first-child", w: 76 },
  "a window’s bar": { at: '[data-account-limits] [role="meter"]', h: 5 },
  // The chosen design (item 32, B) draws it as a plain menu row: 6 px above and below its 22 px
  // avatar, on one line.
  "a row of another account": {
    at: '[data-overlay="menu"] [role="menuitemradio"]',
    w: 326,
    h: 34,
    radius: 6,
  },
};
const QUESTION = {
  "a question": {
    at: '[data-overlay="dialog"] [role="alertdialog"]',
    w: 420,
    radius: 12,
  },
};

// ---- Getting there ----

/** The page of the window. */
const page_ = "[data-settings-page]";
/** As after a click: the focus has no ring. */
const byPointer = async (page) => {
  await page.locator(`${page_} h3`).first().click();
  await pause(page, 150);
};
/** Throws unless the window looks as `what` says. */
const expectThat = async (page, what, check, arg) => {
  const said = await page.evaluate(check, arg);
  if (said !== true) throw new Error(`${what}: ${said}`);
};

/** A scene over AI accounts in the reference's window, in both themes. */
const accounts = (name, flags = "", run = async () => {}) =>
  Object.fromEntries(
    ["", ",theme:light"].map((look, i) => [
      i === 0 ? name : `${name}-light`,
      mock(
        `ref,open:working,tabs:git=atlas+chat,panel:agents,settings:aiAccounts${flags}${look}`,
        async (page, tools) => {
          await page.locator(page_).waitFor();
          await pause(page, 500);
          await run(page, tools);
        },
      ),
    ]),
  );

const openLink = async (page) => {
  await page.locator("[data-master-add]").click();
  await page.locator("[data-link-account]").waitFor();
  await pause(page, 400);
};
const signIn = async (page, wait = 400) => {
  await openLink(page);
  await page.locator("[data-link-sign-in]").click();
  await pause(page, wait);
};
const dots = async (page, item) => {
  await page.locator('[data-detail-head] button[aria-label="More"]').click();
  await pause(page);
  if (item) {
    await page.getByRole("menuitem", { name: item }).click();
    await pause(page, 400);
  }
};
const account = (page, label) =>
  page.locator('[data-settings] [role="tab"]', { hasText: label }).first();

/** The chat of the picture whose account is Claude Work, and its chip. */
const LIMITED = "ref,open:limit,tabs:git=atlas+chat";
const openChip = async (page) => {
  await page.locator("[data-account-chip]").waitFor();
  await pause(page, 300);
  await page.locator("[data-account-chip]").click();
  await page.locator('[data-overlay="menu"]').waitFor();
  await pause(page, 400);
};
const openDraftChip = async (page) => {
  await page.locator("[data-draft-account]").waitFor();
  await pause(page, 300);
  await page.locator("[data-draft-account]").click();
  await page.locator('[data-overlay="menu"]').waitFor();
  await pause(page, 400);
};

// ---- Continue in another account (2.10-2.12) ----

const DIALOG = {
  "the dialog": {
    at: "[data-continue-dialog]",
    w: 560,
    radius: 12,
    pad: "18px 20px 20px",
  },
  // Two cards beside each other, the one it continues in drawn stronger.
  "where it continues": {
    at: '[data-continue-side="to"]',
    w: 238,
    radius: 8,
    pad: "12px 12px 14px",
  },
  // The arrow between them, in its round frame.
  "the arrow": { at: "[data-continue-arrow]", w: 28, h: 28, radius: 14 },
};
const row = (page, label) =>
  page
    .locator('[data-overlay="menu"] [role^="menuitem"]', { hasText: label })
    .first();
/** The chip's menu, then the row of the account `label`. */
const continueIn =
  (label, wait = 700) =>
  async (page) => {
    await openChip(page);
    await row(page, label).click();
    await pause(page, wait);
  };
const openContinue = continueIn("Claude Personal");
/** A scene of a move, in Dusk and in Fog. */
const moves = (name, flags, run) =>
  Object.fromEntries(
    ["", ",theme:light"].map((look, i) => [
      i === 0 ? name : `${name}-light`,
      mock(`${flags}${look}`, run),
    ]),
  );
const handOff = async (page) => {
  await openContinue(page);
  await page.locator('[data-continue-action="summary"]').click();
  await page.locator("[data-handoff-dialog]").waitFor();
  await pause(page, 700);
};

// ---- The card's limits in words (item 22, A) ----

/**
 * The chip's menu, and what its card and its rows say of the limits: `windows` the names in order,
 * `resets` a pattern per window for its reset words, `word` another account's word at its row's end.
 */
const cardWords =
  ({ windows, resets, word }) =>
  async (page) => {
    await openChip(page);
    await expectThat(
      page,
      "the card names each window, whole, and says when it resets in words",
      ({ windows, resets }) => {
        const grid = document.querySelector("[data-account-limits]");
        const names = [...(grid?.querySelectorAll('[role="meter"]') ?? [])].map(
          (m) => m.getAttribute("aria-label"),
        );
        const said = [
          ...(grid?.querySelectorAll(
            '[data-limit-resets] > [aria-hidden="true"]',
          ) ?? []),
        ].map((r) => r.textContent?.trim() ?? "");
        if (names.join("|") !== windows.join("|"))
          return `the windows are ${names.join(" | ")}`;
        if (said.some((s, i) => !new RegExp(resets[i] ?? "^$", "u").test(s)))
          return `the resets say ${said.join(" | ")}`;
        // The column is wide enough for every name.
        const cut = [...(grid?.children ?? [])].filter(
          (c, i) => i % 4 === 0 && c.scrollWidth > c.clientWidth,
        );
        return (
          cut.length === 0 || `cut: ${cut.map((c) => c.textContent).join(", ")}`
        );
      },
      { windows, resets: resets.map((r) => r.source) },
    );
    await expectThat(
      page,
      "the foot says what the figures are and when they came",
      () =>
        /^Used of each limit · updated (just now|\d+ min ago)$/u.test(
          document
            .querySelector("[data-account-limits-foot]")
            ?.textContent?.trim() ?? "",
        ) ||
        `it says ${document.querySelector("[data-account-limits-foot]")?.textContent}`,
    );
    await expectThat(
      page,
      "another account’s row names its window, or its limit",
      (word) => {
        const rows = [
          ...document.querySelectorAll(
            '[data-overlay="menu"] [role="menuitemradio"]',
          ),
        ];
        const said = rows.map(
          (r) =>
            r.querySelector("[data-account-word]")?.textContent?.trim() ?? "",
        );
        return (
          said.some((s) => new RegExp(word, "u").test(s)) ||
          `the rows say ${said.join(" | ")}`
        );
      },
      word.source,
    );
  };

export const scenes = {
  // ---- The reference ----
  ...ref("sai", {
    run: async (page) => {
      await byPointer(page);
      await expectThat(
        page,
        "the sign-in says until when, and how under it",
        () => {
          const row =
            document.querySelector('[data-setting-row="sign-in"]')
              ?.textContent ?? "";
          return (
            (row.includes("Signed in until") &&
              row.includes("With the Max subscription, through Claude Code")) ||
            `it says ${row}`
          );
        },
      );
    },
    sizes: { ...WINDOW, ...PAGE, ...CHIP },
  }),
  ...ref("slink", { run: openLink, sizes: { ...WINDOW, ...LINK } }),
  ...ref("acc", { run: openChip, sizes: { ...CHIP, ...MENU } }),
  // The card's limits in words (item 22, A), in Dusk and in Fog. Claude Work at its five hours'
  // limit: until when, in amber; Claude Personal's row names its week.
  ...moves(
    "acc-limit",
    LIMITED,
    cardWords({
      windows: ["5 hours", "Week"],
      resets: [/^until \d\d:\d\d$/u, /^resets \w{3}$/u],
      word: /^Week: 9% left$/u,
    }),
  ),
  // Claude Personal near its weekly limit, while the chat answers: its week's bar is amber, its
  // words are not; Claude Work's row says its limit.
  ...moves(
    "acc-near",
    "ref,open:working,tabs:git=atlas+chat",
    cardWords({
      windows: ["5 hours", "Week"],
      resets: [/^resets \d\d:\d\d$/u, /^resets \w{3}$/u],
      word: /^Limit until /u,
    }),
  ),
  // The stream's Fable week (2.1.331's third window) stands beside the account's own; the whole
  // sentence of its reset is its tooltip.
  ...moves("acc-model", `${LIMITED},acc-limits-model`, async (page) => {
    await cardWords({
      windows: ["5 hours", "Week", "Week, Fable"],
      resets: [/^until \d\d:\d\d$/u, /^resets \w{3}$/u, /^resets \w{3}$/u],
      word: /^Week: 9% left$/u,
    })(page);
    await page
      .locator("[data-account-limits] [data-limit-resets]")
      .last()
      .hover();
    await page.getByRole("tooltip").waitFor();
    await pause(page, 300);
    await expectThat(
      page,
      "the tooltip says the whole reset",
      () =>
        /^Resets on \w+ at \d\d:\d\d$/u.test(
          document.querySelector('[role="tooltip"]')?.textContent?.trim() ?? "",
        ) ||
        `it says ${document.querySelector('[role="tooltip"]')?.textContent}`,
    );
  }),
  ...ref("cont", {
    run: async (page) => {
      await openContinue(page);
      await page.locator("[data-continue-yes]").waitFor();
      await expectThat(
        page,
        "Cancel has the focus beside an amber line",
        () =>
          document.activeElement?.textContent?.trim() === "Cancel" ||
          `it is ${document.activeElement?.textContent}`,
      );
    },
    sizes: DIALOG,
  }),

  // ---- Continue in another account: its states, refusals, Undo and the hand-off ----
  ...moves("cont-loading", LIMITED, continueIn("Claude Personal", 220)),
  ...moves(
    "cont-into-organization",
    "ref,open:done,tabs:git=atlas+chat",
    continueIn("Claude Work"),
  ),
  // No amber line, and the lines come after the dialog opened: the focus goes to Continue then.
  ...moves("cont-plain", "ref,open:done,tabs:git=atlas+chat", async (page) => {
    await continueIn("Claude Client")(page);
    await page.locator("[data-continue-line]").first().waitFor();
    await pause(page, 200);
    await expectThat(
      page,
      "Continue has the focus",
      () =>
        document.activeElement?.hasAttribute("data-continue-yes") ||
        `it is ${document.activeElement?.textContent}`,
    );
  }),
  // A long name is cut in its card, the short one in the other is not.
  "cont-long": mock("acc-long,open:m3", async (page) => {
    await continueIn("western office")(page);
    await expectThat(page, "only the long name is cut", () => {
      const name = (side) =>
        document.querySelector(
          `[data-continue-side="${side}"] [data-continue-name]`,
        );
      const [from, to] = [name("from"), name("to")];
      if (!from || !to) return "no names";
      if (from.scrollWidth > from.clientWidth)
        return `"${from.textContent}" is cut`;
      return to.scrollWidth > to.clientWidth || `"${to.textContent}" is whole`;
    });
  }),
  // A chat that said nothing changes its account at once: no dialog at any time.
  ...moves("cont-fresh", `${LIMITED},cont-fresh`, async (page) => {
    await openChip(page);
    await page.evaluate(() => {
      window.__continueDialogSeen = false;
      new MutationObserver(() => {
        if (document.querySelector("[data-continue-dialog]"))
          window.__continueDialogSeen = true;
      }).observe(document.body, { childList: true, subtree: true });
    });
    await row(page, "Claude Personal").click();
    await page.locator('[data-account-chip="refpersonal"]').waitFor();
    await pause(page, 500);
    await expectThat(
      page,
      "no dialog showed",
      () => window.__continueDialogSeen === false || "one did",
    );
  }),
  ...moves("cont-working", LIMITED, async (page) => {
    await openContinue(page);
    await page.locator("[data-continue-yes]").click();
    await pause(page, 150);
  }),
  ...moves("cont-moved", LIMITED, async (page) => {
    await openContinue(page);
    await page.locator("[data-continue-yes]").click();
    await page.locator("[data-undo-move]").waitFor();
    await pause(page, 500);
    await expectThat(
      page,
      "the chip names the new account",
      () =>
        document
          .querySelector("[data-account-chip]")
          ?.textContent?.includes("Claude Personal") || "it does not",
    );
  }),
  ...moves("cont-undone", `${LIMITED},moved-pending`, async (page) => {
    await page.locator("[data-undo-move]").waitFor();
    await page.locator("[data-undo-move]").click();
    await page.locator("[data-undo-move]").waitFor({ state: "detached" });
    await pause(page, 500);
    await expectThat(
      page,
      "the chip is back",
      () =>
        document
          .querySelector("[data-account-chip]")
          ?.textContent?.includes("Claude Work") || "it is not",
    );
  }),
  ...moves("moved-pending", `${LIMITED},moved-pending`, async (page) => {
    await page.locator("[data-undo-move]").waitFor();
    await pause(page, 500);
  }),
  // After a move that waits for its answer the chat is in Claude Personal: a continue starts from
  // Claude Work, which its card names "From", not "Now".
  ...moves("cont-from-pending", `${LIMITED},moved-pending`, async (page) => {
    await continueIn("Claude Client")(page);
    await page.locator('[data-continue-side="from"]').waitFor();
    await expectThat(page, "the source card says From", () => {
      const from = document
        .querySelector('[data-continue-side="from"]')
        ?.textContent?.replace(/\s+/gu, " ")
        .trim();
      return from?.startsWith("From Claude Work") || `it says ${from}`;
    });
  }),
  ...moves("cont-busy", `${LIMITED},cont-busy`, openContinue),
  ...moves("cont-notranscript", `${LIMITED},cont-notranscript`, openContinue),
  ...moves("cont-signedout", `${LIMITED},cont-signedout`, openContinue),
  ...moves("cont-failed", `${LIMITED},cont-failed`, async (page) => {
    await openContinue(page);
    await page.locator("[data-continue-yes]").click();
    await page.locator("[data-continue-refused]").waitFor();
    await pause(page, 300);
  }),
  ...moves("cont-stale", `${LIMITED},cont-stale`, async (page) => {
    await openContinue(page);
    await page.locator("[data-continue-yes]").click();
    await pause(page, 1200);
    await expectThat(
      page,
      "the dialog reads again and stays",
      () =>
        (document.querySelector("[data-continue-dialog]") !== null &&
          document.querySelector("[data-continue-refused]") === null) ||
        "it does not",
    );
  }),
  ...moves("cont-off", `${LIMITED},cont-off`, openChip),
  // A pending move from Claude Work: its rows are gated by Work's switches, back to Work is no move.
  ...moves(
    "cont-pending-off",
    `${LIMITED},moved-pending,cont-off`,
    async (page) => {
      await openChip(page);
      await expectThat(
        page,
        "Work’s switch decides, and the way back is open",
        () => {
          const rows = [
            ...document.querySelectorAll(
              '[data-overlay="menu"] [role^="menuitem"]',
            ),
          ];
          const client = rows.find((r) =>
            r.textContent?.includes("Claude Client"),
          );
          const work = rows.find((r) => r.textContent?.includes("Claude Work"));
          if (!client?.textContent?.includes("Off for Claude Work chats"))
            return `Client says ${client?.textContent}`;
          return (
            !work?.textContent?.includes("Off for") ||
            `Work says ${work?.textContent}`
          );
        },
      );
    },
  ),
  ...moves("cont-off-switch", `${LIMITED},cont-off`, async (page) => {
    await openChip(page);
    await row(page, "Claude Personal").click();
    await page.locator('[data-setting-row="continue-refpersonal"]').waitFor();
    await pause(page, 1400);
  }),
  ...moves(
    "cont-after-answer",
    "ref,open:working,tabs:git=atlas+chat",
    openChip,
  ),
  // A removed account's folder went with it (acc-removed removes Claude Personal, the open chat's):
  // the rows of the others offer a new chat with a summary.
  ...moves(
    "cont-removed",
    "ref,open:done,tabs:git=atlas+chat,acc-removed",
    async (page) => {
      await openChip(page);
      await expectThat(page, "the row offers a new chat with a summary", () => {
        const rows = [
          ...document.querySelectorAll(
            '[data-overlay="menu"] [role^="menuitem"]',
          ),
        ];
        const client = rows.find((r) =>
          r.textContent?.includes("Claude Client"),
        );
        return (
          client?.textContent?.includes("New chat with a summary") ||
          `it says ${client?.textContent}`
        );
      });
      await expectThat(
        page,
        "a row at its limit says the limit at its end",
        () => {
          const rows = [
            ...document.querySelectorAll(
              '[data-overlay="menu"] [role^="menuitem"]',
            ),
          ];
          const word = rows
            .find((r) => r.textContent?.includes("Claude Work"))
            ?.querySelector("[data-account-word]");
          return (
            /^Limit until /u.test(word?.textContent?.trim() ?? "") ||
            `it says ${word?.textContent}`
          );
        },
      );
      await row(page, "Claude Client").click();
      await page.locator('[data-handoff-dialog="refclient"]').waitFor();
      await pause(page, 700);
    },
  ),
  ...moves("handoff", `${LIMITED},cont-notranscript`, handOff),
  ...moves("handoff-loading", `${LIMITED},cont-notranscript`, async (page) => {
    await openContinue(page);
    await page.locator('[data-continue-action="summary"]').click();
    await pause(page, 120);
  }),
  ...moves(
    "handoff-failed",
    `${LIMITED},cont-notranscript,handoff-failed`,
    handOff,
  ),
  ...moves("handoff-started", `${LIMITED},cont-notranscript`, async (page) => {
    await handOff(page);
    await page.locator("[data-handoff-start]").click();
    await page.locator("[data-handoff-dialog]").waitFor({ state: "detached" });
    await page.locator('[data-divider="handedFrom"]').waitFor();
    await pause(page, 600);
  }),
  ...accounts("accounts-continue-in", "", async (page) => {
    await account(page, "Claude Work").click();
    await page
      .locator('[data-settings-group="continue-in"]')
      .scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),

  // ---- Settings, AI accounts ----
  // The edges of the menu and of the list of accounts move, and are kept.
  "settings-edges": mock(
    "ref,open:working,tabs:git=atlas+chat,panel:agents,settings:aiAccounts",
    async (page) => {
      await page.locator(page_).waitFor();
      await pause(page, 500);
      const width = (selector) =>
        page
          .locator(selector)
          .first()
          .evaluate((el) => Math.round(el.getBoundingClientRect().width));
      const drag = async (id, dx) => {
        const box = await page
          .locator(`[data-pane-edge="${id}"]`)
          .boundingBox();
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx, y, { steps: 8 });
        await page.mouse.up();
        await pause(page, 400);
      };
      await drag("settingsMenu", 40);
      await drag("settingsList", 60);
      const [menu, list] = [
        await width("[data-settings] > :first-child"),
        await width('[data-measure="master-list"]'),
      ];
      if (menu !== 256 || list !== 284)
        throw new Error(
          `the menu ${menu} and the list ${list}, not 256 and 284`,
        );
      const kept = await page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("monolith.layout") ?? "null")?.panes,
      );
      if (JSON.stringify(kept) !== '{"settingsMenu":256,"settingsList":284}')
        throw new Error(`kept ${JSON.stringify(kept)}`);
    },
  ),
  ...accounts("accounts-work", "", async (page) => {
    await account(page, "Claude Work").click();
    await pause(page, 400);
    await expectThat(
      page,
      "the organization’s rules are listed",
      () =>
        document
          .querySelector('[data-settings-group="organization-rules"]')
          ?.textContent?.includes("Auto mode and bypass are off") ||
        "they are not",
    );
  }),
  ...accounts("accounts-signedout", ",acc-signedout"),
  ...accounts("accounts-apikey", ",acc-apikey"),
  ...accounts("accounts-changed", ",acc-changed"),
  ...accounts("accounts-expiring", ",acc-expiring"),
  ...accounts("accounts-nodate", ",acc-nodate,acc-noplan"),
  ...accounts("accounts-same", ",acc-same"),
  ...accounts("accounts-long", ",acc-long"),
  ...accounts("accounts-none", ",acc-none"),
  ...accounts("accounts-loading", ",acc-loading"),
  ...accounts("accounts-failed", ",acc-failed"),
  ...accounts("accounts-cli-missing", ",cli-missing"),
  ...accounts("accounts-cli-old", ",cli-old"),
  ...accounts("limits-none", ",acc-limits-none"),
  ...accounts("limits-old", ",acc-limits-old"),
  ...accounts("limits-all", ",acc-limits-all"),
  // As the recorded 2.1.331 sessions report an account: no e-mail under its name (the check its
  // page runs names none either) and the Week window alone; "Check" gives the same.
  ...accounts("accounts-real", ",acc-real", async (page) => {
    await page.locator("[data-limit]").first().waitFor();
    await pause(page, 400);
    await expectThat(page, "no e-mail, the Week window alone", () => {
      const head =
        document.querySelector("[data-detail-head]")?.textContent ?? "";
      if (head.includes("@")) return `the head says ${head}`;
      if (document.querySelector('[data-account-fact="organization"]'))
        return "an organization is shown";
      const ids = [...document.querySelectorAll("[data-limit]")].map((r) =>
        r.getAttribute("data-limit"),
      );
      return (
        (ids.length === 1 && ids[0] === "seven_day:") ||
        `the rows are ${ids.join(", ")}`
      );
    });
    await page.locator("[data-limits-check]").click();
    await pause(page, 900);
    await expectThat(page, "Check gives the Week window alone", () => {
      const ids = [...document.querySelectorAll("[data-limit]")].map((r) =>
        r.getAttribute("data-limit"),
      );
      return (
        (ids.length === 1 && ids[0] === "seven_day:") ||
        `the rows are ${ids.join(", ")}`
      );
    });
    // Its page's check names no e-mail and no end of the login: the date known before stays.
    await account(page, "Claude Client").click();
    await pause(page, 900);
    await expectThat(
      page,
      "the check keeps the date and names no e-mail",
      () => {
        const head =
          document.querySelector("[data-detail-head]")?.textContent ?? "";
        const signIn =
          document.querySelector('[data-setting-row="sign-in"]')?.textContent ??
          "";
        return (
          (!head.includes("@") && signIn.includes("Signed in until")) ||
          `${head} | ${signIn}`
        );
      },
    );
  }),
  ...accounts("limits-loading", ",acc-limits-loading"),
  ...accounts("limits-failed", ",acc-limits-failed"),
  // The CLI has none to give: said, and nothing offers to ask again.
  ...accounts(
    "limits-unreported",
    ",acc-limits-none,acc-limits-unreported",
    async (page) => {
      await page.locator("[data-limits-check]").click();
      await page.locator("[data-limits-unreported]").waitFor();
      await pause(page, 300);
      await expectThat(
        page,
        "the row has no button",
        () =>
          document.querySelector('[data-settings-group="limits"] button') ===
            null || "it has one",
      );
    },
  ),
  ...accounts(
    "limits-checking",
    ",acc-limits-none,acc-limits-checking",
    async (page) => {
      await page.locator("[data-limits-check]").click();
      await pause(page, 400);
    },
  ),
  "limits-checked": mock(
    "ref,open:working,settings:aiAccounts,acc-limits-none",
    async (page) => {
      await page.locator("[data-limits-check]").click();
      await page.locator("[data-limit]").first().waitFor();
      await pause(page, 300);
    },
  ),
  // Its icon and colour, at the pencil on its mark: the icon editor's emoji (found by a word), its
  // colours as finished marks (accounts-look-1-emoji.png, accounts-look-2-colour.png); Done, and
  // every mark of the account follows, the side bar's too.
  ...accounts("accounts-look", "", async (page, { shot } = {}) => {
    await page.locator("[data-detail-head] [data-mark-pen]").click();
    const editor = page.locator('[data-icon-editor="account"]');
    await editor.waitFor();
    await editor
      .locator('[data-sign-tabs] [role="radio"]', { hasText: "Emoji" })
      .click();
    await editor.locator("[data-sign-grid] [data-tile]").first().waitFor();
    await editor.getByRole("searchbox").fill("fox");
    await editor.locator('[data-tile="fox"]').click();
    await pause(page, 600);
    await shot?.("accounts-look-1-emoji");
    await editor.locator('[data-step="color"]').click();
    await editor.locator('[data-color="#b03f8e"]').click();
    await editor.locator('[data-color="#178357"]').hover();
    await pause(page, 500);
    await shot?.("accounts-look-2-colour");
    await editor.locator("[data-editor-done]").click();
    await editor.waitFor({ state: "detached" });
    await pause(page, 500);
    await byPointer(page);
    await expectThat(
      page,
      "the head shows the emoji",
      () =>
        document
          .querySelector("[data-detail-head] [data-identity]")
          ?.getAttribute("data-emoji") === "fox" || "it does not",
    );
  }),
  // Search finds the card by "icon" and opens Settings at it.
  "accounts-look-search": mock("ref,open:working", async (page) => {
    await page.locator("[data-tab-id]").first().waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await page.keyboard.press("Control+KeyK");
    await page.keyboard.type("icon");
    const hit = page.locator(
      '[data-search] [data-value="setting:aiAccounts/look"]',
    );
    await hit.waitFor();
    await pause(page, 300);
    await hit.click();
    await page.locator('[data-setting-row="look"]').waitFor();
    await pause(page, 200);
    await expectThat(
      page,
      "the card is lit",
      () =>
        document
          .querySelector('[data-setting-row="look"]')
          ?.hasAttribute("data-lit") || "it is not",
    );
  }),
  // What is known of the account, under its limits, and where the vendor looks after the rest.
  ...accounts("accounts-facts", "", async (page) => {
    await page.locator("[data-account-site]").scrollIntoViewIfNeeded();
    await pause(page, 300);
    await expectThat(
      page,
      "the e-mail is under the name, the facts in their card",
      () => {
        const head =
          document.querySelector("[data-detail-head]")?.textContent ?? "";
        if (!head.includes("polina@example.com"))
          return `the head says ${head}`;
        const signIn =
          document.querySelector('[data-setting-row="sign-in"]')?.textContent ??
          "";
        if (!signIn.includes("With the Max subscription, through Claude Code"))
          return `the sign-in says ${signIn}`;
        const card =
          document.querySelector('[data-settings-group="account"]')
            ?.textContent ?? "";
        return (
          (/Plan\s*Max/u.test(card) &&
            card.includes("Profile folder") &&
            /Claude Code\s*\d/u.test(card)) ||
          `it says ${card}`
        );
      },
    );
  }),
  ...accounts("accounts-facts-work", "", async (page) => {
    await account(page, "Claude Work").click();
    await page
      .locator('[data-account-fact="organization"]')
      .scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),
  // Nothing was heard of Claude Client in this run: its page asks the CLI once, and its e-mail comes.
  ...accounts("accounts-learn", "", async (page) => {
    await account(page, "Claude Client").click();
    await page
      .locator("[data-detail-head]", { hasText: "@example.com" })
      .waitFor();
    await pause(page, 300);
  }),
  // The login of the user's own setup has no folder of Monolith's: no row for it.
  ...accounts("accounts-own-setup", ",acc-own-setup", async (page) => {
    await expectThat(
      page,
      "there is no folder to open",
      () =>
        document.querySelector('[data-account-fact="folder"]') === null ||
        "there is one",
    );
  }),
  ...accounts("accounts-folder-failed", ",acc-folder-fails", async (page) => {
    await page.locator('[data-account-fact="folder"] button').click();
    await page
      .locator('[data-settings-group="account"] [role="alert"]')
      .waitFor();
    await pause(page, 300);
  }),
  // The vendor's site opens in the system browser, behind the dialog that shows the address.
  ...accounts("accounts-site", "", async (page) => {
    await page.locator("[data-account-site] button").click();
    await page.getByText("https://claude.ai/settings").first().waitFor();
    await pause(page, 400);
  }),
  ...accounts("accounts-menu", "", (page) => dots(page)),
  ...accounts("accounts-rename", "", async (page) => {
    await dots(page, "Rename");
    // All of the name is selected: the new one replaces it.
    await page.keyboard.type("Claude Work");
    await page.keyboard.press("Enter");
    await pause(page, 400);
    await expectThat(
      page,
      "a name that is taken is said",
      () =>
        document
          .querySelector('[data-detail-head] [role="alert"]')
          ?.textContent?.includes("already") || "it is not",
    );
  }),
  // A double click on the name renames it as the menu does: the name is the field, all of it selected.
  ...accounts("accounts-rename-dblclick", "", async (page) => {
    const name = await page.locator("[data-detail-head] h3").textContent();
    await page.locator("[data-detail-head] h3").dblclick();
    await page.locator("[data-detail-head] [data-inline-input]").waitFor();
    await pause(page, 300);
    await expectThat(
      page,
      "the name is the field, all of it selected",
      (was) => {
        const el = document.activeElement;
        if (!el?.matches("[data-detail-head] [data-inline-input]"))
          return `the focus is on ${el?.tagName}`;
        if (el.value !== was) return `it says ${el.value}`;
        return (
          (el.selectionStart === 0 && el.selectionEnd === el.value.length) ||
          "not all of it is selected"
        );
      },
      name?.trim(),
    );
  }),
  ...accounts("accounts-sign-out", "", (page) => dots(page, "Sign out")),
  ...accounts("accounts-remove", ",acc-running", (page) =>
    dots(page, "Remove"),
  ),
  ...accounts("accounts-remove-refused", ",acc-refused", async (page) => {
    await dots(page, "Remove");
    await page.locator("[data-account-yes]").click();
    await pause(page, 700);
  }),
  ...accounts("accounts-again-running", ",acc-running", async (page) => {
    await page.locator('[data-setting-row="sign-in"] button').click();
    await pause(page, 500);
  }),
  ...accounts("accounts-use-it", ",acc-changed", async (page) => {
    await page.getByRole("button", { name: "Use it" }).click();
    await pause(page, 400);
  }),
  // The check after the sign-in could not run: what that is, and why under it (2.5).
  ...accounts("accounts-again-fail", ",link-fail", async (page) => {
    await page.locator('[data-setting-row="sign-in"] button').click();
    await page.locator("[data-link-reason]").waitFor();
    await pause(page, 300);
    await expectThat(
      page,
      "the card says it",
      () =>
        document
          .querySelector('[data-link-state="failed"]')
          ?.textContent?.includes("The sign-in could not be checked") ||
        "it does not",
    );
  }),
  ...accounts("accounts-again", ",link-wait", async (page) => {
    await page.locator('[data-setting-row="sign-in"] button').click();
    await pause(page, 800);
  }),
  "accounts-again-done": mock(
    "ref,open:working,settings:aiAccounts,acc-signedout",
    async (page) => {
      await page.locator('[data-setting-row="sign-in"] button').click();
      await page.locator('[data-sign-in="signedIn"]').waitFor();
      await pause(page, 300);
    },
  ),
  "accounts-narrow": mock(
    "ref,open:working,settings:aiAccounts,narrow",
    async (page) => {
      await page.locator(page_).waitFor();
      await pause(page, 400);
      await expectThat(page, "nothing scrolls sideways", () => {
        const wide = [...document.querySelectorAll("[data-settings] *")].filter(
          (el) =>
            el.scrollWidth > el.clientWidth + 1 &&
            ["auto", "scroll"].includes(getComputedStyle(el).overflowX) &&
            el.clientWidth > 0,
        );
        return wide.length === 0 || `${wide.length} elements scroll sideways`;
      });
    },
  ),

  // ---- Linking ----
  ...accounts("link-starting", ",link-wait", (page) => signIn(page, 150)),
  ...accounts("link-browser", ",link-wait", (page) => signIn(page, 700)),
  // After 20 s other ways are offered; the question is read whole in the 480 dialog.
  ...accounts("link-slow", ",link-wait", async (page) => {
    await signIn(page, 0);
    await page.locator("[data-link-slow]").waitFor({ timeout: 25_000 });
    await pause(page, 300);
    await expectThat(page, "the question is whole", () => {
      const text = document.querySelector("[data-link-slow] > span");
      return (
        (text &&
          text.scrollWidth <= text.clientWidth &&
          text.textContent === "The browser did not open?") ||
        `it reads ${text?.textContent} in ${text?.clientWidth} of ${text?.scrollWidth}`
      );
    });
  }),
  ...accounts("link-checking", ",link-checking", (page) => signIn(page, 1300)),
  ...accounts("link-notfinished", ",link-notfinished", (page) =>
    signIn(page, 2000),
  ),
  ...accounts("link-apikey", ",link-apikey", (page) => signIn(page, 2000)),
  ...accounts("link-refused", ",link-refused", (page) => signIn(page, 2000)),
  ...accounts("link-fail", ",link-fail", (page) => signIn(page, 2000)),
  ...accounts("link-taken", ",link-taken", (page) => signIn(page, 500)),
  // An icon and a colour chosen before the sign-in.
  ...accounts("link-look", "", async (page) => {
    await openLink(page);
    // The icon editor opens at the pencil on the mark.
    const editor = page.locator('[data-icon-editor="account"]');
    await page.locator("[data-link-look] [data-mark-pen]").click();
    await editor
      .locator('[data-sign-tabs] [role="radio"]', { hasText: "Glyphs" })
      .click();
    await editor.locator('[data-tile="briefcase"]').click();
    await editor.locator('[data-step="color"]').click();
    await editor.locator("[data-color]", { hasText: "Indigo" }).click();
    await editor.locator("[data-editor-done]").click();
    await pause(page, 300);
  }),
  ...accounts("link-empty", "", async (page) => {
    await openLink(page);
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Delete");
    await page.keyboard.press("Enter");
    await pause(page, 200);
  }),
  // A name that is taken: said under the field, in its column; the dialog does not move.
  ...accounts("link-name-taken", "", async (page) => {
    await openLink(page);
    const dialog = page.locator("[data-link-account]");
    const before = await dialog.boundingBox();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Claude Work");
    await page.locator('[data-link-account] [role="alert"]').waitFor();
    await pause(page, 200);
    const after = await dialog.boundingBox();
    if (Math.abs((after?.y ?? 0) - (before?.y ?? 0)) > 0.5)
      throw new Error(`the dialog moved ${before?.y} → ${after?.y}`);
    await expectThat(page, "the error stands under the field", () => {
      const field = document
        .querySelector('[data-measure="link-name"]')
        ?.getBoundingClientRect();
      const error = document
        .querySelector('[data-link-account] [role="alert"]')
        ?.getBoundingClientRect();
      if (!field || !error) return "one is missing";
      if (Math.abs(error.left - field.left) > 0.5 || error.top < field.bottom)
        return `it is at ${error.left}, ${error.top}`;
      return error.height < 20 || `it takes ${error.height} px`;
    });
  }),
  // Cancelled, but the folder could not be signed out now: said, and the next start does it.
  ...accounts("link-later", ",link-wait,link-later", async (page) => {
    await signIn(page, 500);
    await page
      .locator("[data-link-account]")
      .getByRole("button", { name: "Cancel" })
      .click();
    await page.locator("[data-link-account]").waitFor({ state: "detached" });
    await pause(page, 400);
    await expectThat(
      page,
      "the notice says it",
      () =>
        document
          .querySelector('[data-overlay="notice"]')
          ?.textContent?.includes("was not linked") || "it does not",
    );
  }),
  ...accounts("link-cli-missing", ",cli-missing", openLink),
  ...accounts("link-console", ",link-notfinished", async (page) => {
    await signIn(page, 2000);
    await page.getByRole("button", { name: "Use a console" }).click();
    await pause(page, 1200);
  }),
  "link-done": mock("ref,open:working,settings:aiAccounts", async (page) => {
    await page.locator(page_).waitFor();
    await signIn(page, 0);
    await page.locator("[data-link-account]").waitFor({ state: "detached" });
    await pause(page, 400);
    await expectThat(
      page,
      "the new account is the open one",
      () =>
        document.querySelector("[data-detail-head] h3")?.textContent?.trim() ===
          "Claude 3" ||
        `it is ${document.querySelector("[data-detail-head] h3")?.textContent}`,
    );
  }),

  // ---- The chips and the menu ----
  "chip-signedout": mock(
    "ref,open:working,tabs:git=atlas+chat,acc-signedout",
    async (page) => {
      await page.locator("[data-account-chip]").waitFor();
      await pause(page, 400);
    },
  ),
  // The chat beside a page in a window 1200 wide: its column, and so its header, is under 420; the
  // chip is the avatar, and the name is its tooltip.
  "chip-narrow": mock(
    "ref,open:working,split,tabs:git=atlas+browser=localhost:5173",
    async (page, tools) => {
      await tools.resize(1200, 800);
      const chip = page.locator("[data-account-chip]");
      await chip.waitFor();
      // The page's tab: the chat stands beside it.
      await page.getByRole("tab", { name: /Sessions/u }).click();
      await pause(page, 400);
      await expectThat(
        page,
        "the header is narrow and the chip in view",
        () => {
          const el = document.querySelector("[data-account-chip]");
          const header = el?.closest("[data-header]");
          if (!el || !header) return "no chip in a header";
          if (header.clientWidth >= 420)
            return `the header is ${header.clientWidth} wide`;
          const box = el.getBoundingClientRect();
          const hit = document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          );
          if (!hit || !el.contains(hit)) return "something covers the chip";
          return (
            !el.textContent?.includes("Claude Personal") || "the name is in it"
          );
        },
      );
      await chip.hover();
      await page.getByRole("tooltip").waitFor();
      await pause(page, 300);
      await expectThat(
        page,
        "the tooltip names the account",
        () =>
          document.querySelector('[role="tooltip"]')?.textContent?.trim() ===
            "Claude Personal" ||
          `it says ${document.querySelector('[role="tooltip"]')?.textContent}`,
      );
    },
  ),
  // A chat of an account that was removed: said in textMuted at full strength, and the menu opens.
  ...Object.fromEntries(
    ["", ",theme:light"].map((look, i) => [
      i === 0 ? "chip-removed" : "chip-removed-light",
      mock(
        `ref,open:done,tabs:git=atlas+chat,acc-removed${look}`,
        async (page) => {
          await openChip(page);
          await expectThat(page, "the chip is not dimmed", () => {
            const chip = document.querySelector("[data-account-chip]");
            return (chip && getComputedStyle(chip).opacity === "1") || "it is";
          });
          await expectThat(
            page,
            "Link an AI account is in reach",
            () =>
              [
                ...document.querySelectorAll(
                  '[data-overlay="menu"] [role="menuitem"]',
                ),
              ].some(
                (row) => row.textContent?.trim() === "Link an AI account",
              ) || "it is not",
          );
          // It has no page in Settings: the card has no gear and leads nowhere.
          await expectThat(
            page,
            "the card has no gear",
            () =>
              document.querySelector(
                "[data-account-card] svg.lucide-settings",
              ) === null || "it has one",
          );
          await page.locator("[data-account-card]").click({ force: true });
          await pause(page, 400);
          await expectThat(
            page,
            "Settings stays closed",
            () =>
              document.querySelector("[data-settings]") === null || "it opened",
          );
          await page.keyboard.press("Escape");
          await openChip(page);
        },
      ),
    ]),
  ),
  // An account signs in from its card; the chip and the menu say so, the menu's card with its spinner.
  ...Object.fromEntries(
    ["", ",theme:light"].map((look, i) => [
      i === 0 ? "chip-signing-in" : "chip-signing-in-light",
      mock(
        `ref,open:working,tabs:git=atlas+chat,settings:aiAccounts,acc-signedout,link-wait${look}`,
        async (page) => {
          await page.locator(page_).waitFor();
          await page.locator('[data-setting-row="sign-in"] button').click();
          await page.locator('[data-link-state="browser"]').waitFor();
          await page.keyboard.press("Escape");
          await page.locator("[data-settings]").waitFor({ state: "detached" });
          await expectThat(
            page,
            "the chip says it",
            () =>
              document
                .querySelector("[data-account-chip] [data-account-note]")
                ?.textContent?.trim() === "Signing in" ||
              `it says ${document.querySelector("[data-account-chip]")?.textContent}`,
          );
          await openChip(page);
          await expectThat(
            page,
            "the card has its spinner",
            () =>
              document.querySelectorAll(
                '[data-overlay="menu"] [data-account-card] .spinner',
              ).length === 1 || "it has none",
          );
          await expectThat(
            page,
            "the row under it brings that sign-in forward",
            () => {
              const rows = [
                ...document.querySelectorAll(
                  '[data-overlay="menu"] [role^="menuitem"]',
                ),
              ].map((r) => r.textContent?.trim());
              return (
                (rows.includes("Show the sign-in") &&
                  !rows.includes("Sign in")) ||
                `the rows are ${rows.join(" | ")}`
              );
            },
          );
        },
      ),
    ]),
  ),
  "chip-menu-signedout": mock(
    "ref,open:working,acc-signedout",
    async (page) => {
      await openChip(page);
      await expectThat(
        page,
        "the card says it, and its sign-in is under it",
        () => {
          const rows = [
            ...document.querySelectorAll(
              '[data-overlay="menu"] [role^="menuitem"]',
            ),
          ];
          return (
            (document.querySelector('[data-account-state="signedOut"]') !==
              null &&
              rows.some((row) => row.textContent?.trim() === "Sign in")) ||
            "it does not"
          );
        },
      );
    },
  ),
  // Nothing heard of the account in this run but its plan: the card says the plan alone.
  "chip-menu-nofacts": mock(
    "ref,open:done,tabs:git=atlas+chat,acc-nofacts",
    async (page) => {
      await openChip(page);
      await expectThat(
        page,
        "the card has the plan alone",
        () =>
          document
            .querySelector("[data-account-about]")
            ?.textContent?.trim() === "Max" ||
          `it says ${document.querySelector("[data-account-about]")?.textContent}`,
      );
    },
  ),
  // The card leads to the account's page.
  "chip-menu-card": mock(`${LIMITED}`, async (page) => {
    await openChip(page);
    await page.locator("[data-account-card]").click();
    await page.locator("[data-settings-page]").waitFor();
    await pause(page, 600);
    await expectThat(
      page,
      "Settings shows Claude Work",
      () =>
        document.querySelector("[data-detail-head] h3")?.textContent?.trim() ===
          "Claude Work" || "it does not",
    );
  }),

  "chip-menu-light": mock(`${LIMITED},theme:light`, openChip),
  ...Object.fromEntries(
    ["", ",theme:light"].map((look, i) => [
      i === 0 ? "draft-menu" : "draft-menu-light",
      mock(`ref,open:working,tabs:git=atlas+new=atlas${look}`, openDraftChip),
    ]),
  ),
  "draft-signedout": mock(
    "ref,open:working,tabs:git=atlas+new=atlas,acc-signedout",
    async (page) => {
      await page.locator("[data-draft-account]").waitFor();
      await pause(page, 400);
    },
  ),
  // Send of a signed-out account signs it in: the dialog is named as the card's button is.
  "draft-sign-in": mock(
    "ref,open:working,tabs:git=atlas+new=atlas,acc-signedout,link-wait",
    async (page) => {
      await page.locator("[data-draft-account]").waitFor();
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.locator("[data-sign-in-again]").waitFor();
      await pause(page, 400);
      await expectThat(page, "the dialog says Sign in", () => {
        const id =
          document
            .querySelector("[data-sign-in-again]")
            ?.getAttribute("aria-labelledby") ?? "";
        const title = document.getElementById(id)?.textContent?.trim();
        return title === "Sign in" || `it says ${title}`;
      });
    },
  ),
  // Work is at its limit in the reference: picked, the chip says until when; Send still works.
  "draft-limit": mock(
    "ref,open:working,tabs:git=atlas+new=atlas",
    async (page) => {
      await openDraftChip(page);
      await page
        .locator('[data-overlay="menu"] [role^="menuitem"]', {
          hasText: "Claude Work",
        })
        .click();
      await page
        .locator('[data-overlay="menu"]')
        .waitFor({ state: "detached" });
      await pause(page, 400);
      await expectThat(
        page,
        "the chip says the limit",
        () =>
          /Limit until/u.test(
            document.querySelector("[data-draft-account]")?.textContent ?? "",
          ) ||
          `it says ${document.querySelector("[data-draft-account]")?.textContent}`,
      );
    },
  ),
};
