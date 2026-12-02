// Scenes of the app's own update: its notice at the foot of the side bar (a newer version, its
// download, a failure in words, the disk image on macOS), the same notice floating without the side
// bar, and the quit dialog of "Restart to update" while a chat works.

import { checked, mock, pause, same } from "./lib.mjs";

/** The notice is on screen. */
const notice = (kind) => async (page) => {
  await page
    .locator(`[data-update-notice="${kind}"]`)
    .waitFor({ timeout: 10_000 });
  await pause(page, 400);
};

export const scenes = {
  "update-available": mock("demo,update-available", notice("available")),
  "update-downloading": mock("demo,update-downloading", notice("downloading")),
  "update-failed": mock("demo,update-failed", notice("failed")),
  "update-dmg": mock("demo,os-mac,update-dmg", async (page) => {
    await notice("available")(page);
    await page.getByRole("button", { name: "Restart to update" }).click();
    await notice("failed")(page);
  }),
  // A long list over the card: cut 8 px over it, as over Settings without one.
  "update-side-room": checked(
    "update-side-room",
    "demo,many,update-available",
    async (page) => {
      await notice("available")(page);
      const list = await page
        .locator("[data-side-bar] [data-side-list]")
        .boundingBox();
      const card = await page.locator('[data-notices="side"]').boundingBox();
      same(
        "from the list to the card",
        Math.round(card.y - (list.y + list.height)),
        8,
      );
    },
  ),
  "update-floating": mock("demo,bare,update-available", notice("available")),
  "quit-update": mock(
    "demo,act,run,attach:mr1,open:m1,update-ready",
    async (page) => {
      await notice("ready")(page);
      // What the core sends once "Restart to update" has the update ready, while a chat works.
      await page.evaluate(() => {
        const quit = window.__monolithDevLifetime;
        quit.quit(
          [
            {
              sessionId: "m1",
              title: "Map the session runtime",
              busy: ["turn"],
            },
          ],
          "0.2.0",
        );
      });
      await page.locator("[data-quit]").waitFor({ timeout: 10_000 });
      await pause(page, 400);
    },
  ),
};
