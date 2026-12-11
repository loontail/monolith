// What the scenes of scripts/ui/<area>.mjs share (scripts/ui-snapshot.mjs runs them).
// An area's file exports `scenes`:
//
//   export const scenes = {
//     name: async (page, tools) => {},                    the running app, as it is
//     name: mock('<flags>', async (page, tools) => {}),   the dev mocks with these flags
//     ...ref('<screen>', { flags, run, sizes }),          a screen of the reference, in both themes
//   };
//
// The flags are those of apps/desktop/src/lib/dev/mocks (FLAGS, and the ones with a value in
// index.ts). `tools`: `resize(width, height, scale?)` the window, `shot(name)` one more picture, and
// `out(file)` a path beside the pictures. A new file is found by itself; nothing lists it.

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { SCREENS, THEMES } from './reference.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Dependencies of the desktop app (the root package.json keeps scripts only).
const require = createRequire(join(root, 'apps', 'desktop', 'package.json'));

/** A scene over the dev mocks. */
export const mock = (mocks, run = async () => {}) => ({ mocks, run });

/**
 * A part of a screen of the reference: `ref:<id>` in Dusk and `ref-light:<id>` in Fog, on the mocks'
 * world `ref`, 1440 x 900, at half past seven in the evening. The screen's own flags (reference.mjs)
 * open its chat, tabs and panel. `flags` are the area's on top of them, `run(page, tools)` does what
 * only a click does, and `sizes` is what the page must measure (sizes.mjs `checkSizes`): one pixel
 * off fails the scene. Several areas can have parts of one screen; they are one scene.
 */
export function ref(id, { flags = '', run = async () => {}, sizes = {} } = {}) {
  if (!SCREENS.some((s) => s.id === id)) throw new Error(`${id} is no screen of the reference`);
  return Object.fromEntries(THEMES.map((t) => [`${t.prefix}:${id}`, { ref: id, flags, run, sizes }]));
}

export const pause = (page, ms = 250) => page.waitForTimeout(ms);

// ---- Checks ----

/** A scene that must get there: what it finds wrong fails the run. */
export const checked = (name, mocks, run) =>
  mock(mocks, async (page, tools) => {
    try {
      await run(page, tools);
    } catch (e) {
      process.exitCode = 1;
      console.log(`ui-snapshot: FAIL ${name}`);
      console.log(
        `    ${String(e?.message ?? e)
          .split('\n')
          .slice(0, 4)
          .join('\n    ')}`,
      );
    }
  });

/** Throws when something is not what it should be. */
export function same(what, is, should) {
  const [a, b] = [JSON.stringify(is), JSON.stringify(should)];
  if (a !== b) throw new Error(`${what}: ${a}, not ${b}`);
}

/**
 * The colour the page shows at (`x`, `y`), CSS px from the window's corner, as [r, g, b]: what is
 * painted there, every layer over each other, without moving the pointer.
 */
export async function pixel(page, x, y) {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  // The image data are the IDAT chunks after the 8-byte signature; its first row starts with its
  // filter byte, which leaves the row's first pixel as it is whatever the filter.
  const data = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') data.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const rows = inflateSync(Buffer.concat(data));
  return [rows[1], rows[2], rows[3]];
}

/** Keys, one after another. */
export const press = async (page, ...keys) => {
  for (const key of keys) {
    await page.keyboard.press(key);
    await pause(page, 120);
  }
};

/**
 * Starts counting what cut texts (`[data-cut-text]`) say of their cut, frame by frame: each one that
 * comes, and each change of its `data-cut`. `cutFlips` reads what was counted.
 */
export const watchCuts = (page) =>
  page.evaluate(() => {
    window.__cuts?.observer.disconnect();
    const seen = { frame: 0, log: [], observer: null };
    window.__cuts = seen;
    const tick = () => {
      seen.frame++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    const ids = new WeakMap();
    let made = 0;
    const note = (el) => {
      if (!ids.has(el)) ids.set(el, made++);
      seen.log.push({ id: ids.get(el), frame: seen.frame, cut: el.getAttribute('data-cut') });
    };
    seen.observer = new MutationObserver((records) => {
      for (const r of records)
        if (r.type === 'attributes') note(r.target);
        else
          for (const node of r.addedNodes)
            if (node instanceof HTMLElement)
              for (const el of [node, ...node.querySelectorAll('[data-cut-text]')])
                if (el.hasAttribute('data-cut-text')) note(el);
    });
    seen.observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-cut'],
    });
  });
