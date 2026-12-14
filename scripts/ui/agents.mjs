// Scenes of agents and background work: the
// Agents panel as the reference draws it (`work`, `one`), each of its views (a command, a schedule, a
// workflow's phases at work, done and failed, its agents that finished opened), the list with a
// workflow's phases as a branch (at work, and folded or unfolded once it ended), its states (empty,
// loading, error), "Stop all", Stop of a parent, the keys, the frame budget with twenty agents; and
// the chat's "Started agents" and live line. The walks fail the run when the panel does not do what
// it must.

import {
  chatBox,
  checked,
  cutFlips,
  framesP95,
  mock,
  openWork,
  pause,
  ref,
  same,
  typeInComposer,
  watchCuts,
} from "./lib.mjs";
import { WINDOW } from "./reference.mjs";

// ---- What the panel measures, as the reference does ----

const PANEL = '[data-panel="agents"]';
const LIST = {
  // Each group a section, its label its first row, 30 high.
  "a card’s label": {
    at: `${PANEL} [data-agents-group="working"] > :first-child`,
    h: 30,
  },
  // A panel's rows reach 8 px from its edges and keep 8 of their own: their marks on the panel's
  // line, 16 px in, their words 10 past the mark. One of two lines keeps the scale's 8 too: its
  // words' 20 and 18 stand in the middle of its 56, 9 over them and 9 under.
  "an agent of two lines": {
    at: `${PANEL} [data-agent-row="ref_trace"]`,
    h: 56,
    pad: "8px",
  },
  "the words of an agent of two lines": {
    at: `${PANEL} [data-agent-row="ref_trace"] [data-item-text]`,
    h: 38,
  },
  // Its mark on the words of the agent that started it.
  "an agent it started": {
    at: `${PANEL} [data-agent-row="ref_manifests"]`,
    h: 36,
    pad: "0px 8px 0px 34px",
  },
  "a command": {
    at: `${PANEL} [data-agent-row="ref_dev"]`,
    h: 36,
    pad: "8px",
  },
  "a schedule": {
    at: `${PANEL} [data-agent-row="cron:check-the-build"]`,
    h: 36,
    pad: "8px",
  },
  "a finished agent": {
    at: `${PANEL} [data-agent-row="ref_fix"]`,
    h: 36,
    pad: "8px",
  },
  "the line to the agents it started": {
    at: `${PANEL} [data-agent-row="ref_manifests"] .corner`,
    of: `${PANEL} [data-agent-row="ref_manifests"]`,
    // From under its parent's mark to 3 px before its own mark's ring.
    w: 18,
    x: 15,
  },
};
// One agent as its work (variant B of item 2): Stop beside "All agents", the title and its facts,
// the task as a message, the chat's steps on their line.
const ONE = {
  "All agents": { at: `${PANEL} [data-agents-back]`, h: 26, radius: 8 },
  Stop: { at: `${PANEL} [data-agent-stop] button`, h: 26, radius: 8 },
  "the title": { at: `${PANEL} [data-agent-title]`, h: 22.1 },
  // Its facts stand at the title's edge, on the panel's line.
  "the facts": { at: `${PANEL} [data-agent-numbers]`, of: PANEL, x: 16 },
  "the task": { at: `${PANEL} [data-agent-task]`, pad: "10px 14px", radius: 14 },
  // A step's row, and the line its sign stands on.
  "a step's row": { at: `${PANEL} [data-agent-line] [data-step-row]`, h: 30 },
  "the line": { at: `${PANEL} [data-agent-line] [data-line]`, w: 1 },
};

const FLAGS = "ref,open:working,tabs:git=atlas+chat";
const AT = {
  list: `${FLAGS},panel:agents`,
  one: `${FLAGS},agent:working-trace`,
  done: `${FLAGS},agent:ref_fix`,
  command: `${FLAGS},agent:ref_dev`,
  schedule: `${FLAGS},agent:cron:check-the-build`,
  workflow: "ref,ref-workflow,open:audit,agent:ref_audit",
  workflowDone: "ref,ref-workflow,ref-workflow-done,open:audit,agent:ref_audit",
  workflowFailed:
    "ref,ref-workflow,ref-workflow-failed,open:audit,agent:ref_audit",
  workflowList: "ref,ref-workflow,open:audit,panel:agents",
  workflowDoneList:
    "ref,ref-workflow,ref-workflow-done,open:audit,panel:agents",
  workflowFailedList:
    "ref,ref-workflow,ref-workflow-failed,open:audit,panel:agents",
  workflowFlat: "ref,ref-workflow,ref-workflow-flat,open:audit,panel:agents",
  empty: "ref,open:done,tabs:git=atlas+chat,panel:agents",
  loading: "ref,attach-slow,open:working,panel:agents",
  error: "ref,attach-failed,open:working,panel:agents",
};

