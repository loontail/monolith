// Scenes of Git profiles: Settings › Git profiles,
// Connect an integration, the profile of a commit and the cards of Settings › Projects as the reference draws
// them, every state of their tables, and walks with the keys.

import { expectCapsAtPadding, mock, pause, ref, startFromHome } from "./lib.mjs";

// ---- What the faces measure, as the reference does ----

const PAGE = {
  "the list of profiles": { at: '[data-measure="master-list"]', w: 224 },
  "a profile row": {
    at: '[data-measure="master-row"]',
    w: 203,
    h: 48,
    radius: 6,
  },
  "a card of the profile": {
    at: "[data-settings-page] [data-card]",
    w: 516,
    radius: 8,
  },
  "the ring of the head": {
    at: "[data-detail-head] [data-identity]",
    w: 44,
    h: 44,
  },
  "a ring of the list": {
    at: '[data-measure="master-row"] [data-identity]',
    w: 28,
    h: 28,
  },
  // Two lines of 18, 9 px over and under them.
  "a host row": {
    at: '[data-card] > [data-measure="host-row"]:first-child',
    w: 516,
    h: 54,
  },
  "a host's logo": {
    at: '[data-measure="host-row"] [data-host-logo]',
    w: 26,
    h: 26,
    radius: 7,
  },
};
const DIALOG = {
  // The form of the one dialog style (review 4, 6 A): the tiles of the three integrations in one row,
  // the address and "Sign in with" with their labels over them (every computer has more than one way
  // to sign in to gitlab.com).
  "the dialog": {
    at: '[role="dialog"][data-connect-host]',
    w: 480,
    h: 319.5,
    radius: 14,
  },
  // 12 px over and under its logo, 14 at its sides.
  "a tile": {
    at: '[data-measure="host-tiles"] [role="radio"]',
    h: 50,
    radius: 8,
  },
};
const PICKER = {
  // 4 px into the card's 8: 4 round.
  "identity-chip": { h: 26, radius: 4 },
  "the ring of the chip": {
    at: '[data-measure="identity-chip"] [data-identity]',
    w: 20,
    h: 20,
  },
  "the menu": { at: '[data-overlay="menu"]', w: 322, radius: 14 },
  "a profile of the menu": {
    at: '[data-overlay="menu"] [role="menuitemradio"]',
    h: 48,
    radius: 6,
  },
  // The menu's place for a mark.
  "a ring of the menu": {
    at: '[data-overlay="menu"] [role="menuitemradio"] [data-identity]',
    w: 20,
    h: 20,
  },
};

const PROJECT = {
  // A settings row's control, 24 high and 6 round (`inSettingRow`).
  "profile-select": { h: 24, radius: 6 },
  "the ring of the select": {
    at: '[data-measure="profile-select"] [data-identity]',
    w: 18,
    h: 18,
  },
  // A setting of one line is 40 whatever ends it; of two, 9 px round its lines of 20 and 18.
  "the row of the commits": {
    at: '[data-settings-group="git-profile"] [data-setting-row="git-profile"]',
    h: 40,
  },
  "a row of a new worktree": {
    at: '[data-settings-group="worktree"] [data-setting-row="copy-files"]',
    h: 56,
  },
};

// ---- Helpers ----

/** Settings over the working chat at Git profiles. */
const SETTINGS = "ref,open:working,tabs:git=atlas,settings:gitProfiles";
/** The Git tab of atlas. */
const GIT = "ref,open:working,tabs:git=atlas,column:changes";
/** The Changes panel of atlas beside the done chat. */
const PANEL = "ref,open:done,tabs:git=atlas+chat,panel:changes";

const page = (p) => p.locator("[data-settings-page]");
const ready = async (p) => {
  await page(p).locator("[data-detail-head]").waitFor({ timeout: 10_000 });
  await pause(p, 300);
};
const profile = async (p, name) => {
  await p
    .locator("[data-settings]")
    .getByRole("tab", { name, exact: true })
    .click();
  await pause(p, 300);
};
const hostRow = (p, address) =>
  page(p).locator("[data-host-row]").filter({ hasText: address }).first();
const openHost = async (p, address) => {
  await hostRow(p, address).click();
  await pause(p, 600);
};
const connect = async (p, kind) => {
  await page(p)
    .getByRole("button", { name: "Connect an integration", exact: true })
    .click();
  await p.locator("[data-connect-host]").waitFor();
  await pause(p, 200);
  if (kind)
    await p
      .locator('[data-measure="host-tiles"]')
      .getByRole("radio", { name: kind })
      .click();
  await pause(p, 300);
};
/** "Sign in with" of the Connect dialog. */
const method = async (p, name) => {
  await pause(p, 300);
  await p.getByRole("button", { name: /^Sign in with/u }).click();
  await p.getByRole("menuitemradio", { name }).click();
  await pause(p, 300);
};
const signIn = async (p) => {
  await p.locator("[data-connect-primary]").click();
  await pause(p, 900);
};
const settled = async (p) => {
  await p
    .locator("[data-git-rows] [data-git-row]")
    .nth(3)
    .waitFor({ timeout: 10_000 });
  await pause(p, 300);
};
/** The Git tab with the reference's message. */
const drafted = async (p) => {
  await settled(p);
  const box = p.locator('[data-git-pane="tab"] textarea[data-git-message]');
  await box.fill("Update the README");
  await box.blur();
  await pause(p, 200);
};
const chip = (p) =>
  p.locator('[data-git-pane="tab"] [data-measure="identity-chip"]');