/**
 * The cut texts that were cut and then whole again since `watchCuts` with their text: an ellipsis
 * that blinked as a view laid out.
 */
export const cutFlips = (page) =>
  page.evaluate(() => {
    const seen = window.__cuts;
    seen.observer.disconnect();
    const byId = new Map();
    for (const entry of seen.log) byId.set(entry.id, [...(byId.get(entry.id) ?? []), entry]);
    return [...byId.values()]
      .filter((list) => list.some((e) => e.cut) && list.at(-1).cut === null)
      .map((list) => list.map((e) => `f${e.frame}:${e.cut ?? 'whole'}`).join(' '));
  });

/**
 * Reloads the page with every read of layout or style by the page's own scripts (not Playwright's,
 * which run in a world of their own) written down where it reads an element of a view kept behind
 * another tab (`data-kept`): such a read makes the engine lay out what it skips. `keptReads` gives
 * what was read since the last time it was asked, by what and where.
 */
export async function watchKeptReads(page) {
  await page.addInitScript(() => {
    const reads = new Map();
    window.__keptReads = reads;
    const kept = (el) => el instanceof Element && el.closest('[data-kept] *') !== null;
    const note = (api, el) => {
      if (!kept(el)) return;
      const data = [...el.attributes].filter((a) => a.name.startsWith('data-')).map((a) => a.name);
      const at = (new Error().stack ?? '').split('\n')[3]?.trim() ?? '';
      const key = `${api} of ${el.tagName.toLowerCase()}[${data.join(',')}] ${at}`;
      reads.set(key, (reads.get(key) ?? 0) + 1);
    };
    for (const key of ['getBoundingClientRect', 'getClientRects']) {
      const read = Element.prototype[key];
      Element.prototype[key] = function (...args) {
        note(key, this);
        return read.apply(this, args);
      };
    }
    const getters = [
      [HTMLElement.prototype, ['offsetWidth', 'offsetHeight', 'offsetTop', 'offsetLeft']],
      [Element.prototype, ['clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight', 'scrollTop', 'scrollLeft']],
    ];
    for (const [proto, keys] of getters)
      for (const key of keys) {
        const own = Object.getOwnPropertyDescriptor(proto, key);
        Object.defineProperty(proto, key, {
          ...own,
          get() {
            note(key, this);
            return own.get.call(this);
          },
        });
      }
    const style = window.getComputedStyle;
    window.getComputedStyle = function (el, ...rest) {
      note('getComputedStyle', el);
      return style.call(this, el, ...rest);
    };
  });
  await page.reload();
}
export const keptReads = (page) =>
  page.evaluate(() => {
    const out = [...window.__keptReads].map(([what, n]) => `${n} × ${what}`);
    window.__keptReads.clear();
    return out;
  });

/**
 * Starts writing down, frame by frame, what a `Handover` (`box`, its element) shows: whether one of
 * its views is seen, and how far its spinner faded in. `handoverBlinks` reads what was written.
 */