/** A scene in Dusk and in Fog (`-light`), in the reference's window, to lie beside its pictures. */
const both = (name, flags, run = (page) => pause(page, 900)) => {
  const sized = async (page, tools) => {
    await tools.resize(WINDOW.width, WINDOW.height);
    await run(page, tools);
  };
  return {
    [name]: mock(flags, sized),
    [`${name}-light`]: mock(`${flags},theme:light`, sized),
  };
};

const fail = (what) => {
  throw new Error(what);
};

/**
 * The rows of each group of the panel stand on one edge, with no line between them: a row after
 * the first is no other than the first.
 */
const rowsOnOneEdge = async (page) => {
  await pause(page, 900);
  const off = await page.evaluate((panel) => {
    const out = [];
    for (const card of document.querySelectorAll(`${panel} [data-card]`)) {
      const rows = [...card.children].filter((row) => row.getBoundingClientRect().height > 0);
      const edge = rows[0]?.getBoundingClientRect().left;
      for (const row of rows) {
        const name = (row.textContent ?? "").trim().slice(0, 24);
        const left = row.getBoundingClientRect().left;
        if (Math.abs(left - edge) > 0.5) out.push(`"${name}" stands at ${left}, its group's first row at ${edge}`);
        if (parseFloat(getComputedStyle(row).borderTopWidth) > 0) out.push(`a line over "${name}"`);
      }
    }
    return out;
  }, PANEL);
  if (off.length > 0) fail(off.join("; "));
};

/** The 95th percentile of what a frame's work takes: from its start until its picture is done. */
const frameWork = (page, count) =>
  page.evaluate(
    (n) =>
      new Promise((resolve) => {
        const times = [];
        const channel = new MessageChannel();
        let start = 0;
        const tick = (now) => {
          start = now;
          channel.port2.postMessage(0);
        };
        channel.port1.onmessage = () => {
          times.push(performance.now() - start);
          if (times.length < n) requestAnimationFrame(tick);
          else {
            times.sort((a, b) => a - b);
            resolve(times[Math.floor(times.length * 0.95)]);
          }
        };
        requestAnimationFrame(tick);
      }),
    count,
  );