const openMenu = async (p) => {
  await chip(p).click();
  await p.locator('[data-overlay="menu"]').waitFor();
  // The pointer leaves the chip, as drawn: under its open menu the chip is at rest (2.3).
  await p.mouse.move(1250, 450);
  await pause(p, 400);
};
/** Settings over the working chat at Projects, atlas shown. */
const PROJECTS = "ref,open:working,tabs:git=atlas,settings:projects";
const projectReady = async (p) => {
  await page(p)
    .locator(
      '[data-settings-group="git-profile"] [data-setting-row="git-profile"]',
    )
    .first()
    .waitFor({ timeout: 10_000 });
  await page(p)
    .locator('[data-settings-group="worktree"], [data-setting-row="worktree"]')
    .first()
    .waitFor({ timeout: 10_000 })
    .catch(() => {});
  await pause(p, 400);
};
const select = (p, n = 0) =>
  page(p).locator('[data-measure="profile-select"]').nth(n);
const openSelect = async (p, n = 0) => {
  await select(p, n).click();
  await p.locator('[data-overlay="menu"]').waitFor();
  await pause(p, 400);
};
const edit = async (p, row) => {
  await page(p)
    .locator(`[data-setting-row="${row}"]`)
    .getByRole("button")
    .click();
  await p.locator('[role="dialog"]').last().waitFor();
  await pause(p, 400);
};
/** New chat's branch plate, then its New worktree: Git's dialog over New chat. */
const newWorktree = async (p) => {
  await pause(p, 400);
  await p.getByRole("button", { name: /^Starts in:/u }).click();
  await pause(p, 400);
  await p.getByRole("option", { name: "New worktree" }).click();
  await p.locator("[data-worktree-create]").waitFor();
  await pause(p, 500);
};

/** Throws unless `check` in the page says true. */
const expectThat = async (p, what, check, arg) => {
  const said = await p.evaluate(check, arg);
  if (said !== true) throw new Error(`${what}: ${said}`);
};
const focused = (p) =>
  p.evaluate(() => {
    const el = document.activeElement;
    return (
      el?.getAttribute("aria-label") ||
      el?.textContent?.trim().replace(/\s+/gu, " ") ||
      el?.tagName ||
      ""
    );
  });
const press = async (p, ...keys) => {
  for (const key of keys) {
    await p.keyboard.press(key);
    await pause(p, 150);
  }
};