export const watchHandover = (page, box) =>
  page.evaluate((selector) => {
    const seen = { frames: [], on: true };
    window.__handover = seen;
    const tick = (now) => {
      if (!seen.on) return;
      const el = document.querySelector(selector);
      const views = el ? [...el.querySelectorAll(':scope > [data-handover-view]')] : [];
      const spinner = el?.querySelector(':scope > [data-steady-late] .late');
      seen.frames.push({
        at: now,
        view: views.some((v) => getComputedStyle(v).visibility === 'visible'),
        spinner: spinner ? Number(getComputedStyle(spinner).opacity) : 0,
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, box);
/**
 * What blinked since `watchHandover`: frames that showed neither a view nor a spinner that faded
 * in, and a spinner alone for less than `alone` ms before a view came back.
 */
export const handoverBlinks = (page, alone) =>
  page.evaluate((least) => {
    const seen = window.__handover;
    seen.on = false;
    const out = [];
    const { frames } = seen;
    frames.forEach((f, i) => {
      if (!f.view && f.spinner < 0.9) out.push(`frame ${i}: no view, the spinner at ${f.spinner.toFixed(2)}`);
    });
    for (let i = 0; i < frames.length; i++) {
      if (frames[i].view) continue;
      let end = i;
      while (end < frames.length && !frames[end].view) end++;
      if (end < frames.length && frames[end].at - frames[i].at < least)
        out.push(`frames ${i}-${end - 1}: the spinner alone ${Math.round(frames[end].at - frames[i].at)} ms`);
      i = end;
    }
    return { frames: frames.length, out };
  }, alone);

// ---- Search, Settings ----

export const openSearch = async (page, text = '') => {
  await page.keyboard.press('Control+KeyK');
  await pause(page);
  if (text) await page.keyboard.type(text);
  await pause(page);
};
/**
 * Search's "Check out a branch" in the Git tab: the branch menu opens under the graph head's Branch
 * tool, which this gives back (what the list hangs from).
 */
export const openBranches = async (page) => {
  await openSearch(page, 'Check out a branch');
  await page.keyboard.press('Enter');
  await page.locator('[data-git-branches]').waitFor();
  return page.locator('[data-git-tab] [data-git-toolbar] [data-git-tool="branch"]');
};
/**
 * The refs of the Git tab, in the graph head's Filters: the popover of their groups opened where it
 * is not, and `group`'s list beside its row (local branches unless asked), given back. The pointer
 * leaves the tool, which a picture shows latched.
 */
export const openRefs = async (page, group = 'local') => {
  const refs = page.locator(`[data-git-refs-side="${group}"] [data-git-refs]`);
  if (!(await refs.isVisible())) {
    if (!(await page.locator('[data-git-refs-pop]').isVisible()))
      await page.locator('[data-git-tab] [data-git-tool="filters"]').click();
    await page.locator(`[data-git-refs-pop] [data-git-refs-group="${group}"]`).click();
    await refs.waitFor();
    await page.waitForTimeout(250);
  }
  return refs;
};
export const openSettings = async (page, section) => {
  // Once the window is there it hears keys.
  await page.locator('[data-tab-id]').first().waitFor({ timeout: 20_000 });
  await page.keyboard.press('Control+Comma');
  await page.locator('[data-settings]').waitFor();
  await pause(page);
  if (section) await page.locator('[data-settings]').getByRole('tab', { name: section, exact: true }).click();
  await pause(page);
};
/** The Inbox's page in the centre: the side bar's Inbox row opens it. */
export const openInbox = async (page) => {
  await page.locator('[data-side-row="inbox"]').click();
  await page.locator('[data-inbox]').first().waitFor({ timeout: 5000 });
};
/** Link an AI account, from Search. */
export const openLink = async (page) => {
  await openSearch(page, 'link an ai account');
  await page.keyboard.press('Enter');
  await page.locator('[data-link-account]').waitFor();
  await pause(page, 400);
};

// ---- The question before the user's own setup ----

/**
 * A double-click on a button that leads to "Change your own setup?" must stop at that question,
 * as one gesture, with a slower click in the same place and with Enter held afterwards.
 * `asks` is the dialog at the question. Throws otherwise.
 */
export const expectQuestionStays = async (page, button, asks) => {
  const ready = () => page.waitForFunction((sel) => document.querySelector(sel)?.disabled === false, button);
  const here = async (what) => {
    if (!(await page.locator(asks).count())) throw new Error(`the question did not stay: ${what}`);
  };
  await page.locator(button).waitFor();
  await ready();
  const box = await page.locator(button).boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.dblclick(x, y);
  await here('double-click');
  await pause(page, 450);
  await page.mouse.click(x, y);
  for (let i = 0; i < 12; i++) await page.keyboard.press('Enter');
  await pause(page, 1200);
  await here('slow click and Enter');
};
/** One click on it moves the focus to the question's safe button. */
export const expectSafeFocus = async (page, button, asks) => {
  await page.locator(button).waitFor();
  await page.waitForFunction((sel) => document.querySelector(sel)?.disabled === false, button);
  await page.locator(button).click();
  await page.locator(asks).waitFor();
  if (!(await page.evaluate(() => document.activeElement?.hasAttribute('data-safe') ?? false)))
    throw new Error('the focus is not on the safe button');
};

// ---- The side bar, the right panel ----

/**
 * Shows a project's chats in the side bar: its row in the switcher, or (without `id`) the first row.
 */
export const pickProject = async (page, id) => {
  await page.locator('[data-side-bar] [data-side-row="project"]').click();
  const rows = page.locator('[data-project-switch] [data-pick-row]');
  await (id === undefined ? rows.first() : rows.and(page.locator(`[data-value="${id}"]`))).click();
  await pause(page);
};
/** The rows of the chats in the side bar; the switcher's first project is picked when none shows. */
export const chatRows = async (page) => {
  // Right after a reload the side bar still reads its lists.
  await page.locator('[data-side-list]').waitFor({ timeout: 15_000 });
  const rows = page.locator('[data-side-list] [data-chat-row]');
  if ((await rows.count()) === 0) await pickProject(page);
  return rows;
};
/** Opens the nth chat of the side bar. */
export const openFirstChat = async (page, nth = 0) => {
  await (await chatRows(page)).nth(nth).click();
  await pause(page);
};
/**
 * A view of the right panel (`agents`, `changes`, `files`, `context`; beside Git also `commit`,
 * Commit details), by its button in the frame row, and a page of it by name, picked in the menu its
 * head names the page with (Context: `Loaded`, `Log`, `Session`).
 */
export const openPanel = async (page, id, inner) => {
  const panel = page.locator('aside[data-panel]');
  const open = (await panel.count()) > 0 ? await panel.getAttribute('data-panel') : null;
  // The frame row's buttons: the one on screen.
  if (open !== id) await page.locator(`[data-panel-button="${id}"]:visible`).first().click();
  await panel.waitFor();
  if (inner) {
    await panel.locator('[data-context-pages]').click();
    await page.getByRole('menuitemradio', { name: inner, exact: true }).click();
  }
  await pause(page, 300);
};
/** The Files panel with crates/monolith-pty open. */
export const openFiles = async (page) => {
  await openPanel(page, 'files');
  for (const dir of [
    'crates',
    'crates/monolith-pty',
    'crates/monolith-pty/src',
    'crates/monolith-pty/tests',
  ]) {
    const row = page.locator(`[data-file-row="${dir}"]`);
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
    await pause(page, 200);
  }
};

// ---- The chat ----

/** New chat's message box, found by its label. */
export const homeBox = (page) => page.locator('textarea[aria-label="Task"]');
/** The chat's message box. */
export const chatBox = (page) => page.locator('textarea[aria-label="Message"]');
export const typeInComposer = async (page, text) => {
  await chatBox(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await pause(page, 500);
};
/** New chat: type a task and press Enter (the start and its first message are this one key). */
export const startFromHome = async (page, text, wait) => {
  await homeBox(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await pause(page, wait);
};
/**
 * Opens the chip menu whose button's name starts with `name`, then picks the row named `item`. A
 * pick that leaves its menu open (a model, with the effort under it) closes it with Esc.
 */
export const pickChip = async (page, name, item) => {
  await page.getByRole('button', { name: new RegExp(`^${name}:`) }).click();
  await pause(page);
  await page.getByRole('menuitemradio', { name: item }).first().click();
  await pause(page, 300);
  if ((await page.locator('[role="menu"][data-state="open"]').count()) > 0) {
    await page.keyboard.press('Escape');
    await pause(page, 300);
  }
};
/** Ultracode on or off: its switch under the effort, in the menu of the model plate (in `within`). */
export const toggleUltracode = async (page, within = '') => {
  await page.locator(`${within} [data-chip="model"]`.trim()).click();
  await pause(page);
  await page.getByRole('menuitemcheckbox', { name: /^Ultracode/u }).click();
  await pause(page, 300);
};
export const openModeMenu = async (page) => {
  await pause(page, 500);
  await page.getByRole('button', { name: /^Permission mode:/ }).click();
  await pause(page);
};
export const openChatMenu = async (page) => {
  await page.getByRole('button', { name: 'Chat menu' }).click();
  await pause(page);
};
/** An item of the chat menu, picked. */
export const chatMenuItem = async (page, name) => {
  await openChatMenu(page);
  await page.getByRole('menuitem', { name }).click();
};
/** The chat's title as a field in place in its tab, with F2 on the tab. */
export const renameChat = async (page) => {
  await page.locator('[data-tab-kind="chat"]').focus();
  await page.keyboard.press('F2');
  await page.locator('[data-chat-title] input').waitFor();
};
/** Scrolls the conversation to a fraction of its height, as the user would. */
export const scrollChat = async (page, fraction) => {
  for (let i = 0; i < 3; i++) {
    await page.evaluate((f) => {
      const el = document.querySelector('[role="log"][aria-label="Conversation"]');
      if (!el) return;
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }));
      el.scrollTop = (el.scrollHeight - el.clientHeight) * f;
    }, fraction);
    await pause(page, 250);
  }
};
/** A step of opened work by its kind (`read`, `edit`, `bash`, `agent`, …), with these words. */
export const step = (page, kind, text) => {
  const steps = page.locator(`[data-step="${kind}"]`);
  return text ? steps.filter({ hasText: text }) : steps;
};
/** Opens the last step of `kind` with these words in place, where it opens. */
export const openStep = async (page, kind, text) => {
  const toggle = step(page, kind, text).last().locator('[data-step-toggle][aria-expanded="false"]');
  if ((await toggle.count()) > 0) await toggle.click();
  await pause(page, 200);
};
/** Opens the step of `kind` with these words and shows its body whole: its own "Show all". */
export const showWhole = async (page, kind, text) => {
  await openStep(page, kind, text);
  const more = step(page, kind, text).last().locator('[data-step-more][aria-expanded="false"]');
  if ((await more.count()) > 0) await more.click();
  await pause(page, 200);
};
/** Opens every folded line of work of the conversation on screen, the last first. */
export const openWork = async (page) => {
  // Once its rows are there: a chat still being read has no lines yet.
  await page.locator('[role="log"][aria-label="Conversation"] [data-key]').first().waitFor();
  const lines = page.locator('[role="log"][aria-label="Conversation"] [data-work-line][aria-expanded="false"]');
  for (let n = await lines.count(); n > 0; n--) {
    await lines.last().click();
    await pause(page, 200);
  }
};
/** The longest frame while `run` goes on, ms. */
export const longestFrame = async (page, run, ms = 1000) => {
  await page.evaluate(() => {
    window.__frames = [];
    let last = performance.now();
    const tick = (now) => {
      window.__frames.push(now - last);
      last = now;
      if (window.__frames.length < 600) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await run();
  await pause(page, ms);
  return page.evaluate(() => Math.max(...window.__frames.slice(1)));
};
/** Scrolls the windowed conversation up from its end until `locator` is rendered. */
export const findInChat = async (page, locator) => {
  for (const at of [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0]) {
    if ((await locator.count()) > 0) break;
    await scrollChat(page, at);
    await pause(page, 200);
  }
  const found = locator.last();
  await found.scrollIntoViewIfNeeded();
  return found;
};
/** Scrolls the first element matching `selector` to the top of its scroll box. */
export const scrollToTop = async (page, selector) => {
  await page
    .locator(selector)
    .first()
    .evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await pause(page, 300);
};
/** A small generated image (a dark frame with lines), attached through the file input. */
export const attachImage = async (page) => {
  const { Resvg } = require('@resvg/resvg-js');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200">
    <rect width="320" height="200" fill="#0b0b0b"/>
    <rect x="16" y="16" width="288" height="168" rx="10" fill="none" stroke="#6a9ff2" stroke-width="2"/>
    ${[0, 1, 2, 3, 4]
      .map(
        (i) =>
          `<rect x="32" y="${40 + i * 26}" width="${200 - i * 28}" height="10" rx="5" fill="#d4d4d4" opacity="${0.8 - i * 0.12}"/>`,
      )
      .join('')}
    <rect x="248" y="150" width="40" height="18" rx="4" fill="#ff6f61"/>
  </svg>`;
  const buffer = Buffer.from(new Resvg(svg).render().asPng());
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: 'frame.png', mimeType: 'image/png', buffer });
  await pause(page, 400);
};
/**
 * The time between animation frames over `count` frames, ms: its 95th percentile and the longest
 * (from the second frame on: the first counts from the call).
 */
export const frameTimes = (page, count) =>
  page.evaluate(
    (n) =>
      new Promise((resolve) => {
        const times = [];
        let last = performance.now();
        const tick = (now) => {
          times.push(now - last);
          last = now;
          if (times.length < n) requestAnimationFrame(tick);
          else {
            const max = Math.max(...times.slice(1));
            times.sort((a, b) => a - b);
            resolve({ p95: times[Math.floor(times.length * 0.95)], max });
          }
        };
        requestAnimationFrame(tick);
      }),
    count,
  );
/** The 95th percentile of the time between animation frames, over `count` frames. */
export const framesP95 = async (page, count) => (await frameTimes(page, count)).p95;

/** The time between animation frames while `run` runs, ms: its 95th percentile and the longest. */
export async function framesWhile(page, run) {
  await page.evaluate(() => {
    const times = [];
    let last = performance.now();
    let on = true;
    const tick = (now) => {
      times.push(now - last);
      last = now;
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    window.__framesDone = () => {
      on = false;
      return times.slice(1);
    };
  });
  await run();
  const times = await page.evaluate(() => window.__framesDone());
  const max = Math.max(...times);
  times.sort((a, b) => a - b);
  return { p95: times[Math.floor(times.length * 0.95)] ?? 0, max, frames: times.length };
}

/** The page's script time while `run` runs, ms (`Performance.getMetrics`). */
export async function scriptTime(page, run) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const script = async () =>
    (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'ScriptDuration').value;
  const before = await script();
  await run();
  const after = await script();
  await cdp.detach();
  return (after - before) * 1000;
}

/**
 * The page's tasks that ran a timer (`TimerFire`) or the animation frame's callbacks
 * (`FireAnimationFrame`) while `run` runs, ms each, longest last: the callbacks with the microtasks
 * after them (a store's update and Svelte's effects), without the style, layout and paint of the frame.
 */
export async function tasksOf(page, run, event = 'TimerFire') {
  const browser = page.context().browser();
  await browser.startTracing(page, { categories: ['toplevel', 'devtools.timeline', 'blink.user_timing'] });
  await page.evaluate(() => performance.mark('timers-start'));
  await run();
  const { traceEvents } = JSON.parse((await browser.stopTracing()).toString());
  const start = traceEvents.find((e) => e.name === 'timers-start');
  if (!start) throw new Error('the trace has no start');
  const main = (e) => e.pid === start.pid && e.tid === start.tid && e.ts > start.ts;
  // A task is told by several events, one inside the other (`RunTask`, `…::RunTask`): the outer one.
  const tasks = [];
  for (const e of traceEvents
    .filter((t) => main(t) && t.ph === 'X' && t.name.endsWith('RunTask'))
    .sort((a, b) => a.ts - b.ts || b.dur - a.dur)) {
    const outer = tasks.at(-1);
    if (!outer || e.ts >= outer.ts + outer.dur) tasks.push(e);
  }
  const fired = traceEvents.filter((e) => main(e) && e.name === event);
  return tasks
    .filter((t) => fired.some((f) => f.ts >= t.ts && f.ts <= t.ts + t.dur))
    .map((t) => t.dur / 1000)
    .sort((a, b) => a - b);
}

// ---- The running app (live-*) ----

/** The first chat of the first project. */
export const openLatestChat = async (page) => {
  await openFirstChat(page);
  await pause(page, 2500);
};
/** The first chat of the side bar that is (or is not) a worktree chat. */
export const openLiveChat = async (page, worktree) => {
  const rows = await chatRows(page);
  for (let i = 0; i < (await rows.count()); i++) {
    await rows.nth(i).click();
    await pause(page, 2500);
    // The chat's head names the branch of a worktree.
    const inWorktree = (await page.locator('[data-worktree-badge]').count()) > 0;
    if (worktree === undefined || worktree === inWorktree) return;
  }
  throw new Error(`no chat ${worktree ? 'in' : 'outside'} a worktree`);
};
/**
 * A chat of UI_SNAPSHOT_PROJECT's project (its name is the folder's), then the Changes
 * panel's repositories. Nothing is typed or sent.
 */
export const openGitPanel = async (page) => {
  const folder = process.env.UI_SNAPSHOT_PROJECT;
  if (!folder) throw new Error('set UI_SNAPSHOT_PROJECT to a scratch folder with repositories');
  const name = folder.split('\\').pop();
  const row = page.getByRole('button', { name, exact: true });
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  await pause(page);
  // Its first chat is the row after its name.
  await row.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await pause(page, 1200);
  await openPanel(page, 'changes');
  // The first ask lists the repositories: the panel shows one, or why there is none.
  await page
    .locator('[data-git-pane="panel"], [data-panel="changes"] [data-git-state]:not([data-git-state="looking"])')
    .first()
    .waitFor({ timeout: 30_000 });
  await pause(page, 800);
};
/** The Git tab of the project of the chat in view (Ctrl+Shift+G), with its first rows. */
export const openGitTab = async (page) => {
  await openGitPanel(page);
  await page.keyboard.press('Control+Shift+KeyG');
  await page.locator('[data-git-tab]:visible [data-git-rows] [data-git-row]').nth(2).waitFor({ timeout: 30_000 });
  await pause(page, 600);
};
/** Shows the Windows user name as `user` in the page's text and tooltips (committed pictures). */
export const redactUser = async (page) => {
  const name = process.env.USERNAME;
  if (!name) return;
  await page.evaluate((user) => {
    const swap = (s) => s.split(user).join('user');
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode())
      if (n.nodeValue?.includes(user)) n.nodeValue = swap(n.nodeValue);
    for (const name of ['title', 'data-tip', 'aria-description'])
      for (const el of document.querySelectorAll(`[${name}]`))
        el.setAttribute(name, swap(el.getAttribute(name) ?? ''));
  }, name);
};
/** The scratch project's file in the editor, from the Files panel. */
export const openEditorFile = async (page, path) => {
  await openLatestChat(page);
  await openPanel(page, 'files');
  await pause(page, 800);
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) {
    // A folder the tree still shows expanded (or is still loading) must not be toggled shut.
    const folder = page.locator(`[data-file-row="${parts.slice(0, i).join('/')}"]`);
    await folder.waitFor({ timeout: 15_000 });
    await pause(page, 1000);
    if (!(await page.locator(`[data-file-row="${parts.slice(0, i + 1).join('/')}"]`).count()))
      await folder.click();
    await pause(page, 600);
  }
  await page.locator(`[data-file-row="${path}"]`).dblclick({ timeout: 15_000 });
  await page.locator('[data-file-edit] .cm-content').waitFor({ timeout: 10_000 });
  await pause(page, 500);
};
/** The server runs and has published (a real one answers nothing useful while it indexes). */
export const waitForServer = async (page) => {
  await page.locator('[data-lsp="running"]').first().waitFor({ timeout: 60_000 });
  await page.locator('[data-file-edit] .cm-lintRange-error').first().waitFor({ timeout: 90_000 });
  await pause(page, 800);
};
/** The viewport point of `word` in the editor (its first occurrence, plus `shift` characters). */
const wordPoint = (page, word, shift = 1) =>
  page.evaluate(
    ([w, d]) => {
      const content = document.querySelector('[data-file-edit] .cm-content');
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      const text = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) text.push(n);
      const all = text.map((n) => n.textContent).join('');
      let at = all.indexOf(w);
      if (at < 0) throw new Error(`${w} is not on screen`);
      at += d < 0 ? w.length + d : d;
      for (const n of text) {
        if (at < n.textContent.length) {
          const r = document.createRange();
          r.setStart(n, at);
          r.setEnd(n, at + 1);
          const b = r.getBoundingClientRect();
          return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
        }
        at -= n.textContent.length;
      }
      throw new Error('no point');
    },
    [word, shift],
  );
export const hoverWord = async (page, word) => {
  const p = await wordPoint(page, word, 2);
  await page.mouse.move(p.x - 20, p.y - 20);
  await page.mouse.move(p.x, p.y, { steps: 4 });
};
export const clickAfterWord = async (page, word, shift = -1) => {
  const p = await wordPoint(page, word, shift);
  await page.mouse.click(p.x, p.y);
  await pause(page, 200);
};

/**
 * Puts `__wordsEnd(el, below)` in the page: how far right the words in `el` show, client px, their
 * text's line boxes as far as what clips them lets them show and a cut text's to its box's end
 * (below `below` alone), -Infinity where none show. What a row shows over its end under the pointer
 * fades its words only where they reach the fade, 20 px before it (`data-over-clear` where they end
 * before it): a mask draws them without the screen's subpixel smoothing.
 */
export const measureWords = (page) =>
  page.evaluate(() => {
    window.__wordsEnd = (el, below = -Infinity) => {
      let end = -Infinity;
      const range = document.createRange();
      const walk = (node, clip) => {
        for (const kid of node.childNodes) {
          if (kid.nodeType === Node.TEXT_NODE) {
            if (!kid.nodeValue.trim()) continue;
            range.selectNodeContents(kid);
            for (const r of range.getClientRects())
              if (r.width > 0 && r.bottom > below + 0.5) end = Math.max(end, Math.min(r.right, clip));
          } else if (kid.nodeType === Node.ELEMENT_NODE) {
            const style = getComputedStyle(kid);
            if (style.opacity === '0' || style.display === 'none' || style.clipPath !== 'none') continue;
            const box = kid.getBoundingClientRect();
            if (kid.hasAttribute('data-cut')) {
              if (box.bottom > below + 0.5) end = Math.max(end, Math.min(box.right, clip));
            } else walk(kid, style.overflowX === 'visible' ? clip : Math.min(clip, box.right));
          }
        }
      };
      walk(el, Infinity);
      return end;
    };
  });

/**
 * Throws unless the capitals of the first words in `selector` (a popover) stand as far under its top
 * as its padding there (its words as far from its side), within a pixel.
 */
export async function expectCapsAtPadding(page, selector, what) {
  const { caps, padding } = await capsUnderTop(page, selector);
  if (Math.abs(caps - padding) > 1) throw new Error(`${what}: its capitals ${caps} px under its top, not ${padding}`);
}

/**
 * How far the capitals of the first words in `selector` (a popover) stand under its top, px, to a
 * tenth (the top of their line as the font draws an H there), and its padding over them.
 */
export const capsUnderTop = (page, selector) =>
  page
    .locator(selector)
    .first()
    .evaluate((panel) => {
      const walk = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
      let node = walk.nextNode();
      while (node && !node.nodeValue.trim()) node = walk.nextNode();
      if (!node) return null;
      const style = getComputedStyle(node.parentElement);
      const range = document.createRange();
      range.selectNodeContents(node);
      const line = range.getClientRects()[0];
      const pen = document.createElement('canvas').getContext('2d');
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const h = pen.measureText('H');
      const font = h.fontBoundingBoxAscent + h.fontBoundingBoxDescent;
      const caps = line.top + (line.height - font) / 2 + h.fontBoundingBoxAscent - h.actualBoundingBoxAscent;
      return {
        caps: Math.round((caps - panel.getBoundingClientRect().top) * 10) / 10,
        padding: parseFloat(getComputedStyle(panel).paddingTop),
      };
    });