export const scenes = {
  ...ref("work", { sizes: LIST }),
  ...ref("one", { sizes: ONE }),

  ...both("agents-list", AT.list, rowsOnOneEdge),
  ...both("agents-one", AT.one),
  // Newest first on its line: what it does now on top, what it was asked at the very end; a step
  // opened in place.
  ...both("agents-one-open", AT.one, async (page) => {
    const feed = page.locator(`${PANEL} [data-agent-feed]`);
    await feed.waitFor();
    const kinds = await feed
      .locator("[data-feed-message]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-feed-message")));
    if (kinds.at(-1) !== "task") fail(`the task is not its oldest message: ${kinds.join(", ")}`);
    const search = page.locator(`${PANEL} [data-agent-line] [data-step="search"] [data-step-toggle]`).first();
    await search.click();
    await page.locator(`${PANEL} [data-agent-line] [data-step-body]`).first().waitFor();
    await page.locator(`${PANEL} [data-agent-view]`).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await pause(page, 500);
  }),
  // Ended: its report is its newest message, on top, said once.
  ...both("agents-done", AT.done, async (page) => {
    await page.locator(`${PANEL} [data-agent-report]`).first().waitFor();
    if ((await page.locator(`${PANEL} [data-agent-report]`).count()) !== 1)
      fail("the report stands in the feed twice");
    if ((await page.locator(`${PANEL} [data-agent-stop]`).count()) !== 0)
      fail("an agent that ended can be stopped");
    await pause(page, 400);
  }),
  // The dev server's view: its time, when it stops on its own, the end of its output.
  ...both("agents-command", AT.command, async (page) => {
    await page.locator(`${PANEL} [data-agent-output-text]`).waitFor();
    await page.locator(`${PANEL} [data-agent-output-text]`).hover();
    await pause(page, 600);
  }),
  ...both("agents-schedule", AT.schedule, rowsOnOneEdge),
  // Its phases on one line: the first done, the second at work and open (its three agents at work,
  // the one that waits, "2 finished"), the last waits.
  ...both("agents-workflow", AT.workflow, async (page) => {
    await page.locator(`${PANEL} [data-agent-phase="running"]`).waitFor();
    if (
      (await page.locator(`${PANEL} [data-agent-run="running"]`).count()) !== 3
    )
      fail("the phase at work does not show its three agents at work");
    await pause(page, 600);
  }),
  // "2 finished" opens the agents of the phase that finished.
  ...both("agents-workflow-finished", AT.workflow, async (page) => {
    await page.locator(`${PANEL} [data-agent-finished]`).click();
    if ((await page.locator(`${PANEL} [data-agent-run="done"]`).count()) !== 2)
      fail('"2 finished" does not show the two agents that finished');
    await pause(page, 400);
  }),
  // Failed in its second phase: that phase is open with the agent that failed and why.
  ...both("agents-workflow-failed", AT.workflowFailed, async (page) => {
    await page.locator(`${PANEL} [data-agent-phase="failed"]`).waitFor();
    await page.waitForFunction(
      (at) =>
        document
          .querySelector(at)
          ?.textContent?.includes("Failed in Compare the entries: The rounded"),
      `${PANEL} [data-agent-state]`,
    );
    if (
      (await page.locator(`${PANEL} [data-agent-run="failed"]`).count()) !== 1
    )
      fail("the phase that failed does not show its agent that failed");
    await pause(page, 400);
  }),
  // Done: every phase with its mark, its agents and its time.
  ...both("agents-workflow-done", AT.workflowDone, async (page) => {
    await page.locator(`${PANEL} [data-agent-phase="done"]`).first().waitFor();
    if (
      (await page
        .locator(`${PANEL} [data-agent-phase]:not([data-agent-phase="done"])`)
        .count()) > 0
    )
      fail("a phase of a completed workflow is not done");
    await pause(page, 400);
  }),
  // The list: the workflow's row says the phase it is in, never an agent's label; its branch has the
  // phase it is past, the one at work with its agents at work, and the one ahead.
  ...both("agents-workflow-list", AT.workflowList, async (page) => {
    const row = page.locator(`${PANEL} [data-agent-row="ref_audit"]`);
    await row.waitFor();
    await page.waitForFunction(
      (at) =>
        document
          .querySelector(at)
          ?.textContent?.includes("Compare the entries · phase 2 of 3"),
      `${PANEL} [data-agent-row="ref_audit"]`,
    );
    const branch = await page
      .locator(`${PANEL} [data-agent-row^="ref_audit/"]`)
      .evaluateAll((rows) =>
        rows.map((r) => r.getAttribute("data-agent-phase") ?? "agent"),
      );
    if (branch.join(",") !== "done,running,agent,agent,agent,pending")
      fail(
        `the branch is ${branch.join(",")}, not the phase past, the one at work with 3 agents, the next`,
      );
    await pause(page, 400);
  }),
  // Ended: the row is folded; its chevron unfolds every phase with its agents and its time.
  ...both("agents-workflow-done-list", AT.workflowDoneList, async (page) => {
    await page.locator(`${PANEL} [data-agent-unfold="ref_audit"]`).click();
    if (
      (await page
        .locator(
          `${PANEL} [data-agent-row^="ref_audit/"][data-agent-phase="done"]`,
        )
        .count()) !== 3
    )
      fail("the unfolded workflow does not show its three phases done");
    await pause(page, 400);
  }),
  // Failed: its row says where, in the error's colour.
  ...both(
    "agents-workflow-failed-list",
    AT.workflowFailedList,
    async (page) => {
      await page.waitForFunction(
        (at) =>
          document
            .querySelector(at)
            ?.textContent?.includes(
              "Failed in Compare the entries, phase 2 of 3",
            ),
        `${PANEL} [data-agent-row="ref_audit"]`,
      );
      await pause(page, 400);
    },
  ),
  // A workflow whose script names no phase: its row counts its agents.
  ...both("agents-workflow-flat", AT.workflowFlat, async (page) => {
    await page.waitForFunction(
      (at) => document.querySelector(at)?.textContent?.includes("4/7 agents"),
      `${PANEL} [data-agent-row="ref_audit"]`,
    );
    await pause(page, 400);
  }),
  ...both("agents-empty", AT.empty),
  ...both("agents-loading", AT.loading, async (page) => {
    await page.locator(`${PANEL} [data-agents-state="loading"]`).waitFor();
    await pause(page, 400);
  }),
  ...both("agents-error", AT.error, async (page) => {
    await page.locator(`${PANEL} [data-agents-state="error"]`).waitFor();
    await pause(page, 400);
  }),
  // An agent opened from its row and the list again: no cut text is cut for a frame as the view lays
  // out and then whole (a count or a time in `tabular-nums`, its box as wide as itself).
  "agents-steady-cuts": checked("agents-steady-cuts", AT.list, async (page, tools) => {
    await tools.resize(WINDOW.width, WINDOW.height);
    await page.locator(`${PANEL} [data-agent-row]`).first().waitFor();
    await pause(page, 900);
    await watchCuts(page);
    await page.locator(`${PANEL} [data-agent-row]`).first().click();
    await page.locator(`${PANEL} [data-agents-back]`).waitFor();
    await pause(page, 900);
    const opened = await cutFlips(page);
    if (opened.length > 0) fail(`cut, then whole, as an agent opened: ${opened.join("; ")}`);
    await watchCuts(page);
    await page.locator(`${PANEL} [data-agents-back]`).click();
    await page.locator(`${PANEL} [data-agent-row]`).first().waitFor();
    await pause(page, 900);
    const back = await cutFlips(page);
    if (back.length > 0) fail(`cut, then whole, as the list came back: ${back.join("; ")}`);
  }),
  // "Stop all": the question lists what stops; nothing is written before the click.
  ...both("agents-stop-all", AT.list, async (page) => {
    await pause(page, 700);
    await page.locator("[data-agents-stop-all]").click();
    await page.locator("[data-stop-all]").waitFor();
    if ((await page.locator("[data-stop-all-rows] > *").count()) !== 5)
      fail(
        "Stop all does not list the three agents, the command and the second agent",
      );
    await pause(page, 400);
  }),

  // Stop all goes out: the rows read "Stopping…", then the agents and the command are gone and
  // the schedule stays. Writes agents-stop-all-done-1-stopping.png on the way.
  "agents-stop-all-done": mock(AT.list, async (page, { shot }) => {
    await pause(page, 700);
    await page.locator("[data-agents-stop-all]").click();
    await page.locator("[data-stop-all-confirm]").click();
    await pause(page, 150);
    await shot("agents-stop-all-done-1-stopping");
    await page.locator("[data-stop-all]").waitFor({ state: "detached" });
    await pause(page, 900);
    if (
      (await page.locator(`${PANEL} [data-agents-group="working"]`).count()) !==
      0
    )
      fail("agents still work after Stop all");
    if (
      (await page
        .locator(`${PANEL} [data-agent-row="cron:check-the-build"]`)
        .count()) !== 1
    )
      fail("Stop all took the schedule");
  }),

  // Stop of a parent ends what it started: "Stopping…", then its children and it are Finished.
  "agents-stop": mock(AT.one, async (page, { shot }) => {
    await pause(page, 700);
    await page.locator(`${PANEL} [data-agent-stop] button`).click();
    await pause(page, 100);
    await shot("agents-stop-1-stopping");
    await pause(page, 900);
    await page.locator(`${PANEL} [data-agents-back]`).click();
    await pause(page, 300);
    const finished = page.locator(
      `${PANEL} [data-agents-group="finished"] [data-agent-row]`,
    );
    for (const key of ["ref_trace", "ref_manifests", "ref_tests"])
      if (
        (await finished
          .and(page.locator(`[data-agent-row="${key}"]`))
          .count()) !== 1
      )
        fail(`${key} did not stop with its parent`);
  }),

  // Up and Down move between rows, Enter opens one, Esc goes back to the row it came from and
  // never reaches the chat.
  "agents-keys": mock(AT.list, async (page) => {
    await pause(page, 700);
    await page.locator(`${PANEL} [data-agent-row="ref_trace"]`).focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const at = await page.evaluate(() =>
      document.activeElement?.getAttribute("data-agent-row"),
    );
    if (at !== "ref_tests")
      fail(`Down twice is on ${at}, not on the second agent it started`);
    await page.keyboard.press("Enter");
    await page.locator(`${PANEL} [data-agent-view="ref_tests"]`).waitFor();
    await page.keyboard.press("Escape");
    await pause(page, 300);
    const back = await page.evaluate(() =>
      document.activeElement?.getAttribute("data-agent-row"),
    );
    if (back !== "ref_tests")
      fail(`Esc went back to ${back}, not to the row it came from`);
    if ((await page.locator(PANEL).count()) !== 1) fail("Esc closed the panel");
  }),

  // An agent's Open on its step in the chat (the running turn's work opened) opens the panel on
  // that agent's page.
  "agents-started": mock("ref,open:working", async (page) => {
    await pause(page, 700);
    await openWork(page);
    // Open shows over the end of its step's words with the pointer on the step.
    await page.locator("[data-step-row]", { has: page.locator("[data-step-agent]") }).last().hover();
    await page.locator("[data-step-agent]").last().click();
    await page.locator(`${PANEL} [data-agent-view]`).first().waitFor();
    await pause(page, 200);
  }),

  // Twenty agents report progress every 50 ms: a frame's work stays under 8 ms (p95).
  "perf-agents": mock("demo,act-perf,open:m1,panel:agents", async (page) => {
    await pause(page, 1500);
    const work = await frameWork(page, 300);
    const frames = await framesP95(page, 300);
    console.log(
      `ui-snapshot: agents panel frame work p95 ${work.toFixed(1)} ms, frames p95 ${frames.toFixed(1)} ms`,
    );
    if (work > 8)
      fail(`a frame's work takes ${work.toFixed(1)} ms (p95), over 8 ms`);
  }),

  // ---- The chat's side: "Started agents" and the live line ----

  // A subagent launched in the background: its step runs on after its turn, "In background".
  "chat-bg-agent": mock("demo,bg-agent,open:m1", async (page) => {
    await pause(page, 900);
    await openWork(page);
    await page.locator('[data-step="agent"]').last().scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  "chat-bg-agent-done": mock("demo,bg-agent,open:m1", (page) =>
    pause(page, 9000),
  ),

  // A turn that runs beside a background agent: Ctrl+. stops the turn, the agent runs on.
  "chat-bg-stop": mock(
    "demo,bg-agent,bg-long,bg-turn,open:m1",
    async (page) => {
      const log = page.locator('[role="log"][aria-label="Conversation"]');
      // The new turn came and thinks.
      await log
        .getByText("Also check whether the reconnect test is flaky.")
        .waitFor({ timeout: 10_000 });
      await pause(page, 400);
      // In its margin, under the chat's head, which stands over its top.
      await log.click({ position: { x: 20, y: 80 } });
      await page.keyboard.press("Control+Period");
      await pause(page, 500);
    },
  ),

  // The live line while things run: Working, its clock and tokens over a foreground `cargo test`.
  "chat-live-line": mock("demo,act,act-turn,open:m1", (page) =>
    pause(page, 5600),
  ),
  // The same at the window's smallest: its words show whole in the column the sheet gives them;
  // where they do not fit they give way with an ellipsis, and what is cut off stays unseen under
  // the shimmer.
  "chat-live-line-narrow": checked(
    "chat-live-line-narrow",
    "demo,act,act-turn,open:m1,narrow",
    async (page) => {
      await pause(page, 5600);
      const line = page.locator("[data-work-word]").last();
      const cut = await line.getAttribute("data-cut");
      if (cut === null) {
        same(
          "the live line, whole",
          await line.evaluate((el) => el.scrollWidth <= el.clientWidth + 0.5),
          true,
        );
        return;
      }
      same("the live line", cut, "end");
      same(
        "what is cut off",
        await line.locator(".hidden-part").evaluate((el) => getComputedStyle(el).visibility),
        "hidden",
      );
    },
  ),

  // The Workflow card (name, planned phases, the usage caution, Ultracode on).
  "workflow-card": mock("demo,wf,wf-card,open:m1", (page) => pause(page, 4200)),
  // Ctrl+. while background work runs (Esc never stops a turn): the turn stops, and the
  // background tasks, which the per-task stop spares, run on without a question.
  "activity-stop-key": mock("demo,act,act-turn,open:m1", async (page) => {
    await pause(page, 3000);
    await chatBox(page).focus();
    await page.keyboard.press("Control+Period");
    await pause(page, 700);
    if ((await page.getByRole("alertdialog").count()) > 0)
      throw new Error("Stop asked, yet the tasks run on");
  }),

  // A send to a chat whose CLI finishes background work: the refusal with Stop, then its confirm.
  "chat-bg-refusal": mock(
    "demo,bg-agent,bg-long,bg-refusal,open:m1",
    async (page) => {
      await pause(page, 600);
      await typeInComposer(page, "One more thing: run the linter.");
      await pause(page, 600);
    },
  ),
  "chat-bg-refusal-confirm": mock(
    "demo,bg-agent,bg-long,bg-refusal,open:m1",
    async (page) => {
      await pause(page, 600);
      await typeInComposer(page, "One more thing: run the linter.");
      await pause(page, 600);
      await page
        .locator('[data-refusal="backgroundWork"]')
        .getByRole("button", { name: "Stop it" })
        .click();
      await pause(page, 500);
    },
  ),

  // The idle ceiling held by a wakeup (the note), and a chat closed to make room.
  "chat-idle-held": mock("demo,bg-agent,bg-long,bg-held,open:m1", (page) =>
    pause(page, 1200),
  ),
  "chat-evicted": mock("demo,bg-evicted,open:m2", (page) => pause(page, 1200)),
};