export const scenes = {
  // ---- The reference ----
  ...ref("sgp", { run: ready, sizes: PAGE }),
  ...ref("shost", {
    run: async (p) => {
      await ready(p);
      await connect(p, "GitLab");
    },
    sizes: DIALOG,
  }),
  ...ref("gitm", {
    run: async (p) => {
      await drafted(p);
      await openMenu(p);
    },
    sizes: PICKER,
  }),

  // ---- Settings › Git profiles: the states of 2.1 ----
  // An open host: Sign in again's words start on the labels' column, as the rows' labels over it do.
  "sgp-open": mock(SETTINGS, async (p) => {
    await ready(p);
    await openHost(p, "github.com");
    await expectThat(p, "Sign in again on the labels' column", () => {
      const open = document.querySelector("[data-host-open]");
      const label = open?.querySelector(":scope > div > :first-child");
      const again = open?.querySelector("[data-host-again]");
      if (!label || !again) return "no label or no Sign in again";
      const style = getComputedStyle(again);
      const words = again.getBoundingClientRect().x + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
      const off = Math.round(words - label.getBoundingClientRect().x);
      return off === 0 || `its words ${off} px off the labels'`;
    });
  }),
  // The words of the integrations, of Connect an integration and of Sign commits start on one
  // column, past their logo, plus and key, which stand on one column too.
  "sgp-columns": mock(SETTINGS, async (p) => {
    await ready(p);
    await expectThat(p, "the rows' words and marks on one column each", () => {
      const rows = [
        ...document.querySelectorAll("[data-host-row]"),
        document.querySelector('[data-setting-row="git-connect-host"]'),
        document.querySelector('[data-setting-row="git-profile-signing"]'),
      ];
      if (rows.some((r) => !r)) return "a row is missing";
      const at = (el) => {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          return Math.round(range.getBoundingClientRect().x);
        }
        return null;
      };
      const mid = (el) => {
        const box = el.querySelector("svg").parentElement.getBoundingClientRect();
        return Math.round(box.x + box.width / 2);
      };
      const words = new Set(rows.map(at));
      const marks = new Set(rows.map(mid));
      return (words.size === 1 && marks.size === 1) || `words at ${[...words]}, marks at ${[...marks]}`;
    });
  }),
  "sgp-open-ssh-free": mock(SETTINGS, async (p) => {
    await ready(p);
    await profile(p, "Work");
    await openHost(p, "gitlab.work.example");
  }),
  "sgp-empty": mock(`${SETTINGS},git-profiles-empty`, (p) => pause(p, 800)),
  "sgp-import": mock(`${SETTINGS},git-profiles-import`, (p) => pause(p, 800)),
  "sgp-loading": mock(`${SETTINGS},git-profiles-slow`, (p) => pause(p, 800)),
  "sgp-failed": mock(`${SETTINGS},git-profiles-failed`, (p) => pause(p, 800)),
  "sgp-nogit": mock(`${SETTINGS},git-profiles-nogit`, ready),
  "sgp-pending": mock(`${SETTINGS},git-profiles-pending`, async (p) => {
    await ready(p);
    await profile(p, "Work");
    await page(p).locator('[data-pending-repo="infra"]').hover();
    await pause(p, 700);
  }),
  "sgp-signedout": mock(`${SETTINGS},git-profiles-signedout`, ready),
  "sgp-checking": mock(`${SETTINGS},git-profiles-checking`, async (p) => {
    await ready(p);
    await hostRow(p, "github.com").click();
    await pause(p, 400);
  }),
  "sgp-full": mock(`${SETTINGS},git-profiles-full`, async (p) => {
    await ready(p);
    await expectThat(
      p,
      "no New profile at twenty",
      () => !document.querySelector("[data-master-add]") || "it is there",
    );
  }),
  // ---- The head: Edit author and the picture's choice ----
  "sgp-author": mock(SETTINGS, async (p) => {
    await ready(p);
    await page(p).locator("[data-edit-author]").click();
    await p.locator("[data-author-dialog]").waitFor();
    await pause(p, 400);
  }),
  "sgp-author-invalid": mock(SETTINGS, async (p) => {
    await ready(p);
    await page(p).locator("[data-edit-author]").click();
    await p.locator('[data-author-field="email"]').fill("sam at home");
    await p.getByRole("button", { name: "Save", exact: true }).click();
    await pause(p, 300);
    await expectThat(
      p,
      "what is wrong stands under the field",
      () =>
        document
          .querySelector("[data-author-dialog]")
          ?.textContent?.includes("Enter an email") || "it does not",
    );
  }),
  "sgp-picture": mock(SETTINGS, async (p) => {
    await ready(p);
    await page(p).locator("[data-picture-edit]").click();
    await p.locator("[data-picture-choice]").waitFor();
    await pause(p, 400);
    await expectCapsAtPadding(p, "[data-picture-choice]", "the label over the pictures");
    // On the popup's frost its labels say in the secondary tone, which reads over whatever is under
    // it; the faintest does not over a bright area as wide as the popup.
    await expectThat(p, "the labels in the secondary tone", () => {
      const pop = document.querySelector("[data-picture-choice]");
      const probe = pop.appendChild(document.createElement("span"));
      probe.style.color = "var(--fg-muted)";
      const muted = getComputedStyle(probe).color;
      probe.remove();
      const off = [...pop.querySelectorAll(":scope > p")].filter((el) => getComputedStyle(el).color !== muted);
      return off.length === 0 || off.map((el) => el.textContent.trim()).join(", ");
    });
    await expectThat(
      p,
      "the account without a picture cannot be chosen, and says why",
      () => {
        const tiles = [
          ...document.querySelectorAll("[data-picture-hosts] [data-glyph-tile]"),
        ];
        return (
          (tiles.length === 3 &&
            tiles[2].hasAttribute("data-why") &&
            document
              .querySelector("[data-picture-choice]")
              ?.textContent?.includes("GitLab has no picture of sreed")) ||
          `${tiles.length} tiles`
        );
      },
    );
  }),
  "sgp-picture-generated": mock(SETTINGS, async (p) => {
    await ready(p);
    await page(p).locator("[data-picture-edit]").click();
    await p
      .locator('[data-picture-colours] [data-glyph-tile="#12877d"]')
      .click();
    await pause(p, 600);
    await expectThat(
      p,
      "the head holds the generated picture",
      () =>
        (!document.querySelector("[data-detail-head] [data-photo]") &&
          !!document.querySelector("[data-detail-head] [data-identity-picture]")) ||
        "it does not",
    );
  }),  "sgp-rename": mock(SETTINGS, async (p) => {
    await ready(p);
    await page(p).getByRole("button", { name: "Rename, remove" }).click();
    await p.getByRole("menuitem", { name: "Rename" }).click();
    await pause(p, 300);
  }),
  "sgp-new": mock(SETTINGS, async (p) => {
    await ready(p);
    await p.locator("[data-master-add]").click();
    await pause(p, 400);
  }),
  "sgp-new-invalid": mock(SETTINGS, async (p) => {
    await ready(p);
    await p.locator("[data-master-add]").click();
    await pause(p, 300);
    await p
      .locator(
        '[data-new-profile="email"] input, input[data-new-profile="email"]',
      )
      .first()
      .fill("nobody");
    await p
      .getByRole("dialog", { name: "New Git profile" })
      .getByRole("button", { name: "Create", exact: true })
      .click();
    await pause(p, 300);
  }),
  "sgp-new-made": mock(SETTINGS, async (p) => {
    await ready(p);
    await p.locator("[data-master-add]").click();
    await pause(p, 300);
    await p.keyboard.type("Client");
    await press(p, "Enter");
    await pause(p, 500);
    await expectThat(
      p,
      "the new profile is shown",
      () =>
        document.querySelector("[data-detail-head] h3")?.textContent ===
          "Client" || "another one is",
    );
  }),
  "sgp-remove": mock(SETTINGS, async (p) => {
    await ready(p);
    await profile(p, "Work");
    await page(p).getByRole("button", { name: "Rename, remove" }).click();
    await p.getByRole("menuitem", { name: "Remove…" }).click();
    await pause(p, 500);
  }),
  "sgp-disconnect": mock(SETTINGS, async (p) => {
    await ready(p);
    await profile(p, "Work");
    await openHost(p, "github.work.example");
    await page(p)
      .getByRole("button", { name: "Disconnect", exact: true })
      .click();
    await pause(p, 400);
  }),
  "sgp-commit-email": mock(SETTINGS, async (p) => {
    await ready(p);
    await openHost(p, "github.com");
    await page(p)
      .getByRole("button", { name: /^Commit email/u })
      .click();
    await pause(p, 400);
  }),
  "sgp-signing": mock(SETTINGS, async (p) => {
    await ready(p);
    await profile(p, "Work");
    await page(p)
      .locator('[data-setting-row="git-profile-signing"] [role="switch"]')
      .click();
    await pause(p, 600);
  }),
  // Esc closes the key menu without a choice: the switch is off again and has the focus.
  "sgp-signing-esc": mock(SETTINGS, async (p) => {
    await ready(p);
    await profile(p, "Work");
    const toggle = page(p).locator(
      '[data-setting-row="git-profile-signing"] [role="switch"]',
    );
    await toggle.focus();
    await press(p, "Space");
    await p.locator('[data-overlay="menu"]').waitFor();
    await pause(p, 300);
    await press(p, "Escape");
    await pause(p, 300);
    await expectThat(
      p,
      "the switch is off and has the focus",
      () => {
        const at = document.activeElement;
        return (
          (at?.getAttribute("role") === "switch" &&
            at.getAttribute("aria-checked") === "false" &&
            !document.querySelector("[data-signing-key]")) ||
          `focus on ${at?.outerHTML.slice(0, 120)}`
        );
      },
    );
  }),
  "sgp-sign-failed": mock(`${SETTINGS},git-sign-failed`, async (p) => {
    await ready(p);
    await profile(p, "Work");
    await page(p)
      .locator('[data-setting-row="git-profile-signing"] [role="switch"]')
      .click();
    await pause(p, 500);
    await p.getByRole("menuitemradio", { name: /id_ed25519_work/u }).click();
    await pause(p, 600);
  }),
  // A key that signs: which one, Verified on hosts and each account's page of keys.
  "sgp-signing-verified": mock(SETTINGS, async (p) => {
    await ready(p);
    await profile(p, "Work");
    await page(p)
      .locator('[data-setting-row="git-profile-signing"] [role="switch"]')
      .click();
    await pause(p, 500);
    await p.getByRole("menuitemradio", { name: /id_ed25519_work/u }).click();
    await pause(p, 700);
    await expectThat(
      p,
      "the card says the key and offers the hosts' pages",
      () =>
        (document
          .querySelector('[data-setting-row="git-profile-signing"]')
          ?.textContent?.includes("With id_ed25519_work") &&
          document.querySelectorAll("[data-signing-host]").length === 2) ||
        document.querySelector('[data-settings-group="git-signing"]')
          ?.textContent,
    );
  }),
  // Without any key on this computer: one line, with New SSH key.
  "sgp-signing-none": mock(`${SETTINGS},git-keys-none`, async (p) => {
    await ready(p);
    await profile(p, "Work");
    await pause(p, 400);
    await expectThat(
      p,
      "one line offers a new key",
      () =>
        (!!document.querySelector(
          '[data-setting-row="git-profile-signing-none"]',
        ) &&
          !document.querySelector('[data-setting-row="git-profile-signing"]')) ||
        "it does not",
    );
  }),
  // New SSH key: its dialog, a name to give the key.
  "sgp-new-key": mock(`${SETTINGS},git-keys-none`, async (p) => {
    await ready(p);
    await profile(p, "Work");
    await page(p)
      .locator('[data-setting-row="git-profile-signing-none"] button')
      .click();
    await p.getByRole("dialog", { name: "New SSH key" }).waitFor();
    await pause(p, 400);
  }),
  "sgp-keys": mock(SETTINGS, async (p) => {
    await ready(p);
    // The list is one stop: arrows choose, Enter goes into the page.
    await p
      .locator('[data-measure="master-row"][aria-selected="true"]')
      .focus();
    await press(p, "ArrowDown");
    if (!(await focused(p)).includes("Work"))
      throw new Error(`Down chose ${await focused(p)}`);
    await press(p, "F2");
    await expectThat(
      p,
      "F2 renames",
      () => document.activeElement?.tagName === "INPUT" || "no field",
    );
    await press(p, "Escape");
    // Esc in the page hands the focus to the window's menu; back into the list.
    await p
      .locator('[data-measure="master-row"][aria-selected="true"]')
      .focus();
    await press(p, "ArrowUp");
    // Right goes into the page: its first stop is the picture's pencil, then Edit author.
    await press(p, "ArrowRight");
    if ((await focused(p)) !== "Change the picture")
      throw new Error(`Right went to ${await focused(p)}`);
    await press(p, "Tab");
    await press(p, "Enter");
    await pause(p, 300);
    await expectThat(
      p,
      "Enter on Edit author opens it at Name",
      () =>
        document.activeElement?.getAttribute("data-author-field") === "name" ||
        `focus on ${document.activeElement?.outerHTML.slice(0, 120)}`,
    );
    await press(p, "Escape");
  }),

  // ---- Connect an integration: the states of 2.2 ----
  "shost-browser": mock(`${SETTINGS},git-host-browser`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await signIn(p);
  }),
  "shost-window": mock(`${SETTINGS},git-host-window`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await signIn(p);
  }),
  "shost-code": mock(`${SETTINGS},git-host-code`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await signIn(p);
  }),
  "shost-account": mock(`${SETTINGS},git-host-account`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await signIn(p);
  }),
  "shost-hostkey": mock(`${SETTINGS},git-host-hostkey`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await p.locator("[data-host-address]").fill("gitlab.example.com");
    await method(p, "SSH key");
    await signIn(p);
  }),
  "shost-changed": mock(`${SETTINGS},git-host-changed`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await p.locator("[data-host-address]").fill("gitlab.example.com");
    await method(p, "SSH key");
    await signIn(p);
  }),
  "shost-other": mock(`${SETTINGS},git-host-other`, async (p) => {
    await ready(p);
    await openHost(p, "github.com");
    await page(p)
      .getByRole("button", { name: "Sign in again", exact: true })
      .click();
    await pause(p, 300);
    await signIn(p);
  }),
  "shost-failed": mock(`${SETTINGS},git-host-failed`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await signIn(p);
  }),
  "shost-token": mock(SETTINGS, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await p.locator("[data-host-address]").fill("gitlab.example.com");
    await method(p, "Access token");
  }),
  "shost-invalid": mock(SETTINGS, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await p.locator("[data-host-address]").fill("http://git.example.com");
    await pause(p, 300);
  }),
  "shost-again": mock(SETTINGS, async (p) => {
    await ready(p);
    await openHost(p, "github.com");
    await page(p)
      .getByRole("button", { name: "Sign in again", exact: true })
      .click();
    await pause(p, 400);
  }),
  "shost-done": mock(SETTINGS, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await signIn(p);
    await pause(p, 1500);
    await expectThat(p, "the new host has the focus", () =>
      document.activeElement
        ?.closest("[data-host-row]")
        ?.textContent?.includes("gitlab.com")
        ? true
        : `focus on ${document.activeElement?.textContent}`,
    );
  }),
  "shost-checking": mock(SETTINGS, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await p.locator("[data-host-address]").fill("gitlab.example.com");
    await method(p, "Access token");
    await p.locator("[data-host-token]").fill("tok_example");
    await p.locator("[data-connect-primary]").click();
    // The mock checks a token for 900 ms.
    await pause(p, 450);
    await expectThat(
      p,
      "the dialog checks the sign-in",
      () =>
        document.querySelector("[data-connect-host]")?.dataset.connectHost ===
          "checking" || "it does not",
    );
  }),
  // A key the host publishes itself is named by the host, whatever name reached it.
  "shost-hostkey-published": mock(`${SETTINGS},git-host-hostkey`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await method(p, "SSH key");
    await signIn(p);
    await expectThat(
      p,
      "the key is named by its host and read whole",
      () => {
        const row = document.querySelector("[data-host-key]");
        const said = row?.closest("[data-connect-host]")?.textContent ?? "";
        return (
          (said.includes("Published by GitLab") &&
            row.scrollWidth <= row.clientWidth &&
            row.textContent.includes("UvCOqU")) ||
          said
        );
      },
    );
  }),
  "shost-keys": mock(SETTINGS, async (p) => {
    await ready(p);
    await connect(p);
    // The grid is one stop: arrows move in it.
    await press(p, "ArrowRight");
    await expectThat(p, "Right chose the next tile", () =>
      document.activeElement?.textContent?.includes("GitLab")
        ? true
        : document.activeElement?.textContent,
    );
    await press(p, "Escape");
    await expectThat(
      p,
      "Esc closed it",
      () => !document.querySelector("[data-connect-host]") || "still open",
    );
  }),
  // ---- Monolith's own browser sign-in (a build with its OAuth apps) ----
  // The cloud host is one button; the address and the other ways wait behind a link.
  "shost-oauth": mock(`${SETTINGS},git-oauth`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await expectThat(p, "one button signs in, nothing to fill in", () => {
      const button = document.querySelector("[data-sign-in-browser]");
      return (
        (button?.textContent?.includes("Sign in with GitLab") &&
          !document.querySelector("[data-host-address]") &&
          !document.querySelector("[data-connect-primary]")) ||
        "the form"
      );
    });
  }),
  "shost-oauth-waiting": mock(`${SETTINGS},git-oauth,git-host-browser`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await p.locator("[data-sign-in-browser]").click();
    await pause(p, 700);
    await expectThat(p, "it waits for the browser in the button's place", () => {
      const waiting = document.querySelector('[data-sign-in-waiting="browser"]');
      return waiting?.textContent?.includes("Finish in your browser…") || "no";
    });
  }),
  "shost-oauth-others": mock(`${SETTINGS},git-oauth`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await p.locator("[data-sign-in-others]").click();
    await pause(p, 300);
    await expectThat(p, "the address and the other ways", () =>
      (document.querySelector("[data-host-address]") !== null &&
        document.querySelector("[data-sign-in-method]")?.textContent?.includes("Credential Manager")) ||
      "missing",
    );
    await p.getByRole("button", { name: /^Sign in with/u }).click();
    await pause(p, 300);
    await expectThat(p, "the browser's way is not among them", () =>
      ![...document.querySelectorAll('[role="menuitemradio"]')].some((m) => m.textContent?.includes("Browser")) ||
      "Browser is listed",
    );
    await press(p, "Escape");
  }),
  "shost-oauth-code": mock(`${SETTINGS},git-oauth,git-host-code`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await p.locator("[data-sign-in-browser]").click();
    await pause(p, 600);
  }),
  "shost-oauth-failed": mock(`${SETTINGS},git-oauth,git-host-failed`, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await p.locator("[data-sign-in-browser]").click();
    await pause(p, 700);
  }),
  // A host of another way signs in in the browser from its row.
  "shost-oauth-switch": mock(`${SETTINGS},git-oauth`, async (p) => {
    await ready(p);
    await openHost(p, "github.com");
    await page(p).getByRole("button", { name: /^Sign in with/u }).click();
    await p.getByRole("menuitemradio", { name: "Browser" }).click();
    await pause(p, 400);
    await expectThat(p, "Sign in to GitHub is one button", () =>
      (document.querySelector("[data-connect-host]")?.textContent?.includes("Sign in to GitHub") &&
        document.querySelector("[data-sign-in-browser]")?.textContent?.includes("Sign in with GitHub")) ||
      "the form",
    );
  }),
  // Without Monolith's apps (today's build) nothing changes: the form, and no broken button.
  "shost-oauth-none": mock(SETTINGS, async (p) => {
    await ready(p);
    await profile(p, "Open source");
    await connect(p, "GitLab");
    await expectThat(p, "the form, without the browser's button", () =>
      (!document.querySelector("[data-sign-in-browser]") && document.querySelector("[data-host-address]") !== null) ||
      "the button",
    );
  }),

  // ---- The profile of a commit: the states of 2.3 and 2.4 ----
  // The panel's card, beside the window's edge (2.3).
  "gitm-panel-menu": mock(PANEL, async (p) => {
    const pane = p.locator('[data-git-pane="panel"]');
    await pane.waitFor({ timeout: 10_000 });
    await pause(p, 300);
    const box = pane.locator("textarea[data-git-message]");
    await box.fill("Update the README");
    await box.blur();
    await pause(p, 200);
    await pane.locator('[data-measure="identity-chip"]').click();
    await p.locator('[data-overlay="menu"]').waitFor();
    await p.mouse.move(700, 450);
    await pause(p, 400);
    // At its chip, as every menu opens at what opens it: 6 over it, its left edge on the chip's, or
    // pushed in from the window's edge where the chip stands too near that.
    await expectThat(p, "the menu at its chip", () => {
      const menu = document
        .querySelector('[data-overlay="menu"]')
        ?.getBoundingClientRect();
      const chip = document
        .querySelector('[data-git-pane="panel"] [data-measure="identity-chip"]')
        ?.getBoundingClientRect();
      if (!menu || !chip) return "not on the page";
      const atChip = Math.abs(menu.left - chip.left) <= 1;
      const pushedIn = menu.left < chip.left && Math.abs(window.innerWidth - 8 - menu.right) <= 1;
      const over = Math.abs(chip.top - 6 - menu.bottom) <= 1;
      return (
        ((atChip || pushedIn) && over) ||
        `menu ${menu.left}-${menu.right} ${menu.top}-${menu.bottom}, chip ${chip.left}-${chip.right} ${chip.top}`
      );
    });
  }),
  "gitm-own": mock(`${GIT},git-identity-own`, async (p) => {
    await drafted(p);
    await openMenu(p);
  }),
  "gitm-none": mock(`${GIT},git-identity-none`, drafted),
  "gitm-drift": mock(`${GIT},git-identity-drift`, async (p) => {
    await drafted(p);
    await openMenu(p);
  }),
  "gitm-signin": mock(`${GIT},git-repos`, async (p) => {
    await settled(p);
    await p.locator('[data-git-toolbar]:visible [data-git-repository]').click();
    await p.getByRole("menuitemradio", { name: /infra/u }).click();
    await pause(p, 600);
    await openMenu(p);
  }),
  "gitm-pick": mock(GIT, async (p) => {
    await drafted(p);
    await openMenu(p);
    await p.getByRole("menuitemradio", { name: /^Work/u }).click();
    await pause(p, 100);
    await expectThat(
      p,
      "the pick shows at once",
      () =>
        document
          .querySelector('[data-git-pane="tab"] [data-identity-picker]')
          ?.textContent?.includes("Work") || "it does not",
    );
    await pause(p, 900);
  }),
  "gitm-failed": mock(`${GIT},git-pick-failed`, async (p) => {
    await drafted(p);
    await openMenu(p);
    await p.getByRole("menuitemradio", { name: /^Work/u }).click();
    await pause(p, 1000);
    await expectThat(
      p,
      "the old profile is back",
      () =>
        document
          .querySelector('[data-git-pane="tab"] [data-identity-picker]')
          ?.textContent?.includes("Personal") || "it is not",
    );
  }),
  "gitm-add": mock(GIT, async (p) => {
    await drafted(p);
    await openMenu(p);
    await p.getByRole("menuitem", { name: "Add a Git profile" }).click();
    await pause(p, 700);
  }),
  "gitm-keys": mock(GIT, async (p) => {
    await drafted(p);
    await chip(p).focus();
    await press(p, "Enter");
    await press(p, "ArrowDown");
    await press(p, "Escape");
    if (!(await focused(p)).startsWith("Commit and push as"))
      throw new Error(`focus on ${await focused(p)}`);
  }),
  // A write runs in the repository: the chip cannot be opened.
  "gitm-busy": mock(`${GIT},git-running`, async (p) => {
    await drafted(p);
    await p.locator('[data-git-tool="fetch"]').click();
    await pause(p, 400);
    await expectThat(
      p,
      "the chip is off while it runs",
      () =>
        document
          .querySelector('[data-git-pane="tab"] [data-identity-picker]')
          ?.hasAttribute("disabled") || "it is not",
    );
  }),
  // A failure's "Sign in" over the window: atlas pushes to github.com, Work has no such host, so
  // the dialog signs in to that host with its address fixed and no grid.
  "gitr-signin": mock(`${GIT},git-error:authNeeded`, async (p) => {
    await drafted(p);
    await openMenu(p);
    await p.getByRole("menuitemradio", { name: /^Work/u }).click();
    await pause(p, 900);
    await p.locator('[data-git-tool="fetch"]').click();
    await p.locator('[data-git-live-failure]').waitFor({ timeout: 5000 });
    await p
      .locator('[data-git-live-failure]')
      .getByRole("button", { name: "Sign in", exact: true })
      .click();
    await p.locator("[data-connect-host]").waitFor();
    await pause(p, 500);
    await expectThat(p, "Sign in to GitHub, the address fixed", () => {
      const dialog = document.querySelector("[data-connect-host]");
      const field = dialog?.querySelector("[data-host-address]");
      const title = document.getElementById(
        dialog?.getAttribute("aria-labelledby") ?? "",
      );
      return (
        (title?.textContent?.trim() === "Sign in to GitHub" &&
          !dialog.querySelector('[data-measure="host-tiles"]') &&
          field?.disabled === true &&
          field.value === "github.com") ||
        dialog?.textContent
      );
    });
  }),
  // An unknown host key: "Connect" signs in again to the host at its key.
  "gitr-hostkey": mock(`${GIT},git-error:hostKeyUnknown`, async (p) => {
    await drafted(p);
    await p.locator('[data-git-tool="fetch"]').click();
    await p.locator('[data-git-live-failure]').waitFor({ timeout: 5000 });
    await p
      .locator('[data-git-live-failure]')
      .getByRole("button", { name: "Connect", exact: true })
      .click();
    await p.locator("[data-connect-host]").waitFor();
    await pause(p, 600);
  }),
  "gitm-panel": mock(
    PANEL,
    async (p) => {
      await p.locator('[data-git-pane="panel"]').waitFor({ timeout: 10_000 });
      await pause(p, 400);
    },
  ),

  // ---- Settings › Projects: the cards of 2.5 ----
  ...ref("sproj", { run: projectReady, sizes: PROJECT }),
  "sproj-many": mock(`${PROJECTS},git-repos`, projectReady),
  "sproj-many-menu": mock(`${PROJECTS},git-repos`, async (p) => {
    await projectReady(p);
    await openSelect(p, 2);
  }),
  "sproj-unreadable": mock(
    `${PROJECTS},git-repos,git-project-unreadable`,
    projectReady,
  ),
  // Its spinner, and its words where there is no repository, stand in a row of a setting's height
  // and inset: nothing under it moves when the repositories come.
  "sproj-looking": {
    ...mock(`${PROJECTS},git-project-slow`, (p) => pause(p, 900)),
    sizes: { "the row's spinner": { at: '[data-setting-row="git-profile"]', h: 40, pad: "0px 14px" } },
  },
  "sproj-failed": mock(`${PROJECTS},git-project-failed`, async (p) => {
    await page(p)
      .locator('[data-setting-row="git-profile"][data-row-state="failed"]')
      .waitFor({ timeout: 10_000 });
    await pause(p, 300);
  }),
  "sproj-norepo": mock(`${PROJECTS},git-none`, async (p) => {
    await page(p)
      .locator('[data-settings-group="git-profile"]')
      .getByText("No repository in this folder")
      .waitFor({ timeout: 10_000 });
    await expectThat(
      p,
      "New worktree waits for a repository",
      () => document.querySelector('[data-settings-group="worktree"]') === null,
    );
    await expectThat(p, "its words stand in a row of a setting's height, 14 px in", () => {
      const row = document.querySelector('[data-setting-row="git-profile"]');
      const box = row?.getBoundingClientRect();
      const card = row?.closest("[data-card]")?.getBoundingClientRect();
      return (
        (box && card && Math.round(box.height) === 40 && getComputedStyle(row).paddingLeft === "14px") ||
        `${Math.round(box?.height ?? 0)} high, ${row && getComputedStyle(row).paddingLeft} in`
      );
    });
    await pause(p, 300);
  }),
  "sproj-menu": mock(PROJECTS, async (p) => {
    await projectReady(p);
    await openSelect(p);
  }),
  "sproj-pick": mock(PROJECTS, async (p) => {
    await projectReady(p);
    await openSelect(p);
    await p.getByRole("menuitemradio", { name: "Work" }).click();
    await pause(p, 900);
    const now = await select(p).getAttribute("aria-label");
    if (!now?.endsWith(": Work")) throw new Error(`the select says ${now}`);
  }),
  "sproj-pick-own": mock(PROJECTS, async (p) => {
    await projectReady(p);
    await openSelect(p);
    await p.getByRole("menuitemradio", { name: "Git’s own settings" }).click();
    await pause(p, 900);
    await openSelect(p);
  }),
  "sproj-pick-failed": mock(`${PROJECTS},git-pick-failed`, async (p) => {
    await projectReady(p);
    await openSelect(p);
    await p.getByRole("menuitemradio", { name: "Work" }).click();
    await page(p)
      .locator('[data-settings-group="git-profile"]')
      .getByRole("button", { name: "Try again" })
      .waitFor({ timeout: 10_000 });
    await pause(p, 400);
  }),
  "sproj-own": mock(`${PROJECTS},git-identity-own`, async (p) => {
    await projectReady(p);
    await openSelect(p);
  }),
  "sproj-nobody": mock(`${PROJECTS},git-identity-none`, projectReady),
  "sproj-drift": mock(`${PROJECTS},git-identity-drift`, async (p) => {
    await projectReady(p);
    await openSelect(p);
  }),
  "sproj-worktree-none": mock(`${PROJECTS},worktree-setup-none`, projectReady),
  "sproj-worktree-loading": mock(
    `${PROJECTS},worktree-setup-slow`,
    async (p) => {
      await pause(p, 900);
      // A card that may not be there takes no room while it is read.
      await expectThat(
        p,
        "New worktree waits without room",
        () => document.querySelector('[data-settings-group="worktree"]') === null,
      );
    },
  ),
  "sproj-profiles-waiting": mock(`${PROJECTS},git-profiles-slow`, async (p) => {
    await page(p)
      .locator('[data-profile-select="unknown"][aria-busy="true"]')
      .waitFor({ timeout: 10_000 });
    await pause(p, 400);
  }),
  "sproj-profiles-failed": mock(`${PROJECTS},git-profiles-failed`, async (p) => {
    await page(p)
      .locator('[data-profile-select="unknown"]:not([aria-busy])')
      .waitFor({ timeout: 10_000 });
    await openSelect(p);
  }),
  "sproj-profiles-empty": mock(`${PROJECTS},git-profiles-empty`, async (p) => {
    await projectReady(p);
    await openSelect(p);
  }),
  "sproj-worktree-failed": mock(
    `${PROJECTS},worktree-setup-failed`,
    async (p) => {
      await page(p)
        .locator('[data-setting-row="worktree"][data-row-state="failed"]')
        .waitFor({ timeout: 10_000 });
      await pause(p, 300);
    },
  ),
  "sproj-copy": mock(PROJECTS, async (p) => {
    await projectReady(p);
    await edit(p, "copy-files");
  }),
  "sproj-copy-invalid": mock(PROJECTS, async (p) => {
    await projectReady(p);
    await edit(p, "copy-files");
    await p.locator("[data-copy-files]").fill(".env\n../secrets/.env");
    await pause(p, 300);
  }),
  "sproj-copy-protected": mock(PROJECTS, async (p) => {
    await projectReady(p);
    await edit(p, "copy-files");
    await p.locator("[data-copy-files]").fill(".env\n.credentials.json");
    await p.keyboard.press("Control+Enter");
    await p.getByText("Protected file name: .credentials.json").waitFor();
    await pause(p, 300);
  }),
  "sproj-copy-changed": mock(
    `${PROJECTS},worktree-setup-changed`,
    async (p) => {
      await projectReady(p);
      await edit(p, "copy-files");
      await p.locator("[data-copy-files]").fill(".env\nconfig/local.json");
      await p.getByRole("button", { name: "Save", exact: true }).click();
      await p.locator("[data-copy-files-changed]").waitFor();
      await pause(p, 300);
    },
  ),
  "sproj-copy-saved": mock(PROJECTS, async (p) => {
    await projectReady(p);
    await edit(p, "copy-files");
    await p
      .locator("[data-copy-files]")
      .fill(".env\nconfig/local.json\ncerts/");
    await p.keyboard.press("Control+Enter");
    await p.locator("[data-copy-files]").waitFor({ state: "detached" });
    await page(p)
      .locator('[data-setting-row="copy-files"]')
      .getByText(".env, config/local.json, certs/")
      .waitFor();
    await pause(p, 300);
  }),
  "sproj-run": mock(PROJECTS, async (p) => {
    await projectReady(p);
    await edit(p, "run");
  }),
  "sproj-run-saved": mock(PROJECTS, async (p) => {
    await projectReady(p);
    await edit(p, "run");
    await p
      .locator("[data-run-command]")
      .fill('pnpm install && pnpm build --filter "web admin"');
    await p.keyboard.press("Enter");
    await p.locator("[data-run-command]").waitFor({ state: "detached" });
    await pause(p, 500);
  }),
  "sproj-foreign": mock(`${PROJECTS},git-trusted-folder`, async (p) => {
    await projectReady(p);
    await page(p).locator("[data-foreign-folder]").waitFor();
    await pause(p, 300);
  }),
  "sproj-foreign-removed": mock(`${PROJECTS},git-trusted-folder`, async (p) => {
    await projectReady(p);
    await page(p)
      .locator("[data-foreign-folder]")
      .getByRole("button", { name: "Remove" })
      .click();
    await page(p)
      .locator("[data-foreign-folder]")
      .waitFor({ state: "detached" });
    await pause(p, 300);
  }),
  "sproj-browser-menu": mock(PROJECTS, async (p) => {
    await projectReady(p);
    await page(p).locator("[data-browser-profile-select]").click();
    await p.locator('[data-overlay="menu"]').waitFor();
    await pause(p, 400);
  }),
  "sproj-keys": mock(PROJECTS, async (p) => {
    await projectReady(p);
    await select(p).focus();
    await press(p, "Enter");
    await press(p, "ArrowDown");
    await press(p, "Escape");
    if (!(await focused(p)).startsWith("Git profile of atlas"))
      throw new Error(`focus on ${await focused(p)}`);
  }),

  // ---- A new worktree runs the project's command with its first chat (6.16) ----
  // New chat's branch plate, New worktree: the dialog over New chat.
  "worktree-new-runs": mock("worktree,demo,worktree-setup-run", async (p) => {
    await newWorktree(p);
    await pause(p, 300);
  }),
  // Create picks it for the draft; the first chat in it runs the command in a tab of its own.
  "worktree-setup-tab": mock("worktree,demo,worktree-setup-run", async (p) => {
    await newWorktree(p);
    await p.getByRole("button", { name: "Create", exact: true }).click();
    await p.locator("[data-worktree-create]").waitFor({ state: "detached" });
    await pause(p, 600);
    await startFromHome(p, "Pin the bridge port in its own worktree", 900);
    // The new worktree asks for its own trust first: only after it does the setup open.
    await expectThat(
      p,
      "no setup before the worktree's trust",
      () => !document.body.textContent?.includes("Setup, "),
    );
    await p.getByRole("button", { name: "Trust", exact: true }).click();
    await p.getByText("Done in 3.4s").waitFor({ timeout: 10_000 });
    await pause(p, 600);
  }),

  // ---- Search finds the profiles ----
  "git-profiles-search": mock(GIT, async (p) => {
    await settled(p);
    await p.keyboard.press("Control+KeyK");
    await pause(p);
    await p.keyboard.type("open source");
    await pause(p, 400);
  }),
};
