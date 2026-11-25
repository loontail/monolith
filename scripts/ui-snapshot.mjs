#!/usr/bin/env node
// Captures what the Monolith UI shows (brief 12.7). Debug builds only: start the app with
// MONOLITH_DEV_CDP=1 so its main webview listens for CDP on 127.0.0.1:9222, then run
//
//   node scripts/ui-snapshot.mjs [--port=<cdp port>] [--name=<prefix>] [--wait=<ms>] [--no-reload]
//                                [--size=<width>x<height>]
//                                [--click=<css>] [--hover=<css>] [--press=<key, e.g. Control+Comma>]
//                                [--type=<text>] [--select=<css>::<value>] ...
//   node scripts/ui-snapshot.mjs --scenario=<name>[,<name>...] | --scenario=all | --list
//   node scripts/ui-snapshot.mjs --scenario=mocks   (every scenario that uses the dev mocks)
//   node scripts/ui-snapshot.mjs --scenario=design:*   (every scenario whose name starts so)
//   node scripts/ui-snapshot.mjs --mocks=<flags> [actions]   (one capture with the dev mocks)
//   node scripts/ui-snapshot.mjs --launch=<url> --scenario=...   (a headless Edge of its own at
//       <url>, e.g. a Vite dev server: dev-mock captures without a Tauri build)
//   ... --look=theme:light,text:large,font:consolas   (dev mocks: the look to capture in)
//   ... --out=<folder>   (instead of target/ui)   ... --contrast   (lists text under 4.5:1)
//   ... --focus   (lists controls whose keyboard focus cannot be seen)
//
// Every capture also counts the text under 12 px: there must be none (scripts/lib/ui-checks.mjs).
//
// --port picks the CDP port of an app started with MONOLITH_DEV_CDP_PORT (a second app beside
// the user's, roadmap 2.1); the default is 9222, the user app's.
//
// Writes to target/ui/ (git-ignored):
//   <prefix>screenshot.png  the window content
//   <prefix>dom.txt         the visible text (document.body.innerText)
//   <prefix>aria.txt        the accessibility tree (roles and names)
//   <prefix>console.txt     console messages and CSP violations seen during the run
// By default the page is reloaded first so load-time messages (CSP errors) are captured.
// Actions run in the order given, after the load. A scenario is a named sequence of
// actions (see SCENARIOS) and uses its name as the prefix; each starts from a reload.
// --size emulates a viewport (e.g. 900x560, the window's minimum) for the capture only.
// Scenarios with `mocks` load the page with `?devMocks=<flags>`: the debug build's dev
// mocks (apps/desktop/src/lib/dev) stand in for the core and the session runtime, so every
// sessions-UI state can be captured without a CLI. Nothing is sent anywhere but 127.0.0.1.

import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CDP_PORT, portFrom } from './lib/dev-ports.mjs';
import { hiddenFocus, lowContrast, smallText } from './lib/ui-checks.mjs';
import designScenes from './ui/design.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// playwright-core is a devDependency of the desktop app (root package.json keeps scripts only).
const require = createRequire(join(root, 'apps', 'desktop', 'package.json'));
const { chromium } = require('playwright-core');

const args = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const waitMs = Number(option('wait') ?? 800);
const reload = !args.includes('--no-reload');
let cdpPort;
try {
  cdpPort = portFrom(option('port'), '--port') ?? DEFAULT_CDP_PORT;
} catch (e) {
  console.error(`ui-snapshot: ${e.message}`);
  process.exit(2);
}
const endpoint = `http://127.0.0.1:${cdpPort}`;
const outDir = join(root, option('out') ?? join('target', 'ui'));
/** Dev-mock flags of the look (theme, text size, code font) added to every mock scenario. */
const lookFlags = option('look');
const checkContrast = args.includes('--contrast');
const checkFocus = args.includes('--focus');

// UI actions, run in the order given after the load.
const actions = args.flatMap((a) => {
  const match = /^--(click|hover|press|type|select)=(.*)$/s.exec(a);
  return match ? [{ kind: match[1], value: match[2] }] : [];
});

const pause = (page, ms = 250) => page.waitForTimeout(ms);
const openPalette = async (page, text = '') => {
  await page.keyboard.press('Control+KeyK');
  await pause(page);
  if (text) await page.keyboard.type(text);
  await pause(page);
};
const openSettings = async (page, section) => {
  await page.keyboard.press('Control+Comma');
  await pause(page);
  if (section) await page.getByRole('navigation', { name: 'Settings sections' }).getByText(section).click();
  await pause(page);
};
/** AI-4: the rows "Window" and "Notify when" of Settings › General. */
const showLifetimeRows = async (page) => {
  await openSettings(page, 'General');
  await page.locator('[data-settings-group="notify"]').scrollIntoViewIfNeeded();
  await pause(page, 400);
};
/** AI-4: what the core sends for a quit (chats of the mock world with a reason each). */
const askQuit = async (page, sessions) => {
  await page.evaluate((given) => {
    const of = (sessionId, title, ...busy) => ({ sessionId, title, busy });
    window.__monolithDevLifetime.quit(
      given ?? [
        of('m1', 'Map the session runtime', 'turn'),
        of('mr1', 'Keep the dev server up', 'background', 'schedule'),
        of('m2', '', 'card'),
        of('mx', 'Nightly audit', 'schedule'),
      ],
    );
  }, sessions);
  await page.locator('[data-quit]').waitFor({ timeout: 10_000 });
  await pause(page, 400);
};
/** AI-4: a file with an edit that no save takes (flag `write-fails`). */
const dirtyFile = async (page) => {
  await pause(page, 600);
  await openFiles(page);
  await page.locator('[data-file-row="crates/monolith-pty/src/lib.rs"]').dblclick();
  await page.locator('[data-editor-pane] .cm-content').waitFor({ timeout: 10_000 });
  await page.locator('[data-editor-pane] .cm-content').click();
  await page.keyboard.type('// edited');
  await pause(page, 1600);
};
/** Settings › Accounts › <account> › Extensions (W4-06). */
const openLibrary = async (page, account = 'Work') => {
  await openSettings(page, 'Accounts');
  await page.getByRole('button', { name: `Actions for ${account}`, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Extensions…' }).click();
  await pause(page, 500);
};
const loadLibrary = async (page, account) => {
  await openLibrary(page, account);
  await page.locator('[data-library-load]').click();
  await pause(page, 600);
};
/** MCP servers of an account's library, its registries, a search, an entry (W4-07). */
const openServers = async (page, account) => {
  await openLibrary(page, account);
  await page.locator('[data-library-tab="servers"]').click();
  await pause(page, 300);
};
const openRegistries = async (page, account) => {
  await openServers(page, account);
  await page.locator('[data-mcp-browse-open]').click();
  await pause(page, 300);
};
const searchRegistry = async (page, account) => {
  await openRegistries(page, account);
  await page.locator('[data-mcp-search]').click();
  await pause(page, 600);
};
const fillEntry = async (page, account) => {
  await searchRegistry(page, account);
  await page.locator('[data-mcp-entry-add="io.example/weather"]').click();
  await page.locator('[data-mcp-input="env:WEATHER_API_KEY"] input').fill('not-a-real-value');
  await pause(page, 300);
};
const reviewEntry = async (page, account) => {
  await fillEntry(page, account);
  await page.locator('[data-mcp-review]').click();
  // Longer than the store's READ_MS: a click sooner runs nothing.
  await pause(page, 800);
};
/**
 * A double-click on a button that leads to "Change your own setup?" must stop at that question,
 * as one gesture, with a slower click in the same place and with Enter held afterwards (D5).
 * `asks` is the dialog at the question. Throws otherwise.
 */
const expectQuestionStays = async (page, button, asks) => {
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
const expectSafeFocus = async (page, button, asks) => {
  await page.locator(button).waitFor();
  await page.waitForFunction((sel) => document.querySelector(sel)?.disabled === false, button);
  await page.locator(button).click();
  await page.locator(asks).waitFor();
  if (!(await page.evaluate(() => document.activeElement?.hasAttribute('data-safe') ?? false)))
    throw new Error('the focus is not on the safe button');
};
const setTheme = async (page, name) => {
  await openPalette(page, `theme ${name}`);
  await page.keyboard.press('Enter');
  await pause(page, 400);
};
// W4-10: the scratch project's file in the editor, from the Files tree.
const openEditorFile = async (page, path) => {
  await SCENARIOS['live-chat'](page);
  if (!(await page.locator('[data-file-tree]').count())) await page.keyboard.press('Control+Alt+KeyB');
  await pause(page, 800);
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) {
    // A folder the tree still shows expanded (or is still loading) must not be toggled shut.
    const folder = page.locator(`[data-file-row="${parts.slice(0, i).join('/')}"]`);
    await folder.waitFor({ timeout: 15_000 });
    await pause(page, 1000);
    if (!(await page.locator(`[data-file-row="${parts.slice(0, i + 1).join('/')}"]`).count())) await folder.click();
    await pause(page, 600);
  }
  await page.locator(`[data-file-row="${path}"]`).dblclick({ timeout: 15_000 });
  await page.locator('[data-editor-pane] .cm-content').waitFor({ timeout: 10_000 });
  await pause(page, 500);
};
// The server runs and has published (a real one answers nothing useful while it indexes).
const waitForServer = async (page) => {
  await page.locator('[data-footer-lsp="running"]').first().waitFor({ timeout: 60_000 });
  await page.locator('[data-editor-pane] .cm-lintRange-error').first().waitFor({ timeout: 90_000 });
  await pause(page, 800);
};
// The viewport point of `word` in the editor (its first occurrence, plus `shift` characters).
const wordPoint = (page, word, shift = 1) =>
  page.evaluate(
    ([w, d]) => {
      const content = document.querySelector('[data-editor-pane] .cm-content');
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
const hoverWord = async (page, word) => {
  const p = await wordPoint(page, word, 2);
  await page.mouse.move(p.x - 20, p.y - 20);
  await page.mouse.move(p.x, p.y, { steps: 4 });
};
const clickAfterWord = async (page, word, shift = -1) => {
  const p = await wordPoint(page, word, shift);
  await page.mouse.click(p.x, p.y);
  await pause(page, 200);
};
const firstProject = (page) => page.locator('[aria-labelledby="projects-heading"] li').first();
const openProjectMenu = async (page, index = 0) => {
  const row = page.locator('[aria-labelledby="projects-heading"] ul > li').nth(index);
  await row.hover();
  await row.getByRole('button', { name: /^Actions for / }).click();
  await pause(page);
};
// The seeded demo data (crates/monolith-store/examples/seed_ui_demo.rs) has a project
// named "monolith" with seven live chats.
const expandMonolith = async (page) => {
  await page.getByRole('button', { name: 'monolith', exact: true }).click();
  await pause(page);
};
const openFirstChat = async (page, nth = 0) => {
  await expandMonolith(page);
  await page.locator('[aria-labelledby="projects-heading"] ul ul button[data-chat-row]').nth(nth).click();
  await pause(page);
};

// Sessions UI (dev mocks). Each mock scenario is { mocks: '<flags>', run }.
const mock = (mocks, run = async () => {}) => ({ mocks, run });
/** Forgets the sidebar's remembered expansions and "•" marks, then loads again. */
const freshSidebar = async (page) => {
  await page.evaluate(() => {
    for (const key of ['monolith.sidebar.expanded', 'monolith.sidebar.unseen']) localStorage.removeItem(key);
  });
  await page.reload({ waitUntil: 'load' });
  await pause(page, 900);
};
const openAccountMenu = async (page) => {
  await page.getByRole('button', { name: /^Account menu/ }).click();
  await pause(page);
};
/** Shows the side panel (when hidden) and picks one of its tabs by name. */
const openPanelTab = async (page, name) => {
  const tab = page.getByRole('tab', { name, exact: true }).first();
  if (!(await tab.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: 'Show side panel' }).click();
    await pause(page, 300);
  }
  await tab.click();
};

const typeInComposer = async (page, text) => {
  const box = chatBox(page);
  await box.click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await pause(page, 500);
};
const openAddAccount = async (page) => {
  await openPalette(page, 'add account');
  await page.keyboard.press('Enter');
  await pause(page, 600);
};
const openChatMenu = async (page) => {
  await page.getByRole('button', { name: 'Chat actions' }).click();
  await pause(page);
};
/** Opens the first chat of the sidebar that is (or is not) a worktree chat (live scenarios). */
const openLiveChat = async (page, worktree) => {
  const rows = page.locator('[aria-labelledby="projects-heading"] ul ul button[data-chat-row]');
  if ((await rows.count()) === 0) {
    await page.locator('[aria-labelledby="projects-heading"] button[aria-expanded="false"]').first().click();
    await pause(page);
  }
  const glyph = page.locator('[data-worktree-glyph]');
  await (worktree ? rows.filter({ has: glyph }) : rows.filter({ hasNot: glyph })).first().click();
  await pause(page, 2500);
};
/**
 * W4-04: the home composer of UI_SNAPSHOT_PROJECT's project (its name is the folder's), then
 * the context panel's Git view (Ctrl+Shift+G). Nothing is typed or sent.
 */
const openGitPanel = async (page) => {
  const folder = process.env.UI_SNAPSHOT_PROJECT;
  if (!folder) throw new Error('set UI_SNAPSHOT_PROJECT to a scratch folder with repositories');
  const name = folder.split('\\').pop();
  const row = page.getByRole('button', { name, exact: true });
  await row.hover();
  await page.getByRole('button', { name: `New chat in ${name}` }).click();
  await pause(page, 1200);
  // Git is listed once the project's repositories are known (the first ask lists them).
  const panel = page.locator('[data-git-panel] [data-git-repo]').first();
  for (let i = 0; i < 20 && !(await panel.isVisible().catch(() => false)); i++) {
    await page.keyboard.press('Control+Shift+KeyG');
    await pause(page, 1000);
  }
  await panel.waitFor({ timeout: 30_000 });
  await pause(page, 800);
};
/** Shows the Windows user name as `user` in the page's text and tooltips (committed pictures). */
const redactUser = async (page) => {
  const name = process.env.USERNAME;
  if (!name) return;
  await page.evaluate((user) => {
    const swap = (s) => s.split(user).join('user');
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue?.includes(user)) n.nodeValue = swap(n.nodeValue);
    for (const el of document.querySelectorAll('[title]')) el.setAttribute('title', swap(el.getAttribute('title') ?? ''));
  }, name);
};
const openModeMenu = async (page) => {
  await pause(page, 500);
  await page.getByRole('button', { name: /^Permission mode:/ }).click();
  await pause(page);
};
const signInStep = async (page) => {
  await openAddAccount(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  await pause(page, 1000);
};
const checkSignIn = async (page) => {
  await signInStep(page);
  await page.getByRole('button', { name: 'Check sign-in' }).click();
  await pause(page, 700);
};
/** Scrolls the windowed conversation up from its end until `locator` is rendered (W3-06b). */
const findInChat = async (page, locator) => {
  for (const at of [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0]) {
    if ((await locator.count()) > 0) break;
    await scrollChat(page, at);
    await pause(page, 200);
  }
  const found = locator.last();
  await found.scrollIntoViewIfNeeded();
  return found;
};
/** Scrolls the conversation to a fraction of its height, as the user would. */
const scrollChat = async (page, fraction) => {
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
/** A small generated image (a dark frame with lines), attached through the file input. */
const attachImage = async (page) => {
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
/** Home: type a task and press Enter (the start and its first message are this one key). */
/** Scrolls the first element matching `selector` to the top of its scroll box. */
const scrollToTop = async (page, selector) => {
  await page.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await pause(page, 300);
};
/** Folds the context panel's project section, so the chat section has its height (W3-02b). */
const foldProject = async (page) => {
  await pause(page, 1400);
  const fold = page.locator('[data-panel-section="project"] button[aria-expanded="true"]').first();
  if ((await fold.count()) > 0) await fold.click();
  await pause(page, 300);
};
const startFromHome = async (page, text, wait) => {
  await page.getByRole('textbox', { name: 'Task description' }).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await pause(page, wait);
};
/** The 95th percentile of the time between animation frames, over `count` frames. */
const framesP95 = (page, count) =>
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
            times.sort((a, b) => a - b);
            resolve(times[Math.floor(times.length * 0.95)]);
          }
        };
        requestAnimationFrame(tick);
      }),
    count,
  );
/** The home message box, found by its label (a combobox while it has `/` commands). */
const homeBox = (page) => page.locator('textarea[aria-label="Task description"]');
/** The chat's message box: a combobox while the chat has `/` commands (W2-07a, CU-22). */
const chatBox = (page) => page.locator('textarea[aria-label="Message to Claude Code"]');
/** Opens the chip menu whose button's accessible name starts with `name`, then picks `item`. */
const pickChip = async (page, name, item) => {
  await page.getByRole('button', { name: new RegExp(`^${name}:`) }).click();
  await pause(page);
  await page.locator(item).click();
  await pause(page, 300);
};
/** W3-13: the context panel open on the project's Files, with crates/monolith-pty/src open. */
const openFiles = async (page) => {
  if (
    !(await page
      .locator("[data-files-view]")
      .isVisible()
      .catch(() => false))
  ) {
    await page.getByRole("button", { name: /^Show side panel/ }).click();
    await pause(page, 500);
  }
  for (const dir of [
    "crates",
    "crates/monolith-pty",
    "crates/monolith-pty/src",
    "crates/monolith-pty/tests",
  ]) {
    const row = page.locator(`[data-file-row="${dir}"]`);
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
    await pause(page, 200);
  }
}; /** Named sequences: each runs after a reload and writes <name>-*.{png,txt}. */
const SCENARIOS = {
  home: async () => {},
  'home-hover': async (page) => {
    await firstProject(page).hover();
    await pause(page);
  },
  palette: async (page) => openPalette(page),
  'palette-search': async (page) => openPalette(page, 'review'),
  'palette-archived': async (page) => openPalette(page, 'is:archived '),
  'settings-general': async (page) => openSettings(page),
  'settings-accounts': async (page) => openSettings(page, 'Accounts'),
  'settings-projects': async (page) => openSettings(page, 'Projects'),
  'settings-cli': async (page) => openSettings(page, 'Command line'),
  'settings-about': async (page) => openSettings(page, 'About'),
  'link-dialog': async (page) => {
    await openSettings(page, 'About');
    await page.getByRole('button', { name: 'Tauri' }).click();
    await pause(page);
  },
  'account-menu': async (page) => {
    await page.getByRole('button', { name: 'Account menu' }).click();
    await pause(page);
  },
  'project-menu': async (page) => openProjectMenu(page, 1),
  'project-expanded': async (page) => expandMonolith(page),
  'remove-dialog': async (page) => {
    await openProjectMenu(page, 0);
    await page.getByRole('menuitem', { name: /Remove from Monolith/ }).click();
    await pause(page);
  },
  rename: async (page) => {
    await openProjectMenu(page, 0);
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await pause(page, 400);
  },
  inbox: async (page) => {
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page);
  },
  warnings: async (page) => {
    await page.getByRole('button', { name: /^Warnings/ }).click();
    await pause(page);
  },
  chat: async (page) => openFirstChat(page),
  'chat-panel': async (page) => {
    await openFirstChat(page, 1);
    await page.getByRole('button', { name: 'Show side panel' }).click();
    await pause(page);
  },
  'sidebar-collapsed': async (page) => {
    await page.keyboard.press('Control+KeyB');
    await pause(page, 400);
  },
  tooltip: async (page) => {
    await page.getByRole('button', { name: /^Hide sidebar/ }).hover();
    await pause(page, 700);
  },
  light: async (page) => setTheme(page, 'fog'),
  'light-settings': async (page) => {
    await setTheme(page, 'fog');
    await openSettings(page);
  },
  'light-menu': async (page) => {
    await setTheme(page, 'fog');
    await page.getByRole('button', { name: 'Account menu' }).click();
    await pause(page);
  },
  narrow: async (page) => {
    await emulateSize(page, 900, 560);
    await pause(page, 400);
  },
  'narrow-chat': async (page) => {
    await emulateSize(page, 900, 560);
    await openFirstChat(page);
    await page.getByRole('button', { name: 'Show side panel' }).click();
    await pause(page);
  },

  // Chat view on the structured transport (docs/design/chat-structured.md 5)
  'chat-demo': mock('demo,open:m1', (page) => pause(page, 900)),
  'chat-demo-top': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await scrollChat(page, 0);
  }),
  'chat-demo-mid': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await scrollChat(page, 0.42);
  }),
  'chat-expanded': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await scrollChat(page, 0);
    await page
      .getByRole('button', { name: /^Thought for/ })
      .first()
      .click();
    await page.locator('[data-tool-group] > button').first().click();
    await pause(page, 300);
  }),
  'chat-tools': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await scrollChat(page, 0.42);
    await page.locator('[data-tool-row="edit"] > button').first().click();
    await page.locator('[data-tool-row="bash"][data-phase="failed"] > button').first().click();
    await pause(page, 300);
    await page.locator('[data-tool-row="bash"][data-phase="failed"]').first().scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'chat-subagent': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-subagent]').first().scrollIntoViewIfNeeded();
    await page.locator('[data-subagent] > button').first().click();
    await pause(page, 300);
    await page.locator('[data-subagent]').first().scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  // A subagent launched in the background (W2-13, CU-05): running after its turn, then done.
  'chat-bg-agent': mock('demo,bg-agent,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-subagent][data-background]').last().scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'chat-bg-agent-done': mock('demo,bg-agent,open:m1', async (page) => {
    await pause(page, 9000);
    await page.locator('[data-subagent][data-background]').last().scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  // W2-10: the background agent's block with its Stop.
  'chat-bg-stop': mock('demo,bg-agent,bg-long,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-subagent] [data-task-stop]').last().scrollIntoViewIfNeeded();
    await page.locator('[data-subagent] [data-task-stop]').last().hover();
    await pause(page, 300);
  }),
  // Esc while a turn runs beside a background agent: since W3-01a's perTaskStopAffordance
  // the interrupt spares it, and the note says what keeps running (W2-10's confirm is gone).
  'chat-bg-confirm': mock('demo,bg-agent,bg-long,bg-turn,open:m1', async (page) => {
    await pause(page, 1800);
    await page.keyboard.press('Escape');
    await pause(page, 500);
  }),
  // W3-01a (docs/design/activity.md): the activity line while things run (a foreground
  // `cargo test`, "Run in background", the background counts).
  'activity-line': mock('demo,act,act-turn,open:m1', (page) => pause(page, 5600)),
  // The Activity tab: a nested agent tree, a background shell, a scheduled wakeup, the
  // finished agent; then the shell's output tail (read on the click, refreshed while open).
  'activity-tab': mock('demo,act,open:m1,panel:activity', (page) => pause(page, 1500)),
  'activity-output': mock('demo,act,open:m1,panel:activity', async (page) => {
    await pause(page, 900);
    await page.locator('[data-task-row="bash_1"] [data-task-output-toggle]').click();
    await pause(page, 4500);
  }),
  // Show in chat: the conversation scrolls to the agent's block and stays there while its
  // progress keeps coming (the request is used once).
  'activity-show-in-chat': mock('demo,act,open:m1,panel:activity', async (page) => {
    await pause(page, 900);
    const scroller = page.getByRole('log', { name: 'Conversation' });
    await scroller.evaluate((el) => (el.scrollTop = 0));
    await pause(page, 400);
    await page.locator('[data-task-row="a7d03c9e5f21b8640"] [data-task-show]').click();
    await pause(page, 3000);
  }),
  // Per-item Stop: the agent's row asks first (it names the agent it started), then it ends.
  // Writes activity-stop-1-ask.png on the way.
  'activity-stop': mock('demo,act,open:m1,panel:activity', async (page) => {
    await pause(page, 900);
    await page.locator('[data-task-row="a7d03c9e5f21b8640"] [data-task-stop]').first().click();
    await pause(page, 400);
    await page.screenshot({ path: join(outDir, 'activity-stop-1-ask.png') });
    await page.locator('[data-task-confirm-stop]').click();
    await pause(page, 1200);
  }),
  // Stop all in the tab: the confirm lists every background task; nothing is written yet.
  'activity-stop-all': mock('demo,act,open:m1,panel:activity', async (page) => {
    await pause(page, 900);
    await page.locator('[data-activity-stop-all]').click();
    await pause(page, 500);
  }),
  // W3-01c (docs/design/activity.md "Workflows, schedules and the checklist"): the Workflow
  // card (name, planned phases, the usage caution, Ultracode on); the Activity tab with a
  // running workflow and its phases, the cron and the wakeup with "Ask to cancel", and the
  // checklist with ids; "Ask to cancel" filling the composer (nothing is sent); the activity
  // line's checklist chip expanded; the hint while the account's switch is off; the switches.
  'workflow-card': mock('demo,wf,wf-card,open:m1', (page) => pause(page, 4200)),
  'activity-workflow': mock('demo,wf,open:m1,panel:activity', (page) => pause(page, 2600)),
  'activity-ask-to-cancel': mock('demo,wf,open:m1,panel:activity', async (page) => {
    await pause(page, 2600);
    await page.locator('[data-scheduled-job^="cron:"] [data-ask-to-cancel]').click();
    await pause(page, 500);
  }),
  'activity-checklist-chip': mock('demo,wf,open:m1', async (page) => {
    await pause(page, 2600);
    await page.locator('[data-checklist-chip]').click();
    await pause(page, 400);
  }),
  'activity-checklist-off': mock('demo,wf,wf-off,open:m2,panel:activity', (page) => pause(page, 1500)),
  'settings-checklist': mock('demo,wf', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Accounts');
    await page.locator('[data-setting="checklist"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  // W3-01b (docs/design/activity.md "Aggregates (W3-01b)"): background work in two chats of
  // two projects (m1 in monolith, mr1 in loontail-launcher, attached as a chat this run
  // opened earlier). The chat rows' and the collapsed project's numbers, the chat tab's
  // number, the title bar's number; its popover per chat; an agent's Stop there asks first,
  // then ends it (writes running-stop-1-ask.png on the way); mr1's tab reads "Background".
  'running-sidebar': mock('demo,act,run,attach:mr1,open:m1', async (page) => {
    await freshSidebar(page);
    await pause(page, 1200);
  }),
  'running-popover': mock('demo,act,run,attach:mr1,open:m1', async (page) => {
    await freshSidebar(page);
    await pause(page, 1200);
    await page.locator('[data-running-trigger]').click();
    await pause(page, 500);
  }),
  'running-stop': mock('demo,act,run,attach:mr1,open:m1', async (page) => {
    await freshSidebar(page);
    await pause(page, 1200);
    await page.locator('[data-running-trigger]').click();
    await pause(page, 400);
    await page.locator('[data-running-task="a3f81c0e7d2b49561"] [data-running-stop]').click();
    await pause(page, 400);
    await page.screenshot({ path: join(outDir, 'running-stop-1-ask.png') });
    await page.locator('[data-running-confirm-stop]').click();
    await pause(page, 1200);
  }),
  // The popover's line of the other project's chat opens it on its Activity tab; then "Show
  // in chat" on m1's agent scrolls m1's conversation to its block (view changes only).
  'running-open': mock('demo,act,run,attach:mr1,open:m1', async (page) => {
    await freshSidebar(page);
    await pause(page, 1200);
    await page.locator('[data-running-trigger]').click();
    await pause(page, 400);
    await page.locator('[data-running-chat="mr1"] [data-running-open]').click();
    await pause(page, 1200);
  }),
  'running-show-in-chat': mock('demo,act,run,attach:m1,open:mr1', async (page) => {
    await freshSidebar(page);
    await pause(page, 1200);
    await page.locator('[data-running-trigger]').click();
    await pause(page, 400);
    await page.locator('[data-running-task="a7d03c9e5f21b8640"] [data-running-show]').click();
    await pause(page, 1500);
  }),
  'running-background-tab': mock('demo,act,run,attach:m1,open:mr1', async (page) => {
    await freshSidebar(page);
    await pause(page, 1200);
    await page.locator('[data-center-tab="chat"] [data-state]').first().hover();
    await pause(page, 900);
  }),
  // Esc while background work runs: the turn stops, the note "… keep running · Stop all".
  'activity-esc': mock('demo,act,act-turn,open:m1', async (page) => {
    await pause(page, 3000);
    await page.keyboard.press('Escape');
    await pause(page, 700);
  }),
  // Stop chat while background work runs: what ends, with End process.
  'activity-stop-chat': mock('demo,act,open:m1', async (page) => {
    await pause(page, 900);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop/ }).click();
    await pause(page, 500);
  }),
  // The chat menu's Stop with a background agent and a pending wakeup.
  'chat-bg-stop-chat': mock('demo,bg-agent,bg-long,bg-held,open:m1', async (page) => {
    await pause(page, 900);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop/ }).click();
    await pause(page, 500);
  }),
  // A send to a chat whose CLI finishes background work: the refusal with Stop, then its confirm.
  'chat-bg-refusal': mock('demo,bg-agent,bg-long,bg-refusal,open:m1', async (page) => {
    await pause(page, 600);
    await typeInComposer(page, 'One more thing: run the linter.');
    await pause(page, 600);
  }),
  'chat-bg-refusal-confirm': mock('demo,bg-agent,bg-long,bg-refusal,open:m1', async (page) => {
    await pause(page, 600);
    await typeInComposer(page, 'One more thing: run the linter.');
    await pause(page, 600);
    await page.locator('[data-refusal="backgroundWork"]').getByRole('button', { name: 'Stop' }).click();
    await pause(page, 500);
  }),
  // The idle ceiling held by a wakeup (the note), and a chat closed to make room.
  'chat-idle-held': mock('demo,bg-agent,bg-long,bg-held,open:m1', (page) => pause(page, 1200)),
  'chat-evicted': mock('demo,bg-evicted,open:m2', (page) => pause(page, 1200)),
  'chat-streaming': mock('working,open:m1', (page) => pause(page, 2600)),
  'chat-todos-collapsed': mock('working,open:m1', async (page) => {
    await pause(page, 1500);
    await page.locator('[data-todo-card] > button').click();
    await pause(page, 600);
  }),
  'chat-send': mock('demo,open:m1', async (page) => {
    await typeInComposer(page, 'Move the status-line parsing into its own function.');
    await pause(page, 1600);
  }),
  'chat-done': mock('demo,open:m1', async (page) => {
    await typeInComposer(page, 'Move the status-line parsing into its own function.');
    await pause(page, 9000);
  }),
  'chat-interrupt': mock('working,open:m1', async (page) => {
    await pause(page, 1500);
    await page.getByRole('button', { name: 'Stop (Esc)' }).click();
    await pause(page, 700);
  }),
  'chat-slash': mock('demo,open:m1', async (page) => {
    await chatBox(page).click();
    await page.keyboard.type('/re');
    await pause(page, 400);
  }),
  'chat-attach': mock('demo,open:m1', async (page) => {
    await attachImage(page);
    await chatBox(page).click();
    await page.keyboard.type('What is wrong with this frame?');
    await pause(page, 300);
  }),
  'chat-sent-image': mock('demo,open:m1', async (page) => {
    await attachImage(page);
    await typeInComposer(page, 'What is wrong with this frame?');
    await pause(page, 900);
  }),
  'chat-model-menu': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
  }),
  'chat-mode-menu': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Permission mode:/ }).click();
    await pause(page);
  }),
  'chat-effort-menu': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Effort:/ }).click();
    await pause(page);
  }),
  // Wave 1: the CLI's model catalog, effort and Ultracode, Auto and the disabled Bypass row
  'chat-model-fable': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
    await page.locator('[data-model="fable"]').hover();
    await pause(page);
  }),
  'chat-effort-ultracode': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Effort:/ }).click();
    await pause(page);
    await page.locator('[data-ultracode]').click();
    await pause(page, 500);
  }),
  'chat-effort-haiku': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
    await page.locator('[data-model="haiku"]').click();
    await pause(page, 500);
    await page.getByRole('button', { name: /^Effort:/ }).click();
    await pause(page);
  }),
  'chat-mode-haiku': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
    await page.locator('[data-model="haiku"]').click();
    await pause(page, 500);
    await page.getByRole('button', { name: /^Permission mode:/ }).click();
    await pause(page);
  }),
  'chat-no-catalog': mock('demo,no-catalog,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
  }),
  'home-model-menu': mock('demo', async (page) => {
    await pause(page, 500);
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
  }),
  'chat-thinking-live': mock('thinking,open:m1', (page) => pause(page, 4200)),
  'chat-queued': mock('working,open:m1', async (page) => {
    await pause(page, 7600);
    await typeInComposer(page, 'Also add a test for the empty case.');
    await pause(page, 900);
  }),
  // W2-04: the CLI-version notice, a notification, a refusal fallback, an interrupted
  // partial with its mark, a message Stop cancelled; Settings › Chats.
  // W2-05: a call waiting for approval, a streaming Write, the 2.1.330 tool rows, denials
  // without a card, the classifier notice, warning notes, an edit group, a failed attach.
  'chat-rows-waiting': mock('rows-waiting,open:m1', (page) => pause(page, 900)),
  'chat-rows-writing': mock('rows-writing,open:m1', (page) => pause(page, 2600)),
  'chat-rows-named': mock('rows-named,open:m1', (page) => pause(page, 900)),
  'chat-rows-named-open': mock('rows-named,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-tool-row="skill"] > button').first().click();
    await page.locator('[data-tool-row="web"] > button').first().click();
    await page.locator('[data-fetch-agent] > button').first().click();
    await pause(page, 500);
    await page.locator('[data-tool-row="skill"]').first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await pause(page, 400);
  }),
  'chat-rows-denied': mock('rows-denied,open:m1', (page) => pause(page, 900)),
  'chat-rows-denied-open': mock('rows-denied,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-status="denied"] > button').first().click();
    await pause(page, 400);
  }),
  'chat-rows-classifier': mock('rows-classifier,open:m1', (page) => pause(page, 900)),
  'chat-rows-warnings': mock('rows-warnings,open:m1', (page) => pause(page, 900)),
  'chat-rows-edits': mock('rows-edits,open:m1', (page) => pause(page, 900)),
  'chat-rows-edits-open': mock('rows-edits,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-tool-group="edit"] > button').first().click();
    await pause(page, 400);
  }),
  'chat-attach-failed': mock('attach-failed,open:m1', (page) => pause(page, 900)),
  'chat-attach-reload': mock('attach-failed,open:m1', async (page) => {
    await pause(page, 900);
    await page.getByRole('button', { name: 'Reload' }).click();
    await pause(page, 900);
  }),
  'chat-notices': mock('notices,open:m1', async (page) => {
    await pause(page, 900);
    await scrollChat(page, 1);
  }),
  'settings-chats': mock('demo,no-thinking-display', (page) => openSettings(page, 'Chats')),
  'settings-chats-available': mock('demo', (page) => openSettings(page, 'Chats')),
  'sidebar-tree': mock('card-permission,open:m2', (page) => pause(page, 700)),
  'sidebar-collapsed': mock('card-permission,open:m6', async (page) => {
    await pause(page, 500);
    const monolith = page.getByRole('button', { name: 'monolith', exact: true });
    if ((await monolith.getAttribute('aria-expanded')) === 'true') await monolith.click();
    await pause(page, 400);
  }),
  // W2-07b: row states, counts, the expand-once rule and honest account rows. "monolith"
  // starts collapsed and opens itself for its waiting chat; loontail-launcher stays shut.
  'sidebar-states': mock('sidebar-states,unseen:m3', freshSidebar),
  'sidebar-states-collapsed': mock('sidebar-states,unseen:m3', async (page) => {
    await freshSidebar(page);
    await page.getByRole('button', { name: 'monolith', exact: true }).click();
    // Away from the row (hover and focus swap its counts for its buttons); it stays shut.
    await page.mouse.move(700, 700);
    await page.evaluate(() => document.activeElement?.blur());
    await pause(page, 600);
  }),
  'account-menu-rows': mock('accounts,sidebar-states', async (page) => {
    await freshSidebar(page);
    await openAccountMenu(page);
  }),
  'account-footer-signin': mock('accounts,sidebar-states', async (page) => {
    await freshSidebar(page);
    await openAccountMenu(page);
    // W3-04: the default moved into "New chats use ▸".
    await page.locator('[data-new-chats-use]').click();
    await pause(page);
    await page.locator('[data-default-row="mockold1"]').click();
    await pause(page, 400);
    await openAccountMenu(page);
  }),
  'home-account-rows': mock('accounts', async (page) => {
    await page.getByRole('button', { name: /^Account: / }).click();
    await pause(page);
  }),
  'chat-action-error': mock('demo,action-error,open:m1', async (page) => {
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
    await page.getByRole('menuitem', { name: 'Haiku' }).click();
    await pause(page, 600);
  }),
  'chat-menu': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: 'Chat actions' }).click();
    await pause(page);
  }),
  // W3-08: the chat lifecycle (docs/design/chat-structured.md 15).
  'chat-lifecycle-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
  }),
  'chat-row-hover': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-chat-row-wrap="m3"]').hover();
    await pause(page, 400);
  }),
  'chat-row-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    const row = page.locator('[data-chat-row-wrap="m3"]');
    await row.hover();
    await row.getByRole('button', { name: /^Actions for / }).click();
    await pause(page, 400);
  }),
  'sidebar-archived': mock('demo,archived,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-archived-toggle]').click();
    await pause(page, 300);
    await page.locator('[data-archived-section] [data-chat-row-wrap]').first().hover();
    await pause(page, 400);
  }),
  'chat-delete': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Delete/ }).click();
    await pause(page, 500);
  }),
  'chat-compact': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Compact now/ }).click();
    await pause(page, 400);
    await page.locator('[data-compact-dialog] textarea').fill('the resize limits and the open questions');
    await pause(page, 300);
  }),
  'chat-goal': mock('demo,goal,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-goal-chip]').hover();
    await pause(page, 700);
  }),
  'chat-queued': mock('demo,queued,open:m1', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-queued-actions]').first().scrollIntoViewIfNeeded();
    await page.locator('[data-queued-actions] button').first().hover();
    await pause(page, 500);
  }),
  'chat-queued-taken-back': mock('demo,queued,open:m1', async (page) => {
    await pause(page, 1600);
    await page.getByRole('button', { name: 'Take back' }).click();
    await pause(page, 900);
  }),
  // W3-12: Branch chat (docs/design/chat-structured.md 20).
  'branch-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.locator('[data-branch-chat]').hover();
    await pause(page, 300);
  }),
  'branch-dialog': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.locator('[data-branch-chat]').click();
    await pause(page, 400);
    await page.locator('[data-branch-dialog] textarea').fill('Try the other approach: keep the host, move the resize.');
    await pause(page, 300);
  }),
  'branch-here': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-branch-here]').scrollIntoViewIfNeeded();
    await page.locator('[data-user-message]').filter({ has: page.locator('[data-branch-here]') }).hover();
    await pause(page, 400);
  }),
  'branch-here-dialog': mock('demo,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-user-message]').filter({ has: page.locator('[data-branch-here]') }).hover();
    await page.locator('[data-branch-here]').click();
    await pause(page, 500);
  }),
  'branch-refused': mock('demo,branch-busy,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.locator('[data-branch-chat]').click();
    await pause(page, 300);
    await page.locator('[data-branch-confirm]').click();
    await pause(page, 700);
  }),
  'branch-done': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.locator('[data-branch-chat]').click();
    await pause(page, 300);
    await page.locator('[data-branch-dialog] textarea').fill('Now keep the host and move the resize into the view.');
    await page.locator('[data-branch-confirm]').click();
    await pause(page, 2600);
  }),
  'branch-chat': mock('demo,branched,open:m7', async (page) => {
    await pause(page, 1200);
  }),
  'branch-lineage-top': mock('demo,branched,open:m7', async (page) => {
    await pause(page, 1200);
    // The list is windowed: scroll it to the top, where the parent's divider is.
    await page.locator('[role="log"][aria-label="Conversation"]').evaluate((el) => el.scrollTo({ top: 0 }));
    await pause(page, 600);
  }),
  'branch-sidebar': mock('demo,branched,open:m7', async (page) => {
    await pause(page, 900);
    await page.locator('[data-chat-row-wrap="m7"]').hover();
    await pause(page, 900);
  }),
  'chat-rename': mock('demo,open:m1', async (page) => {
    await page.locator('#chat-title').click();
    await pause(page, 300);
  }),
  'chat-stopped': mock('demo,open:m1', async (page) => {
    await page.getByRole('button', { name: 'Chat actions' }).click();
    await pause(page);
    await page.getByRole('menuitem', { name: /^Stop Claude Code/ }).click();
    await pause(page, 900);
  }),
  'chat-starting': mock('starting,open:m1', (page) => pause(page, 500)),
  'chat-not-running': mock('open:m3', (page) => pause(page, 500)),
  'chat-exited': mock('open:m4', (page) => pause(page, 500)),
  'chat-error': mock('error,open:m5', (page) => pause(page, 500)),
  'chat-retry': mock('error,open:m5', async (page) => {
    await page.getByRole('button', { name: 'Retry' }).click();
    await pause(page, 1300);
  }),
  'chat-resume-send': mock('open:m3', async (page) => {
    await typeInComposer(page, 'Add the plan limits next.');
    await pause(page, 1800);
  }),
  'chat-panel-changes': mock('demo,open:m1,panel:changes', async (page) => {
    await pause(page, 600);
    await page.locator('aside[aria-label="Side panel"] li > button').first().click();
    await pause(page, 300);
  }),
  'chat-panel-todos': mock('working,open:m1,panel:todos', (page) => pause(page, 1500)),
  'chat-panel-usage': mock('demo,open:m1,panel:usage', (page) => pause(page, 600)),
  // W3-05: the context ring (normal, at 90%, its popover), the Usage tab's breakdown,
  // "capped at", plan limits as of a time and greyed after a reset, none reported, the turn
  // footer's tokens, and typed /context and /usage answers as tables.
  'usage-ring': mock('demo,open:m1', (page) => pause(page, 700)),
  'usage-ring-high': mock('demo,usage-high,open:m1', (page) => pause(page, 700)),
  'usage-ring-popover': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-context-ring]').click();
    await pause(page, 700);
  }),
  'usage-ring-popover-high': mock('demo,usage-high,usage-capped,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-context-ring]').click();
    await pause(page, 700);
  }),
  // W3-02a: the Extensions tab (servers in several states, plugins with a load error,
  // skills, agents), pending servers before the 5 s follow-up, a policy-restricted server,
  // a server's details, the sign-in in the browser and in the console, the composer chip
  // and the Session popover's section.
  // W3-07: the Permissions tab (rules from every scope, session grants, the Folders list), under
  // a managed allowManagedPermissionRulesOnly, with skipped settings files and a withheld
  // answer, a refused read, and Settings › Permissions.
  'permissions-tab': mock('demo,perm-rules,open:m1,panel:permissions', (page) => pause(page, 900)),
  'permissions-tab-filtered': mock('demo,perm-rules,open:m1,panel:permissions', async (page) => {
    await pause(page, 900);
    await page.locator('[data-permissions-filter]').fill('git');
    await pause(page, 300);
  }),
  'permissions-managed': mock('demo,perm-managed,open:m1,panel:permissions', (page) => pause(page, 900)),
  'permissions-errors': mock('demo,perm-errors,open:m1,panel:permissions', (page) => pause(page, 900)),
  'permissions-refused': mock('demo,perm-refuse,open:m1,panel:permissions', (page) => pause(page, 900)),
  'permissions-settings': mock('demo,perm-rules,open:m1', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Permissions');
    await pause(page, 700);
  }),
  'permissions-settings-none': mock('empty', async (page) => {
    await openSettings(page, 'Permissions');
    await pause(page, 300);
  }),
  'ext-tab': mock('demo,ext,open:m1,panel:extensions', (page) => pause(page, 1200)),
  'ext-tab-pending': mock('demo,ext,ext-pending,open:m1,panel:extensions', (page) => pause(page, 900)),
  'ext-tab-connected': mock('demo,ext,ext-pending,open:m1,panel:extensions', (page) => pause(page, 5800)),
  'ext-tab-policy': mock('demo,ext,ext-policy,open:m1,panel:extensions', (page) => pause(page, 1200)),
  'ext-tab-details': mock('demo,ext,open:m1,panel:extensions', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-server="issue-tracker"] [data-server-details-toggle]').click();
    await pause(page, 300);
  }),
  'ext-tab-lists': mock('demo,ext,open:m1,panel:extensions', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-extensions-group="skills"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'ext-signin': mock('demo,ext,open:m1,panel:extensions', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-server="docs"] [data-server-action="signIn"]').click();
    await pause(page, 700);
  }),
  'ext-signin-done': mock('demo,ext,open:m1,panel:extensions', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-server="docs"] [data-server-action="signIn"]').click();
    await pause(page, 2800);
  }),
  // W4-07: a chat on the adopted default login asks once more before its MCP sign-in (D5).
  'ext-signin-own-setup': mock('demo,ext,ext-own-setup,open:m1,panel:extensions', async (page) => {
    await pause(page, 1500);
    const button = page.locator('[data-server="docs"] [data-server-action="signIn"]');
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await page.locator('[data-mcp-sign-in] [data-own-setup-run]').waitFor();
    await pause(page, 1200);
    if (!(await page.locator('[data-mcp-sign-in] [data-own-setup-run]').count()))
      throw new Error('the question did not stay');
  }),
  // The same for a server's switch (D5): the question stays, with the focus on Cancel, and "Change
  // it" turns the server off.
  'ext-toggle-own-setup': mock('demo,ext,ext-own-setup,open:m1,panel:extensions', async (page) => {
    await pause(page, 1500);
    const button = page.locator('[data-server="issue-tracker"] [data-server-action="turnOff"]');
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.dblclick(x, y);
    const question = page.locator('[data-mcp-toggle-ask] [data-own-setup-run]');
    await question.waitFor();
    await pause(page, 300);
    if (!(await page.evaluate(() => document.activeElement?.hasAttribute('data-safe') ?? false)))
      throw new Error('the focus is not on the safe button');
    await page.mouse.click(x, y);
    await pause(page, 1200);
    if (!(await question.count())) throw new Error('the question did not stay');
    if (await page.locator('[data-server="issue-tracker"][data-off-in-chat]').count())
      throw new Error('the server was turned off before the answer');
  }),
  'ext-toggle-own-setup-done': mock('demo,ext,ext-own-setup,open:m1,panel:extensions', async (page) => {
    await pause(page, 1500);
    await page.locator('[data-server="issue-tracker"] [data-server-action="turnOff"]').click();
    const question = page.locator('[data-mcp-toggle-ask] [data-own-setup-run]');
    await question.waitFor();
    // "Change it" once it was there to be read (its own click).
    await question.click();
    await page.locator('[data-server="issue-tracker"][data-off-in-chat]').waitFor();
  }),
  'ext-signin-failed': mock('demo,ext,ext-signin-fail,open:m1,panel:extensions', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-server="docs"] [data-server-action="signIn"]').click();
    await pause(page, 2200);
  }),
  'ext-signin-console': mock('demo,ext,open:m1,panel:extensions', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-server="docs"] [data-server-action="signIn"]').click();
    await pause(page, 500);
    await page.locator('[data-mcp-sign-in-console]').click();
    await pause(page, 3000);
  }),
  'ext-chip': mock('demo,ext,open:m1', (page) => pause(page, 900)),
  // W3-02b: per-chat choices (dev mocks): the switches with the installed list, choices that
  // wait for the next start (the pending bar), the restart dialog, a held plugin reload, the
  // organization's policy (no switches). The project section is folded so the Extensions
  // tab has the panel's height.
  'ext-choices': mock('demo,ext,open:m1,panel:extensions', async (page) => {
    await foldProject(page);
    await page.locator('[data-extensions-group="plugins"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'ext-choices-pending': mock('demo,ext,ext-choices,open:m1,panel:extensions', (page) => foldProject(page)),
  'ext-choices-lists': mock('demo,ext,ext-choices,open:m1,panel:extensions', async (page) => {
    await foldProject(page);
    await page.locator('[data-extensions-group="agents"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'ext-restart': mock('demo,ext,ext-choices,open:m1,panel:extensions', async (page) => {
    await foldProject(page);
    await page.locator('[data-apply-now]').click();
    await pause(page, 500);
  }),
  'ext-held': mock('demo,ext,ext-held,open:m1,panel:extensions', async (page) => {
    await foldProject(page);
    await page.locator('[data-choice-switch="issue-kit@market"]').click();
    await pause(page, 800);
  }),
  'ext-choices-policy': mock('demo,ext,ext-policy,open:m1,panel:extensions', async (page) => {
    await foldProject(page);
    await page.locator('[data-extensions-group="plugins"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'ext-popover': mock('demo,ext,ext-status,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-session-trigger]').click();
    await pause(page, 800);
  }),
  'usage-tab': mock('demo,open:m1,panel:usage', (page) => pause(page, 900)),
  'usage-tab-capped': mock('demo,usage-capped,open:m1,panel:usage', async (page) => {
    await pause(page, 900);
    await page.locator('[data-usage-tab] [data-effort-line]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'usage-tab-limits-past': mock('demo,usage-past,open:m1,panel:usage', async (page) => {
    await pause(page, 900);
    await page.locator('[data-usage-limits]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'usage-tab-limits-none': mock('demo,usage-none,open:m1,panel:usage', async (page) => {
    await pause(page, 900);
    await page.locator('[data-usage-limits]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'usage-tab-limits': mock('demo,open:m1,panel:usage', async (page) => {
    await pause(page, 900);
    await page.locator('[data-check-plan-usage]').scrollIntoViewIfNeeded();
    await page.locator('[data-check-plan-usage]').click();
    await pause(page, 1000);
  }),
  'usage-footer': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-turn-footer]').first().scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),
  'usage-report': mock('demo,usage-report,open:m1', async (page) => {
    await pause(page, 700);
    await scrollChat(page, 1);
  }),
  'chat-light': mock('demo,open:m1', async (page) => {
    await setTheme(page, 'fog');
    await pause(page, 500);
  }),
  'chat-narrow': mock('demo,open:m1,panel:changes', async (page) => {
    await emulateSize(page, 900, 560);
    await pause(page, 600);
  }),
  'chat-long': mock('long,open:m1', (page) => pause(page, 900)),
  'chat-long-top': mock('long,open:m1', async (page) => {
    await pause(page, 600);
    await scrollChat(page, 0);
  }),

  // Interaction cards inline (spec 3, brief 8.4)
  'card-permission': mock('card-permission,open:m2', (page) => pause(page, 600)),
  'card-edit': mock('card-edit,open:m2', (page) => pause(page, 600)),
  'card-edit-json': mock('card-edit,open:m2', async (page) => {
    await page.getByRole('button', { name: 'JSON' }).click();
    await pause(page);
  }),
  'card-write': mock('card-write,open:m2', (page) => pause(page, 600)),
  'card-question': mock('card-question,open:m2', (page) => pause(page, 600)),
  'card-question-errors': mock('card-question,open:m2', async (page) => {
    await page.getByRole('button', { name: 'Submit answers' }).click();
    await pause(page);
  }),
  'card-plan': mock('card-plan,open:m2', (page) => pause(page, 600)),
  'card-elicitation': mock('card-elicitation,open:m2', (page) => pause(page, 600)),
  // W3-07: an elicitation on the chat's own channel (URL mode, the server's display copy),
  // with earlier ones answered, confirmed and completed while open; then "View rules…" on a
  // permission card, which opens the Permissions tab filtered to the card's tool.
  'card-elicitation-stdio': mock('card-elicitation-stdio,open:m2', (page) => pause(page, 700)),
  'card-elicitation-stdio-answered': mock('card-elicitation-stdio,open:m2', async (page) => {
    await pause(page, 700);
    await page.getByRole('button', { name: 'Open in browser' }).click();
    await pause(page, 500);
  }),
  'card-view-rules': mock('card-permission,perm-rules,open:m2', async (page) => {
    await pause(page, 700);
    await page.locator('[data-card-view-rules]').click();
    await pause(page, 900);
  }),
  'card-deny-reason': mock('card-permission,open:m2', async (page) => {
    await page.getByRole('button', { name: 'Deny with a note' }).click();
    await page
      .getByRole('textbox')
      .filter({ hasNot: page.locator('[aria-label="Message to Claude Code"]') })
      .first()
      .click();
    await page.keyboard.type('Run only the unit tests');
    await pause(page);
  }),
  'card-answered': mock('card-permission,open:m2', async (page) => {
    await page.getByRole('button', { name: 'Allow once' }).click();
    await pause(page, 2200);
  }),
  'card-answered-working': mock('card-permission,open:m2', async (page) => {
    await page.getByRole('button', { name: 'Allow once' }).click();
    await pause(page, 2400);
  }),
  'card-scope-picker': mock('card-permission,open:m2', async (page) => {
    await page.locator('[data-scope-picker]').click();
    await pause(page);
  }),
  'card-scope-confirm': mock('card-permission,open:m2', async (page) => {
    await page.locator('[data-scope-picker]').click();
    await pause(page);
    await page.locator('[data-scope="projectSettings"]').click();
    await pause(page);
    await page.locator('[data-always-option="always-0"] > button').first().click();
    await pause(page, 400);
  }),
  'card-read-scope': mock('card-read,open:m2', (page) => pause(page, 600)),
  'cards-closed': mock('cards-closed,open:m2', (page) => pause(page, 600)),
  'card-stack': mock('card-permission,card-question,open:m2', (page) => pause(page, 600)),
  'inbox-cards': mock('card-permission', async (page) => {
    await pause(page, 300);
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page);
  }),
  'inbox-open-card': mock('card-elicitation', async (page) => {
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page);
    await page.getByRole('button').filter({ hasText: 'issue-tracker' }).first().click();
    await pause(page, 1200);
  }),
  // W2-06: cards that say why they ask, show hidden characters, never stall on a big diff.
  'card-rule': mock('card-rule,open:m2', (page) => pause(page, 600)),
  'card-interaction': mock('card-interaction,open:m2', (page) => pause(page, 600)),
  'card-hidden': mock('card-hidden,open:m2', async (page) => {
    // Opened from the Inbox: the focus lands on Deny.
    await pause(page, 300);
    await page.getByRole('button', { name: /^Inbox/ }).click();
    await pause(page);
    await page.locator('[data-slot="popover-content"] button').first().click();
    await pause(page, 1000);
  }),
  'card-write-big': mock('card-write-big,open:m2', async (page) => {
    await page.locator('[data-diff-open]').first().click();
    await pause(page, 500);
    await scrollToTop(page, '[data-card-kind="permission"]');
  }),
  'card-edit-huge': mock('card-edit-huge,open:m2', async (page) => {
    // The long-task check (CU-21): nothing on the main thread runs 50 ms or more while the
    // 5000 × 5000 card renders, opens its diff and shows all 10,000 rows.
    await page.evaluate(() => {
      window.__longTasks = [];
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__longTasks.push(Math.round(e.duration));
      }).observe({ type: 'longtask' });
    });
    await page.locator('[data-diff-open]').first().click();
    await pause(page, 400);
    await page.locator('[data-diff-show-all]').first().click();
    await pause(page, 2500);
    const tasks = await page.evaluate(() => window.__longTasks);
    const shown = await page.locator('section[data-diff-rows]').first().getAttribute('data-diff-shown');
    console.log(`card-edit-huge: rows shown ${shown}; long tasks (ms) ${JSON.stringify(tasks)}`);
  }),
  'card-plan-mode': mock('card-plan,open:m2', async (page) => {
    await page.locator('[data-plan-mode="acceptEdits"]').click();
    await pause(page, 300);
  }),
  'plan-tab': mock('plan-approved,open:m2,panel:plan', (page) => pause(page, 900)),
  'card-folder': mock('card-folder,open:m2', (page) => pause(page, 600)),
  'folders-tab': mock('folders,open:m2,panel:folders', (page) => pause(page, 700)),
  'card-subagent': mock('card-subagent,open:m2', (page) => pause(page, 600)),

  // Trust gate (spec 1)
  'trust-dialog': mock('trust', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-changed': mock('trust-changed', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-empty': mock('trust-empty', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  // W2-08: skills with hooks, injected commands and pre-approved tools, in both sections.
  'trust-extensions': mock('trust-extensions', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  'trust-extensions-skills': mock('trust-extensions', async (page) => {
    await startFromHome(page, 'Add a Usage pane', 900);
    await scrollToTop(page, '[data-trust-section="now"] [data-trust-group="skill"]');
  }),
  'trust-extensions-cli': mock('trust-extensions', async (page) => {
    await startFromHome(page, 'Add a Usage pane', 900);
    await scrollToTop(page, '[data-trust-section="cliTrust"]');
  }),
  // The one-time note when a new gate asks again (the fingerprint scheme changed).
  'trust-updated': mock('trust-updated', (page) => startFromHome(page, 'Add a Usage pane', 900)),
  // A send in a chat whose resume loads mods from its own mods folder (SDK-30).
  'trust-mods': mock('trust,trust-mods,open:m3', async (page) => {
    await typeInComposer(page, 'Continue');
    await pause(page, 400);
    await scrollToTop(page, '[data-trust-group="sessionMod"]');
  }),
  'trust-accepted': mock('trust', async (page) => {
    await startFromHome(page, 'Add a Usage pane', 900);
    await page.getByRole('button', { name: 'Trust this folder' }).click();
    await pause(page, 1800);
  }),

  // Refusals (spec 5)
  'refusal-cli': mock('refusal-cli,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-gate': mock('refusal-gate,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-identity': mock('refusal-identity,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-bridge': mock('refusal-bridge,open:m3', (page) => typeInComposer(page, 'Continue')),
  'refusal-signin': mock('refusal-signin,open:m3', (page) => typeInComposer(page, 'Continue')),
  'home-refusal': mock('refusal-signin', (page) => startFromHome(page, 'Add a Usage pane', 700)),
  // The profile cap (W2-03, BT-10): idle chats of the same account to stop, or none; a chat
  // whose account signed in as someone else (T10); a card whose process ended (BT-16).
  'refusal-cap': mock('refusal-cap,open:m1', async (page) => {
    await typeInComposer(page, 'Continue');
    await pause(page, 400);
  }),
  'refusal-cap-stopped': mock('refusal-cap,open:m1', async (page) => {
    await typeInComposer(page, 'Continue');
    await pause(page, 400);
    await page.getByRole('button', { name: /^Stop idle chats of / }).click();
    await pause(page, 1500);
  }),
  'home-refusal-cap': mock('refusal-cap', async (page) => {
    await startFromHome(page, 'Add a Usage pane', 700);
    await pause(page, 400);
  }),
  'refusal-busy': mock('refusal-busy,open:m1', (page) => typeInComposer(page, 'Continue')),
  'refusal-identity-changed': mock('refusal-identity-changed,open:m1', (page) => typeInComposer(page, 'Continue')),
  'card-session-ended': mock('card-session-ended,open:m2', (page) => pause(page, 600)),
  'home-ready': mock('demo', (page) => pause(page, 300)),
  'home-typed': mock('demo', async (page) => {
    await page.getByRole('textbox', { name: 'Task description' }).click();
    await page.keyboard.type('Add a Usage pane with context, tokens and plan limits');
    await pause(page, 300);
  }),
  'home-start': mock('demo', (page) => startFromHome(page, 'Add a Usage pane', 1600)),

  // Accounts (ui-sessions.md 1, chat-structured.md 6)
  'add-account': mock('demo', async (page) => {
    await openAddAccount(page);
    await pause(page, 400);
  }),
  'add-account-none': mock('no-existing', openAddAccount),
  'add-account-signin': mock('no-existing', signInStep),
  'add-account-needs-console': mock('no-existing,signin-console', async (page) => {
    await signInStep(page);
    await pause(page, 600);
  }),
  'add-account-nobrowser': mock('no-existing,signin-nobrowser', signInStep),
  'add-account-console': mock('no-existing,signin-console', async (page) => {
    await signInStep(page);
    await page.getByRole('button', { name: 'Open sign-in console' }).click();
    await pause(page, 900);
  }),
  'add-account-auto': mock('no-existing,signin-auto', async (page) => {
    await signInStep(page);
    await pause(page, 2000);
  }),
  'add-account-result': mock('no-existing', checkSignIn),
  'add-account-adopted': mock('demo', async (page) => {
    await openAddAccount(page);
    await pause(page, 400);
    await page.getByRole('button', { name: 'Use it' }).click();
    await pause(page, 500);
  }),
  'add-account-mismatch': mock('no-existing,signin-mismatch', checkSignIn),
  'add-account-changed': mock('no-existing,signin-changed', checkSignIn),
  'add-account-notyet': mock('no-existing,signin-notyet', checkSignIn),
  'settings-accounts-states': mock('accounts', (page) => openSettings(page, 'Accounts')),
  'settings-account-menu': mock('accounts', async (page) => {
    await openSettings(page, 'Accounts');
    await page.getByRole('button', { name: 'Actions for Work' }).click();
    await pause(page);
  }),
  'settings-account-signout': mock('accounts', async (page) => {
    await openSettings(page, 'Accounts');
    await page.getByRole('button', { name: 'Actions for Work' }).click();
    await pause(page);
    await page.getByRole('menuitem', { name: /^Sign out/ }).click();
    await pause(page);
  }),
  'settings-account-edit': mock('accounts', async (page) => {
    await openSettings(page, 'Accounts');
    await page.getByRole('button', { name: 'Actions for Work' }).click();
    await pause(page);
    await page.getByRole('menuitem', { name: /^Rename/ }).click();
    await pause(page);
  }),
  'empty-mocks': mock('empty', (page) => pause(page, 300)),

  // Per-chat accounts (W3-04, docs/design/accounts.md): the home chip with its reason line,
  // a signed-out pick, the project default, the contradiction line, the folder rules and
  // the account kind, the open chat's chip, "Continue in a terminal", the sidebar avatars
  // and the footer overview.
  'account-home-chip': mock('account-rules', async (page) => {
    await page.getByRole('button', { name: /^Account: / }).click();
    await pause(page);
  }),
  'account-home-signedout': mock('work-signedout', async (page) => {
    await homeBox(page).click();
    await page.keyboard.type('Check the release notes');
    await pause(page, 300);
  }),
  'account-project-default': mock('account-rules', async (page) => {
    await page.getByRole('button', { name: /^Account: / }).click();
    await pause(page);
    await page.locator('[data-project-default]').click();
    await pause(page, 400);
    await page.getByRole('button', { name: /^Account: / }).click();
    await pause(page);
  }),
  'account-contradiction': mock('account-rules', async (page) => {
    await page.getByRole('button', { name: /^Account: / }).click();
    await pause(page);
    await page.locator('[data-account-row="mockhome"]').click();
    await pause(page, 400);
  }),
  'account-folder-rules': mock('account-rules', async (page) => {
    await openSettings(page, 'Accounts');
    await scrollToTop(page, '[data-folder-rules]');
  }),
  'account-kind': mock('account-rules', async (page) => {
    await openSettings(page, 'Accounts');
    await page.getByRole('button', { name: 'Confirm kind' }).first().click();
    await pause(page);
    await page.getByRole('radio', { name: /^Organization/ }).click();
    await pause(page, 300);
  }),
  'account-chat-chip': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.locator('[data-account-chip]').click();
    await pause(page);
  }),
  'account-chat-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
  }),
  'account-terminal': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Continue in a terminal/ }).click();
    await pause(page, 600);
  }),
  'account-sidebar-avatars': mock('sidebar-states', async (page) => {
    await freshSidebar(page);
    await page.locator('[data-chat-row]').first().hover();
    await page.mouse.move(700, 700);
    await pause(page);
  }),
  'account-sidebar-one': mock('one-account,sidebar-states', freshSidebar),
  'account-footer': mock('accounts,sidebar-states', async (page) => {
    await freshSidebar(page);
    await openAccountMenu(page);
    await page.locator('[data-new-chats-use]').hover();
    await pause(page, 500);
  }),

  // Managed policy (docs/design/policy.md): the status-bar (W3-11; the title bar's before) and
  // account-row badges, Auto off by policy, a card without the options that save rules, and
  // the version block.
  'policy-badge': mock('policy,open:m1', async (page) => {
    await pause(page, 400);
    await page.locator('footer [data-policy-badge]').click();
    await pause(page);
  }),
  'policy-mode-menu': mock('policy,open:m1', async (page) => {
    await pause(page, 400);
    await page.getByRole('button', { name: /^Permission mode:/ }).click();
    await pause(page);
  }),
  'policy-home-mode-menu': mock('policy,demo', async (page) => {
    await pause(page, 500);
    await page.getByRole('button', { name: /^Permission mode:/ }).click();
    await pause(page);
  }),
  'policy-card': mock('policy,card-permission,open:m2', (page) => pause(page, 700)),
  'policy-account': mock('policy,accounts', async (page) => {
    await openSettings(page, 'Accounts');
    await pause(page, 300);
    await page.locator('[role="dialog"] [data-policy-badge]').first().click();
    await pause(page);
  }),
  'policy-unknown': mock('policy-unknown,open:m1', async (page) => {
    await pause(page, 400);
    await page.locator('footer [data-policy-badge]').click();
    await pause(page);
  }),
  'policy-blocked': mock('policy-blocked,open:m3', (page) => typeInComposer(page, 'Continue')),

  // Attention (W3-11, docs/design/attention.md): the status bar with the accounts' limits and
  // sign-in expiry, running work, the policy badge and the CLI version; an account's popover.
  'status-bar': mock('demo,act,run,attach:mr1,open:m1,policy', (page) => pause(page, 900)),
  'status-bar-account': mock('demo,open:m1,login-urgent', async (page) => {
    await pause(page, 700);
    await page.locator('footer [data-status-account="mockhome"]').click();
    await pause(page);
  }),

  // AI-4 (ADR 0027, docs/design/attention.md): "Window" and "Notify when" in Settings with what
  // Windows says, a limit's notice, the tray's Inbox, the palette's Quit, and the quit dialog with
  // chats, with a file that cannot be saved, and with both.
  'settings-window': mock('demo,autostart-on', (page) => showLifetimeRows(page)),
  'settings-window-blocked': mock('demo,autostart-blocked,notify-off', (page) => showLifetimeRows(page)),
  'settings-window-refused': mock('demo,autostart-refused,notify-unsupported', async (page) => {
    await showLifetimeRows(page);
    await page.locator('[data-setting="open-with-windows"] [role="switch"]').click();
    await pause(page, 300);
  }),
  'settings-window-light': mock('demo,autostart-blocked,notify-off', async (page) => {
    await setTheme(page, 'fog');
    await showLifetimeRows(page);
  }),
  'limit-notice': mock('demo,open:m1', async (page) => {
    await page.waitForFunction(() => window.__monolithDevAttention?.state);
    await pause(page, 700);
    await page.evaluate(() => {
      window.__monolithDevAttention.limitReset('Work');
      window.__monolithDevAttention.limitReset('Work', 'Opus');
    });
    await pause(page, 300);
  }),
  'tray-inbox': mock('demo,open:m1,card-permission', async (page) => {
    await page.waitForFunction(() => window.__monolithDevAttention?.state);
    await pause(page, 900);
    await page.evaluate(() => window.__monolithDevAttention.openInbox());
    await pause(page, 400);
  }),
  'palette-quit': mock('demo', async (page) => openPalette(page, 'quit')),
  quit: mock('demo,act,run,attach:mr1,open:m1', async (page) => {
    await pause(page, 900);
    await askQuit(page);
  }),
  'quit-light': mock('demo,act,run,attach:mr1,open:m1', async (page) => {
    await setTheme(page, 'fog');
    await askQuit(page);
  }),
  'quit-files': mock('demo,open:m1,write-fails', async (page) => {
    await dirtyFile(page);
    await askQuit(page, []);
  }),
  'quit-both': mock('demo,act,run,attach:mr1,open:m1,write-fails', async (page) => {
    await dirtyFile(page);
    await askQuit(page);
    await page.locator('[data-quit-confirm]').click();
    await pause(page, 600);
  }),

  // Worktree chats (W2-11, docs/design/worktrees.md): the home composer's Worktree chip with
  // its base branch, the create dialog naming the hook it will run (and refusing before the
  // project's trust), a worktree chat in the sidebar and the header, and the removal dialog
  // refusing with the changed files listed.
  'worktree-home': mock('worktree,demo', async (page) => {
    await pause(page, 400);
    await page.locator('[data-worktree-chip]').click();
    await pause(page, 500);
    await page.locator('[data-worktree-base]').click();
    await pause(page);
  }),
  'worktree-create': mock('worktree,demo', async (page) => {
    await pause(page, 400);
    await page.locator('[data-worktree-chip]').click();
    await pause(page, 500);
    await startFromHome(page, 'Pin the bridge port in its own worktree', 900);
  }),
  'worktree-create-untrusted': mock('worktree,worktree-untrusted,demo', async (page) => {
    await pause(page, 400);
    await page.locator('[data-worktree-chip]').click();
    await pause(page, 500);
    await startFromHome(page, 'Pin the bridge port in its own worktree', 900);
  }),
  // After Create: the new worktree's folder asks for its own trust, then the chat starts.
  'worktree-trust': mock('worktree,demo', async (page) => {
    await pause(page, 400);
    await page.locator('[data-worktree-chip]').click();
    await pause(page, 500);
    await startFromHome(page, 'Pin the bridge port in its own worktree', 900);
    await page.getByRole('button', { name: 'Create and start' }).click();
    await pause(page, 1200);
  }),
  'worktree-chat': mock('worktree,open:mw1', (page) => pause(page, 800)),
  // W3-03, W3-03b: Bypass permissions in any chat (behind Monolith's dialog, where policy
  // allows). The dialog of a project chat recommends a worktree chat in one line; a worktree
  // chat's dialog does not.
  'bypass-menu': mock('worktree,open:mw1', (page) => openModeMenu(page)),
  'bypass-dialog': mock('demo,open:m1', async (page) => {
    await openModeMenu(page);
    await page.locator('[data-bypass="setup"]').click();
    await pause(page, 500);
  }),
  'bypass-dialog-worktree': mock('worktree,open:mw1', async (page) => {
    await openModeMenu(page);
    await page.locator('[data-bypass="setup"]').click();
    await pause(page, 500);
  }),
  'bypass-turned-on': mock('worktree,open:mw1', async (page) => {
    await openModeMenu(page);
    await page.locator('[data-bypass="setup"]').click();
    await pause(page, 400);
    await page.locator('[data-bypass-confirm]').click();
    await pause(page, 900);
  }),
  // A project chat outside a worktree: available since 2026-11-24 ("Set up…").
  'bypass-menu-not-worktree': mock('demo,open:m1', (page) => openModeMenu(page)),
  'bypass-menu-policy': mock('worktree,policy,open:mw1', (page) => openModeMenu(page)),
  'bypass-chat': mock('worktree,bypass,open:mw1', (page) => pause(page, 900)),
  'bypass-chat-menu': mock('worktree,bypass,open:mw1', (page) => openModeMenu(page)),
  'worktree-remove-refused': mock('worktree,worktree-dirty,open:mw1', async (page) => {
    await pause(page, 500);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /Remove worktree/ }).click();
    await pause(page, 800);
  }),

  // Command line (ui-sessions.md 5)
  'settings-cli-ok': mock('demo', (page) => openSettings(page, 'Command line')),
  'settings-cli-old': mock('cli-old', (page) => openSettings(page, 'Command line')),
  'settings-cli-missing': mock('cli-missing', (page) => openSettings(page, 'Command line')),
  // W4-12: Settings › Language servers, a download in progress, and the first-open prompt.
  // W4-06 (docs/design/extensions.md "Library"): an account's library. Opened; loaded; the
  // review of an install; the declared command; done; options; the own-setup question; tabs.
  'library-open': mock('demo,library', (page) => openLibrary(page)),
  'library-loaded': mock('demo,library', (page) => loadLibrary(page)),
  'library-search': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.getByLabel('Search plugins').fill('review');
    await pause(page, 300);
  }),
  'library-install': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-install="lint-rules@acme-tools"]').click();
    await pause(page, 500);
  }),
  'library-command': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-install="deploy-helper@acme-tools"]').click();
    await page.locator('[data-library-run]').click();
    await pause(page, 700);
  }),
  'library-command-hostile': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-install="trojan@hostile-market"]').click();
    await page.locator('[data-library-run]').click();
    await pause(page, 700);
  }),
  'library-done': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-install="formatter@acme-tools"]').click();
    await page.locator('[data-library-run]').click();
    await pause(page, 700);
  }),
  'library-options': mock('demo,library', async (page) => {
    await SCENARIOS['library-done'].run(page);
    await page.locator('[data-configure-now]').click();
    await pause(page, 500);
  }),
  'library-own-setup': mock('demo,accounts,library', async (page) => {
    await openLibrary(page, 'Claude Code (existing)');
    await page.locator('[data-library-load]').click();
    await pause(page, 500);
    await page.locator('[data-install="lint-rules@acme-tools"]').click();
    await page.locator('[data-library-run]').click();
    await pause(page, 500);
  }),
  'library-own-setup-double-click': mock('demo,accounts,library', async (page) => {
    await openLibrary(page, 'Claude Code (existing)');
    await page.locator('[data-library-load]').click();
    await pause(page, 500);
    await page.locator('[data-install="lint-rules@acme-tools"]').click();
    await expectQuestionStays(page, '[data-library-run]', '[data-library-dialog="ownSetup"]');
  }),
  'library-own-setup-focus': mock('demo,accounts,library', async (page) => {
    await openLibrary(page, 'Claude Code (existing)');
    await page.locator('[data-library-load]').click();
    await pause(page, 500);
    await page.locator('[data-install="lint-rules@acme-tools"]').click();
    await expectSafeFocus(page, '[data-library-run]', '[data-library-dialog="ownSetup"]');
  }),
  'library-options-double-click': mock('demo,accounts,library', async (page) => {
    await openLibrary(page, 'Claude Code (existing)');
    await page.locator('[data-library-load]').click();
    await pause(page, 500);
    await page.locator('[data-library-tab="plugins"]').click();
    await page.locator('[data-plugin-row="notes@acme-tools"]').getByRole('button', { name: 'Options' }).click();
    await page.locator('[data-option="api_token"] input').fill('not-a-real-value');
    await expectQuestionStays(page, '[data-options-save]', '[data-options-dialog="ownSetup"]');
  }),
  'library-plugins': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-library-tab="plugins"]').click();
    await pause(page, 300);
  }),
  'library-uninstall': mock('demo,library', async (page) => {
    await SCENARIOS['library-plugins'].run(page);
    await page.locator('[data-plugin-row="issue-kit@acme-tools"] [aria-label^="Actions"]').click();
    await page.getByRole('menuitem', { name: 'Uninstall' }).click();
    await pause(page, 500);
  }),
  'library-marketplaces': mock('demo,library', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-library-tab="marketplaces"]').click();
    await pause(page, 300);
  }),
  'library-servers': mock('demo,library', async (page) => {
    await openLibrary(page);
    await page.locator('[data-library-tab="servers"]').click();
    await page.locator('[data-mcp-probe]').click();
    await pause(page, 500);
    await page.locator('[data-mcp-list]').click();
    await pause(page, 500);
  }),
  'library-skills': mock('demo,library', async (page) => {
    await openLibrary(page);
    await page.locator('[data-library-tab="skills"]').click();
    await pause(page, 300);
  }),
  'library-hooks': mock('demo,library', async (page) => {
    await openLibrary(page);
    await page.locator('[data-library-tab="hooks"]').click();
    await pause(page, 300);
  }),
  'library-policy': mock('demo,library,ext-policy', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-library-tab="plugins"]').click();
    await pause(page, 300);
  }),
  'library-changed': mock('demo,library,library-changed', async (page) => {
    await loadLibrary(page);
    await page.locator('[data-library-load]').click();
    await pause(page, 500);
    await page.locator('[data-library-tab="plugins"]').click();
    await pause(page, 300);
  }),
  // W4-07 (docs/design/extensions.md "MCP servers and registries"): the registries off and on;
  // a search; an entry's values; what would run; done; by hand; a removal whose sign-out failed.
  'mcp-registries-off': mock('demo,library', (page) => openRegistries(page)),
  'mcp-registries': mock('demo,library,mcplib', (page) => searchRegistry(page)),
  'mcp-entry': mock('demo,library,mcplib', (page) => fillEntry(page)),
  'mcp-review': mock('demo,library,mcplib', (page) => reviewEntry(page)),
  'mcp-review-container': mock('demo,library,mcplib', async (page) => {
    await searchRegistry(page);
    await page.locator('[data-mcp-entry-add="io.example/database"]').click();
    await page.locator('[data-mcp-input="run:0:host_path"] input').fill('C:/data');
    await page.locator('[data-mcp-input="run:1:dsn"] input').fill('not-a-real-value');
    await page.locator('[data-mcp-review]').click();
    await pause(page, 500);
  }),
  'mcp-done': mock('demo,library,mcplib', async (page) => {
    await reviewEntry(page);
    await page.locator('[data-mcp-run]').click();
    await pause(page, 700);
    await page.locator('[data-mcp-reconnect]').click();
    await pause(page, 400);
  }),
  'mcp-added': mock('demo,library,mcplib', async (page) => {
    await reviewEntry(page);
    await page.locator('[data-mcp-run]').click();
    await pause(page, 700);
    await page.locator('[data-mcp-cancel]').click();
    await page.locator('[data-mcp-back]').click();
    await pause(page, 300);
  }),
  'mcp-by-hand': mock('demo,library,mcplib', async (page) => {
    await openServers(page);
    await page.locator('[data-mcp-add-by-hand]').click();
    await page.locator('[data-mcp-name]').fill('tracker');
    await page.locator('[data-mcp-command]').fill('npx');
    await page.locator('[data-mcp-args]').fill('-y\n@example/tracker@2.0.1');
    await page.locator('[data-mcp-add-row="env"]').click();
    await page.locator('[data-mcp-row-name]').fill('TRACKER_TOKEN');
    await page.locator('[data-mcp-row-value]').fill('not-a-real-value');
    await pause(page, 300);
  }),
  'mcp-literal-secret': mock('demo,library,mcplib', async (page) => {
    await openServers(page);
    await page.locator('[data-library-project]').selectOption({ index: 1 });
    await pause(page, 400);
    await page.locator('[data-mcp-add-by-hand]').click();
    await page.locator('[data-mcp-kind="remote"]').check();
    await page.locator('[data-mcp-name]').fill('team-docs');
    await page.locator('[data-mcp-url]').fill('https://mcp.docs.example.invalid/mcp');
    await page.locator('[data-mcp-add-row="headers"]').click();
    await page.locator('[data-mcp-row-name]').fill('Authorization');
    await page.locator('[data-mcp-row-value]').fill('Bearer not-a-real-value');
    await page.locator('[data-scope="project"]').check();
    await page.locator('[data-mcp-review]').click();
    await pause(page, 500);
  }),
  'mcp-blocked': mock('demo,library,mcplib,mcplib-blocked', (page) => reviewEntry(page)),
  'mcp-own-setup': mock('demo,accounts,library,mcplib', async (page) => {
    await reviewEntry(page, 'Claude Code (existing)');
    await page.locator('[data-mcp-run]').click();
    await pause(page, 400);
  }),
  'mcp-own-setup-double-click': mock('demo,accounts,library,mcplib', async (page) => {
    await reviewEntry(page, 'Claude Code (existing)');
    await expectQuestionStays(page, '[data-mcp-run]', '[data-mcp-add-dialog="ownSetup"]');
  }),
  'mcp-own-setup-focus': mock('demo,accounts,library,mcplib', async (page) => {
    await reviewEntry(page, 'Claude Code (existing)');
    await expectSafeFocus(page, '[data-mcp-run]', '[data-mcp-add-dialog="ownSetup"]');
  }),
  'mcp-sign-in-double-click': mock('demo,accounts,library,mcplib', async (page) => {
    await openServers(page, 'Claude Code (existing)');
    await page.locator('[data-mcp-probe]').click();
    await pause(page, 500);
    await page.locator('[data-server-sign-in="docs"]').click();
    await expectQuestionStays(page, '[data-mcp-login-run]', '[data-mcp-login="ownSetup"]');
  }),
  'mcp-sign-in': mock('demo,library,mcplib', async (page) => {
    await openServers(page);
    await page.locator('[data-mcp-probe]').click();
    await pause(page, 500);
    await page.locator('[data-server-sign-in="docs"]').click();
    await pause(page, 400);
  }),
  'mcp-remove': mock('demo,library,mcplib,mcplib-signout', async (page) => {
    await openServers(page);
    await page.locator('[data-mcp-probe]').click();
    await pause(page, 500);
    await page.locator('[data-server-remove="docs"]').click();
    await pause(page, 800);
  }),
  'mcp-remove-sign-out-failed': mock('demo,library,mcplib,mcplib-signout', async (page) => {
    await SCENARIOS['mcp-remove'].run(page);
    await page.locator('[data-mcp-run]').click();
    await pause(page, 600);
  }),
  'settings-lsp': mock('demo,lsp', (page) => openSettings(page, 'Language servers')),
  'settings-lsp-download': mock('demo,lsp', async (page) => {
    await openSettings(page, 'Language servers');
    await page.getByRole('button', { name: 'Download clangd' }).click();
    await pause(page, 700);
  }),
  'settings-lsp-notices': mock('demo,lsp', async (page) => {
    await openSettings(page, 'Language servers');
    await page.locator('[data-lsp-server="texlab"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  'lsp-prompt': mock('demo,lsp-prompt', (page) => pause(page, 700)),
  'dev-tooltip': mock('demo', async (page) => {
    await page.getByRole('button', { name: 'DEV', exact: true }).hover();
    await pause(page, 700);
  }),

  // The frame budget while a long chat streams fast (brief 11: rAF p95 < 16 ms), and while
  // the user scrolls a 2,000-message history.
  perf: mock('perf,open:m1', async (page) => {
    await pause(page, 1200);
    const p95 = await framesP95(page, 300);
    console.log(`ui-snapshot: streaming rAF p95 ${p95.toFixed(1)} ms`);
  }),
  // W3-01a Accept: 20 tasks reporting progress keep rAF p95 under 16 ms (Activity tab open).
  'perf-activity': mock('demo,act-perf,open:m1,panel:activity', async (page) => {
    await pause(page, 1500);
    const p95 = await framesP95(page, 300);
    console.log(`ui-snapshot: activity rAF p95 ${p95.toFixed(1)} ms`);
  }),
  'perf-scroll': mock('long,open:m1', async (page) => {
    await pause(page, 800);
    const scroller = page.getByRole('log', { name: 'Conversation' });
    const box = await scroller.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const measuring = framesP95(page, 240);
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, -900);
      await page.waitForTimeout(16);
    }
    const p95 = await measuring;
    console.log(`ui-snapshot: scrolling rAF p95 ${p95.toFixed(1)} ms`);
  }),

  // W2-07a: honest chips, the Fable confirmation, the Session popover, the account chip,
  // the BT-05 banner, the `/` menu and the home chips' labels.
  'chips-pending': mock('demo,slow-options,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Permission mode', '[data-mode="plan"]');
    await pause(page, 500);
  }),
  'chips-rollback': mock('demo,action-error,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', '[data-model="haiku"]');
    await pause(page, 600);
  }),
  'chips-next-start': mock('demo,open:m3', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', '[data-model="sonnet"]');
    await pickChip(page, 'Permission mode', '[data-mode="acceptEdits"]');
    await pause(page, 400);
  }),
  'chips-stored': mock('demo,stored-options,open:m3', (page) => pause(page, 900)),
  'fable-chat': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await pickChip(page, 'Model', '[data-model="fable"]');
    await pause(page, 300);
  }),
  'fable-chat-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page, 400);
  }),
  'fable-home': mock('demo', async (page) => {
    await pause(page, 600);
    await page.getByRole('textbox', { name: 'Task description' }).click();
    await page.keyboard.type('Refactor the session store into sub-stores.');
    await pickChip(page, 'Model', '[data-model="fable"]');
    await pause(page, 300);
  }),
  'session-popover': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await page.locator('[data-session-trigger]').click();
    await pause(page, 400);
  }),
  'account-chip': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await page.locator('[data-account-chip]').hover();
    await pause(page, 900);
  }),
  'banner-runtime-files': mock('demo,runtime-files,open:m1', (page) => pause(page, 1200)),
  'banner-internal-error': mock('demo,internal-error,open:m1', (page) => pause(page, 1200)),
  'slash-menu': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 300);
    await page.keyboard.press('ArrowDown');
    await pause(page, 300);
  }),
  // W3-02c: the `/` menu over m1's 96 commands (the ext mock): grouped by source, a
  // description word, an alias, recently sent commands first; the timeline's source chips.
  'slash-grouped': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 300);
  }),
  'slash-search': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/spreadsheet');
    await pause(page, 300);
  }),
  'slash-fuzzy': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/tri');
    await pause(page, 300);
  }),
  'slash-alias': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await chatBox(page).click();
    await page.keyboard.type('/reset');
    await pause(page, 300);
  }),
  'slash-recent': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 700);
    await page.evaluate(() => localStorage.removeItem('monolith.composer.recentCommands'));
    await typeInComposer(page, '/ship:tag v1.4.0');
    await pause(page, 2500);
    await typeInComposer(page, '/compact keep the API notes');
    await pause(page, 2500);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 300);
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await pause(page, 300);
  }),
  'ext-chips': mock('demo,ext,open:m1', async (page) => {
    await pause(page, 1200);
    await page.locator('[data-subagent] button[aria-expanded]').last().click();
    await pause(page, 500);
  }),
  'home-chips': mock('demo', (page) => pause(page, 900)),
  'chat-menu-closed': mock('demo,open:m1', async (page) => {
    await pause(page, 700);
    await page.getByRole('button', { name: 'Chat actions' }).click();
    await pause(page, 300);
    // Stop with the mouse: the menu hands the focus back to its button (no tooltip then).
    await page.getByRole('menuitem', { name: /Stop Claude Code/ }).click();
    await page.mouse.move(700, 400);
    await pause(page, 900);
  }),

  // Live scenarios: the real core and the structured transport with fake-claude
  // (MONOLITH_DEV_CLAUDE_EXE, docs/design/session-runtime.md "Native files"), on a
  // throwaway data root. They change that data root; run them in the order listed.
  // fake-claude reacts to words in a prompt: think, read, tool, skill, agent, ask, plan,
  // perm, autodeny, ruledeny, classifier, slow, crash, big (crates/fake-claude/README.md).
  // 2.1.330 has no todo tool on Opus 5.5, so the prompts below ask for rows it can show.
  'live-add-account': async (page) => {
    await openAddAccount(page);
    await pause(page, 1500);
  },
  'live-signin': async (page) => {
    // Continue starts the browser sign-in (`claude auth login`, no console).
    await openAddAccount(page);
    await pause(page, 1200);
    await page.getByRole('button', { name: 'Continue' }).click();
    await pause(page, 400);
  },
  'live-signin-done': async (page) => {
    await openAddAccount(page);
    await pause(page, 1200);
    await page.getByRole('button', { name: 'Continue' }).click();
    await pause(page, 4000);
  },
  'live-signin-console': async (page) => {
    await openAddAccount(page);
    await pause(page, 1200);
    await page.getByRole('button', { name: 'Continue' }).click();
    await pause(page, 400);
    await page.getByRole('button', { name: 'Open sign-in console' }).click();
    await pause(page, 3000);
  },
  'live-project': async (page) => {
    // The native folder picker cannot be driven over CDP: add the scratch folder directly.
    const folder = process.env.UI_SNAPSHOT_PROJECT;
    if (!folder) throw new Error('set UI_SNAPSHOT_PROJECT to a scratch folder');
    await page.evaluate((path) => window.__TAURI_INTERNALS__.invoke('project_add', { path }), folder);
    await page.reload({ waitUntil: 'load' });
    await pause(page, 800);
  },
  'live-trust': async (page) => {
    // The first start in a folder asks for trust: the dialog lists what the folder runs.
    await startFromHome(page, 'Please think, read the files, use the review skill and run a tool', 2500);
  },
  'live-start': async (page) => {
    await startFromHome(page, 'Please think, read the files, use the review skill and run a tool', 2500);
    await page.getByRole('button', { name: 'Trust this folder' }).click();
    await pause(page, 5000);
  },
  'live-chat': async (page) => {
    const chats = page.locator('[aria-labelledby="projects-heading"] ul ul button[data-chat-row]');
    if ((await chats.count()) === 0) {
      await page.locator('[aria-labelledby="projects-heading"] button[aria-expanded="false"]').first().click();
      await pause(page);
    }
    await chats.first().click();
    await pause(page, 2500);
  },
  'live-agent': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'Use an agent to explore, then ask me a question');
    await pause(page, 5000);
  },
  'live-answer': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.locator('[data-card-kind="question"]').getByText('Blue', { exact: true }).click();
    await page.getByRole('button', { name: /^Submit/ }).click();
    await pause(page, 4000);
  },
  'live-perm': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'perm: run the tool');
    await pause(page, 3000);
  },
  // W3-11 live (fake-claude, after live-start): a turn that reports the plan's limits and a
  // sign-in that ends in two days (`limits`, `loginsoon`): the status bar shows the account's
  // fullest window and "Sign-in may end any time"; then the account's popover. The Windows
  // notification of a card while the window is minimized is checked beside the app, from the
  // Action Center's history of Monolith's own groups (docs/reports/w3-11.md).
  'live-attention-status': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'limits loginsoon: report them');
    await pause(page, 3000);
  },
  'live-attention-account': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.locator('footer [data-status-account]').first().click();
    await pause(page);
  },
  // W3-14 live (after live-start, in a project with src/main.rs): the Files tree opens
  // src/main.rs in the editor (README.md would open W3-06b's Markdown preview), a line is
  // typed (the dirty dot) and saved by autosave; the capture checks the editor's styles.
  'live-editor': async (page) => {
    await SCENARIOS['live-chat'](page);
    if (!(await page.locator('[data-file-tree]').count())) await page.keyboard.press('Control+Alt+KeyB');
    await pause(page, 800);
    if (!(await page.locator('[data-file-row="src/main.rs"]').count()))
      await page.locator('[data-file-row="src"]').click();
    await pause(page, 500);
    await page.locator('[data-file-row="src/main.rs"]').dblclick();
    await page.locator('[data-editor-pane] .cm-content').waitFor({ timeout: 10_000 });
    await page.locator('[data-editor-pane] .cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('// Edited in Monolith.');
    await pause(page, 200);
  },
  // W4-10 live (after live-start, in a scratch Cargo project with src/main.rs and src/lib.rs,
  // and a language server for Rust: the live-downloaded rust-analyzer, or fake-lsp as a Custom
  // server). The first file shows the L16 card; Start runs the server; then diagnostics,
  // hover, completion, go to definition and the Problems panel, each a capture.
  'live-lsp-confirm': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await page.locator('[data-lsp-confirm]').waitFor({ timeout: 15_000 });
  },
  'live-lsp-start': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await page.locator('[data-lsp-start]').click();
    await waitForServer(page);
    await page.locator('[data-editor-pane] .cm-lintRange-error').first().waitFor({ timeout: 90_000 });
    await pause(page, 600);
  },
  'live-lsp-diagnostics': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    const squiggle = page.locator('[data-editor-pane] .cm-lintRange-error').first();
    await squiggle.waitFor({ timeout: 90_000 });
    await squiggle.hover();
    await page.locator('.cm-tooltip-lint').waitFor({ timeout: 10_000 });
    await pause(page, 300);
  },
  'live-lsp-hover': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    await hoverWord(page, 'add_numbers');
    await page.locator('.cm-lsp-hover').waitFor({ timeout: 30_000 });
    await pause(page, 400);
  },
  'live-lsp-completion': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    await clickAfterWord(page, 'println!');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('gree', { delay: 60 });
    await page.locator('.cm-tooltip-autocomplete').waitFor({ timeout: 30_000 });
    await pause(page, 400);
  },
  'live-lsp-definition': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    await clickAfterWord(page, 'greeting(', -3);
    await page.keyboard.press('F12');
    await page.locator('[data-editor-pane]:visible .cm-line', { hasText: 'pub fn greeting' }).waitFor({ timeout: 30_000 });
    await pause(page, 800);
  },
  'live-lsp-problems': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    await page.locator('[data-editor-pane] .cm-lintRange-error').first().waitFor({ timeout: 90_000 });
    await page.locator('[data-footer-problems]').click();
    await page.locator('[data-problems-panel] [data-problem]').first().waitFor({ timeout: 10_000 });
    await pause(page, 400);
  },
  'live-lsp-rename': async (page) => {
    await openEditorFile(page, 'src/main.rs');
    await waitForServer(page);
    await clickAfterWord(page, 'let total', -2);
    await page.keyboard.press('F2');
    await page.locator('.cm-lsp-rename-panel input').fill('sum');
    await page.keyboard.press('Enter');
    await page.locator('[data-lsp-preview]').waitFor({ timeout: 30_000 });
    await pause(page, 400);
  },
  // W3-05 live (fake-claude, after live-start; MONOLITH_DEV_CAPTURE=1 records stdin): four
  // more turns with only the composer on screen fill the ring and write no read; opening
  // the Usage tab writes one get_context_usage and one get_settings.
  // W3-02a: the Extensions tab of a live chat (fake-claude; the scratch project's .mcp.json
  // has a stdio and an HTTP server, pending for a few seconds), the tab closed again, and
  // Turn off on the first server that offers it.
  'live-ext-tab': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openPanelTab(page, 'Extensions');
    await pause(page, 6500);
  },
  'live-ext-close': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openPanelTab(page, 'Extensions');
    await pause(page, 3000);
    // Everything the chat's stdin gets after this moment came after the tab closed.
    console.log(`ui-snapshot: Extensions tab closed at ${Date.now()}`);
    await openPanelTab(page, 'Changes');
    await pause(page, 16000);
  },
  'live-ext-toggle': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openPanelTab(page, 'Extensions');
    await pause(page, 2500);
    await page.locator('[data-server-action="turnOff"]').first().click();
    await pause(page, 1500);
  },
  // W3-02b live (fake-claude with FAKE_CLAUDE_EXTENSIONS=rich and FAKE_CLAUDE_MCP=mixed, passed
  // through clean-env.ps1). Run once each, in this order, after live-start: each step starts
  // from the chat's stored state (the choices replay from `extensionChoicesChanged`). The
  // switches after a turn; a plugin turned off (Claude Code holds the reload); Reload, held
  // again, then "Apply now"; a skill off and an agent off (the pending bar); the restart
  // dialog; the restart and a turn after it.
  'live-choices': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'hello');
    await pause(page, 2500);
    await openPanelTab(page, 'Extensions');
    await foldProject(page);
    await pause(page, 1600);
  },
  'live-choices-held': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openPanelTab(page, 'Extensions');
    await foldProject(page);
    await pause(page, 1600);
    await page.locator('[data-choice-switch="issue-kit@market"]').click();
    await pause(page, 2500);
  },
  'live-choices-applied': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openPanelTab(page, 'Extensions');
    await foldProject(page);
    await pause(page, 1600);
    await page.locator('[data-reload="plugins"]').click();
    await pause(page, 1500);
    await page.locator('[data-held-now]').click();
    await pause(page, 2000);
    await page.locator('[data-skill-select="triage"]').selectOption('off');
    await pause(page, 1500);
    await page.locator('[data-choice-switch="agent:reviewer"]').click();
    await pause(page, 1500);
    await page.locator('[data-extensions-tab]').evaluate((el) => el.scrollTo(0, 0));
    await pause(page, 300);
  },
  // After an app restart: a message starts the chat with its stored choices (issue-kit,
  // triage and reviewer stay off), then an output style waits for the next start.
  'live-choices-style': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'started again with my choices');
    await pause(page, 3000);
    await openPanelTab(page, 'Extensions');
    await foldProject(page);
    await pause(page, 1600);
    await page.locator('[data-style-select]').selectOption('Explanatory');
    await pause(page, 1500);
    await page.locator('[data-extensions-tab]').evaluate((el) => el.scrollTo(0, 0));
    await pause(page, 300);
  },
  'live-choices-restart': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openPanelTab(page, 'Extensions');
    await foldProject(page);
    await pause(page, 1600);
    await page.locator('[data-apply-now]').click();
    await pause(page, 600);
  },
  'live-choices-restarted': async (page) => {
    await SCENARIOS['live-choices-restart'](page);
    await page.locator('[data-restart-now]').click();
    await pause(page, 4000);
    await typeInComposer(page, 'after the restart');
    await pause(page, 3000);
    await page.locator('[data-extensions-group="plugins"]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  },
  'live-ext-signin': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openPanelTab(page, 'Extensions');
    await pause(page, 2500);
    await page.locator('[data-server-action="signIn"]').first().click();
    await pause(page, 4000);
  },
  // W3-07 live (fake-claude; the dev app with MONOLITH_DEV_ELICITATION_HOOK=0 for the stdio
  // route and MONOLITH_DEV_CAPTURE=1 to count stdin): the Permissions tab reads once on open
  // and nothing after it closes; "View rules…" on a permission card opens it filtered; an MCP
  // elicitation on the chat's own channel, answered on a click; a URL one.
  'live-perm-tab': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openPanelTab(page, 'Permissions');
    await pause(page, 2500);
  },
  'live-perm-close': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openPanelTab(page, 'Permissions');
    await pause(page, 2000);
    // Everything the chat's stdin gets after this moment came after the tab closed.
    console.log(`ui-snapshot: Permissions tab closed at ${Date.now()}`);
    await openPanelTab(page, 'Changes');
    await pause(page, 8000);
  },
  'live-perm-card': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'perm: run the tool');
    await pause(page, 3000);
  },
  'live-perm-view-rules': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('button', { name: /View rules/ }).last().click();
    await pause(page, 2500);
  },
  'live-perm-always': async (page) => {
    // The card's own "Always allow" option, saved where the CLI suggested (this project, for you).
    await SCENARIOS['live-chat'](page);
    await page.locator('[data-card-kind="permission"]').last().getByRole('button', { name: /^Always allow/ }).click();
    await pause(page, 2500);
  },
  'live-perm-refresh': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openPanelTab(page, 'Permissions');
    await pause(page, 1500);
    await page.getByRole('button', { name: 'Refresh' }).first().click();
    await pause(page, 2000);
  },
  'live-elicit': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'elicit a color');
    await pause(page, 3000);
  },
  'live-elicit-answer': async (page) => {
    await SCENARIOS['live-chat'](page);
    const card = page.locator('[data-card-kind="elicitation"]').last();
    await card.getByRole('textbox').first().fill('teal');
    await card.getByRole('button', { name: /^Submit/ }).click();
    await pause(page, 3000);
  },
  'live-elicit-link': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'elicit link');
    await pause(page, 3000);
  },
  'live-elicit-decline': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.locator('[data-card-kind="elicitation"]').last().getByRole('button', { name: /^Decline/ }).click();
    await pause(page, 2500);
  },
  // W3-02c live (fake-claude, plain): a skill, an Explore agent and an MCP call; the Usage
  // tab's breakdown then names the agent's source; the `/` menu grouped, then with the
  // command just sent first.
  'live-chips': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'skill agent screenshot');
    await pause(page, 6000);
  },
  'live-chips-usage': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openPanelTab(page, 'Usage');
    await pause(page, 3000);
  },
  'live-slash': async (page) => {
    await SCENARIOS['live-chat'](page);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 400);
  },
  'live-slash-recent': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, '/review the bridge changes');
    await pause(page, 4000);
    await chatBox(page).click();
    await page.keyboard.type('/');
    await pause(page, 400);
  },
  'live-usage-ring': async (page) => {
    await SCENARIOS['live-chat'](page);
    for (let i = 1; i <= 4; i++) {
      await typeInComposer(page, `Turn ${i}: a short answer please`);
      await pause(page, 2500);
    }
    await pause(page, 500);
  },
  'live-usage-tab': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('button', { name: 'Show side panel' }).click();
    await pause(page, 300);
    await page.getByRole('tab', { name: 'Usage' }).click();
    await pause(page, 2500);
  },
  // W2-11 live (docs/design/worktrees.md): a worktree chat on live-project's scratch
  // repository (a git repository with a commit), then its removal. Trust is asked twice:
  // for the project folder (git runs its hooks) and for the new worktree's own folder.
  'live-worktree': async (page) => {
    await page.locator('[data-worktree-chip]').click();
    await pause(page, 1500);
    await startFromHome(page, 'Hello from a worktree', 1500);
    const review = page.getByRole('button', { name: /^Review folder/ });
    if (await review.isVisible()) {
      await review.click();
      await pause(page, 1200);
      await page.getByRole('button', { name: 'Trust this folder' }).click();
      await pause(page, 1500);
    }
    await page.getByRole('button', { name: 'Create and start' }).click();
    await pause(page, 4000);
    await page.getByRole('button', { name: 'Trust this folder' }).click();
    await pause(page, 5000);
  },
  'live-worktree-remove': async (page) => {
    await SCENARIOS['live-chat'](page);
    // A running chat blocks the removal: stop it first (the user's click).
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop/ }).click();
    await pause(page, 2500);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /Remove worktree/ }).click();
    await pause(page, 1500);
    await page.getByRole('checkbox', { name: /Checked/ }).click();
    await pause(page);
    await page.getByRole('button', { name: 'Remove worktree' }).click();
    await pause(page, 2500);
  },
  // W3-08 live (chat-structured.md 15), after live-start: a rename while the CLI runs
  // (rename_session; the sidebar row follows), a queued message taken back
  // (cancel_async_message; the bubble goes after the receipt, its text returns), Archive
  // and Unarchive from the row. Export opens the system save dialog, which CDP cannot
  // drive: the scenario stops with the dialog open.
  'live-rename': async (page) => {
    await openLiveChat(page, false);
    await typeInComposer(page, 'lengthy story please');
    await pause(page, 800);
    await page.locator('#chat-title').click();
    await pause(page, 300);
    await page.keyboard.press('Control+KeyA');
    await page.keyboard.type('Renamed while running');
    await page.keyboard.press('Enter');
    await pause(page, 1500);
  },
  'live-queue-takeback': async (page) => {
    await openLiveChat(page, false);
    await typeInComposer(page, 'lengthy story again');
    await pause(page, 800);
    await typeInComposer(page, 'and then take this back');
    await pause(page, 800);
    await page.getByRole('button', { name: 'Take back' }).click();
    await pause(page, 1500);
  },
  // W3-12 live (fake-claude), after live-start: Branch chat with a first message; the new
  // chat opens with the parent's history above the divider; live-branch-top shows its start.
  'live-branch': async (page) => {
    await openLiveChat(page, false);
    await openChatMenu(page);
    await page.locator('[data-branch-chat]').click();
    await pause(page, 500);
    await page.locator('[data-branch-dialog] textarea').fill('hello from the branch');
    await page.locator('[data-branch-confirm]').click();
    await pause(page, 6000);
  },
  'live-branch-top': async (page) => {
    await pause(page, 800);
    const branch = page.locator('[data-chat-row-wrap]').filter({ has: page.locator('[data-branch-glyph]') });
    await branch.first().locator('button[data-chat-row]').click();
    await pause(page, 1500);
    await page.locator('[role="log"][aria-label="Conversation"]').evaluate((el) => el.scrollTo({ top: 0 }));
    await pause(page, 800);
  },
  'live-export': async (page) => {
    await openLiveChat(page, false);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Export as Markdown/ }).click();
    await pause(page, 1500);
  },
  'live-archive': async (page) => {
    await openLiveChat(page, false);
    const row = page.locator('[aria-labelledby="projects-heading"] [data-chat-row-wrap]').first();
    await row.hover();
    await row.getByRole('button', { name: /^Archive / }).click();
    await pause(page, 800);
    await page.locator('[data-archived-toggle]').click();
    await pause(page, 600);
  },
  'live-unarchive': async (page) => {
    await page.locator('[data-archived-toggle]').click();
    await pause(page, 600);
    const row = page.locator('[data-archived-section] [data-chat-row-wrap]').first();
    await row.hover();
    await row.getByRole('button', { name: /^Unarchive / }).click();
    await pause(page, 800);
  },
  // W3-03b live (ADR 0011 as amended on 2026-11-24), after live-start: the plain project
  // chat's Bypass row offers "Set up…"; the dialog turns it on (the chat restarts with
  // --allow-dangerously-skip-permissions at the next message, in Bypass), and "Turn off
  // Bypass for this chat" drops the flag at the next launch.
  'live-bypass-plain': async (page) => {
    await openLiveChat(page, false);
    await openModeMenu(page);
  },
  'live-bypass-dialog': async (page) => {
    await openLiveChat(page, false);
    await openModeMenu(page);
    await page.locator('[data-bypass="setup"]').click();
    await pause(page, 600);
  },
  'live-bypass-on': async (page) => {
    await SCENARIOS['live-bypass-dialog'](page);
    await page.getByRole('button', { name: 'Turn on bypass' }).click();
    await pause(page, 1500);
  },
  'live-bypass-send': async (page) => {
    await openLiveChat(page, false);
    await typeInComposer(page, 'perm: run the tool in bypass');
    await pause(page, 5000);
  },
  'live-bypass-off': async (page) => {
    await openLiveChat(page, false);
    await openModeMenu(page);
    await page.locator('[data-bypass="off"]').click();
    await pause(page, 1500);
    await typeInComposer(page, 'perm: run the tool again');
    await pause(page, 5000);
  },
  // W2-07a live (fake-claude): the Fable confirmation asks once per chat; a mode change
  // during a launch; two sends of the same words each confirmed by their own prompt; the
  // chips after an app restart (run live-chips-stored after restarting the app).
  'live-fable': async (page) => {
    await SCENARIOS['live-chat'](page);
    await pickChip(page, 'Model', '[data-model="fable"]');
    const first = await page.locator('[data-fable-confirm]').count();
    await page.locator('[data-fable-use]').click();
    await pause(page, 1200);
    await pickChip(page, 'Model', '[data-model="opus"]');
    await pause(page, 1200);
    await pickChip(page, 'Model', '[data-model="fable"]');
    await pause(page, 1200);
    const second = await page.locator('[data-fable-confirm]').count();
    console.log(`ui-snapshot: Fable asked ${first} then ${second} time(s)`);
  },
  'live-mode-launch': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop/ }).click();
    await pause(page, 2500);
    // The send resumes the chat; the mode is picked while that launch runs.
    await typeInComposer(page, 'hello again');
    await pickChip(page, 'Permission mode', '[data-mode="plan"]');
    await pause(page, 5000);
    const chip = await page.getByRole('button', { name: /^Permission mode:/ }).getAttribute('aria-label');
    console.log(`ui-snapshot: after the launch the chip reads "${chip}"`);
  },
  'live-bubbles': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'slow story');
    await pause(page, 600);
    await typeInComposer(page, 'yes');
    await typeInComposer(page, 'yes');
    await pause(page, 9000);
    const yes = page.locator('[data-user-message]').filter({ hasText: /^\s*yes\s*$/ });
    const pending = page.locator('[data-user-message] .opacity-70');
    console.log(`ui-snapshot: "yes" bubbles ${await yes.count()}, pending ${await pending.count()}`);
  },
  'live-chips-stored': async (page) => {
    await SCENARIOS['live-chat'](page);
    const chips = await page
      .locator('[aria-label^="Model:"], [aria-label^="Permission mode:"], [aria-label^="Effort:"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    console.log(`ui-snapshot: chips ${JSON.stringify(chips)}`);
  },
  // Wave 1 live: the CLI's catalog, effort and Ultracode, Auto, the scope picker, the live
  // thinking row, and the Working row after an approval.
  'live-model-menu': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('button', { name: /^Model:/ }).click();
    await pause(page);
  },
  'live-effort-menu': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('button', { name: /^Effort:/ }).click();
    await pause(page);
  },
  'live-effort-high': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('button', { name: /^Effort:/ }).click();
    await pause(page);
    await page.getByRole('menuitem', { name: /^High/ }).click();
    await pause(page, 900);
  },
  'live-mode-menu': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('button', { name: /^Permission mode:/ }).click();
    await pause(page);
  },
  'live-thinking': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'ponder over it');
    await pause(page, 1500);
  },
  'live-perm-scope': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'perm: run the tool');
    await pause(page, 2500);
    await page.locator('[data-scope-picker]').first().click();
    await pause(page);
  },
  'live-perm-always-user': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.locator('[data-scope-picker]').first().click();
    await pause(page);
    await page.locator('[data-scope="userSettings"]').click();
    await pause(page);
    await page.locator('[data-always-option] > button').first().click();
    await pause(page, 2500);
  },
  'live-perm-working': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'perm ponder: run the tool, then think');
    await pause(page, 2500);
    await page.getByRole('button', { name: 'Allow once' }).click();
    await pause(page, 900);
  },
  'live-perm-allow': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('button', { name: 'Allow once' }).click();
    await pause(page, 3000);
  },
  'live-plan': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'Make a plan first');
    await pause(page, 3000);
  },
  'live-plan-approve': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await pause(page, 3000);
  },
  'live-interrupt': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'slow please take your time');
    await page.getByRole('button', { name: 'Stop (Esc)' }).click();
    await pause(page, 2500);
  },
  'live-crash': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'crash now');
    await pause(page, 3000);
  },
  'live-retry': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('button', { name: 'Retry' }).click();
    await pause(page, 5000);
  },
  'live-stop': async (page) => {
    await SCENARIOS['live-chat'](page);
    await openChatMenu(page);
    await page.getByRole('menuitem', { name: /^Stop Claude Code/ }).click();
    await pause(page, 4000);
  },
  // W2-05 live: a denial without a card (auto mode and a rule), the classifier notice, then
  // a reload that replays them from the log.
  'live-denied': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'autodeny ruledeny classifier: clean the build and read the env file');
    await pause(page, 3500);
  },
  'live-reload': async (page) => {
    await page.reload({ waitUntil: 'load' });
    await pause(page, 900);
    await SCENARIOS['live-chat'](page);
  },
  'live-resume': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'Hello again after the stop');
    await pause(page, 5000);
  },
  'live-panel': async (page) => {
    await SCENARIOS['live-chat'](page);
    await page.getByRole('button', { name: 'Show side panel' }).click();
    await pause(page, 600);
  },
  'live-accounts': async (page) => openSettings(page, 'Accounts'),
  'live-cli': async (page) => openSettings(page, 'Command line'),
  // W2-10 live (docs/design/activity.md): a background agent beside a long reply. Since
  // W3-01a Esc stops the reply only (perTaskStopAffordance) and the agent runs on (the
  // note; fake-claude then ends it after its idle time, with a labelled notification turn);
  // its own Stop ends it if it still runs. Writes live-bg-1-esc.png on the way.
  'live-bg': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'background lengthy: map the crates while you explain');
    await pause(page, 2500);
    await page.keyboard.press('Escape');
    await pause(page, 200);
    await page.screenshot({ path: join(outDir, 'live-bg-1-esc.png') });
    const stop = page.locator('[data-subagent] [data-task-stop]').last();
    if (await stop.isVisible().catch(() => false)) await stop.click();
    await pause(page, 1500);
    await page.locator('[data-subagent][data-background]').last().scrollIntoViewIfNeeded();
    await pause(page, 300);
  },
  // W3-01a live (fake-claude): a background agent with a child, a dev server and a wakeup
  // beside a long reply (fake-claude ends its background agent once the chat is idle, so
  // the reply keeps it running). The Activity tab, the agent's Stop (it asks), Esc (the
  // reply stops, the dev server keeps running), then the dev server's output. Writes
  // live-activity-1-tab.png, -2-ask.png, -3-stopped.png and -4-esc.png on the way.
  'live-activity': async (page) => {
    await SCENARIOS['live-chat'](page);
    await typeInComposer(page, 'background nested bgshell wakeup lengthy: map the crates and start the dev server');
    await pause(page, 2000);
    if (!(await page.locator('[data-activity-tab]').isVisible().catch(() => false))) {
      await page.locator('[data-activity-counts]').click();
      await pause(page, 600);
    }
    await page.screenshot({ path: join(outDir, 'live-activity-1-tab.png') });
    await page.locator('[data-task-row][data-kind="agent"][data-level="0"] [data-task-stop]').first().click();
    await pause(page, 300);
    await page.screenshot({ path: join(outDir, 'live-activity-2-ask.png') });
    await page.locator('[data-task-confirm-stop]').click();
    await pause(page, 1200);
    await page.screenshot({ path: join(outDir, 'live-activity-3-stopped.png') });
    await page.keyboard.press('Escape');
    await pause(page, 1200);
    await page.screenshot({ path: join(outDir, 'live-activity-4-esc.png') });
    await page.locator('[data-task-row="bash_1"] [data-task-output-toggle]').click();
    await pause(page, 4500);
  },
  // W3-01b live (fake-claude): background work in two chats of two projects. First
  // live-running-projects adds the two scratch folders UI_SNAPSHOT_PROJECT and
  // UI_SNAPSHOT_PROJECT_B. Then live-running: a chat in the first runs a dev server and
  // schedules a cron, and its turn ends; a chat in the second runs two agents and a command
  // beside a long reply. The rows, the collapsed first project, the tabs and the title bar
  // count them; the title bar's popover lists both chats; Stop on the first chat's command
  // stops it at once; once the second reply ends its agents end and its tab reads
  // "Background". Writes live-running-1-working.png, -2-popover.png, -3-stopped.png and
  // -4-collapsed.png on the way.
  'live-running-projects': async (page) => {
    for (const folder of [process.env.UI_SNAPSHOT_PROJECT, process.env.UI_SNAPSHOT_PROJECT_B]) {
      if (!folder) throw new Error('set UI_SNAPSHOT_PROJECT and UI_SNAPSHOT_PROJECT_B to two scratch folders');
      await page.evaluate((path) => window.__TAURI_INTERNALS__.invoke('project_add', { path }), folder);
    }
    await page.reload({ waitUntil: 'load' });
    await pause(page, 800);
  },
  'live-running': async (page) => {
    const [first, second] = [process.env.UI_SNAPSHOT_PROJECT, process.env.UI_SNAPSHOT_PROJECT_B].map((f) => {
      if (!f) throw new Error('set UI_SNAPSHOT_PROJECT and UI_SNAPSHOT_PROJECT_B to two scratch folders');
      return f.split(/[\\/]/u).filter(Boolean).pop();
    });
    const startIn = async (project, prompt) => {
      await page.getByRole('button', { name: `New chat in ${project}`, exact: true }).click();
      await pause(page, 400);
      await startFromHome(page, prompt, 1500);
      const trust = page.getByRole('button', { name: 'Trust this folder' });
      if (await trust.isVisible().catch(() => false)) {
        await trust.click();
        await pause(page, 1500);
      }
    };
    await startIn(first, 'bgshell cron: start the dev server and check the build every 5 minutes');
    await pause(page, 2500);
    await startIn(second, 'background nested bgshell lengthy: map the crates while you explain');
    await pause(page, 1500);
    await page.screenshot({ path: join(outDir, 'live-running-1-working.png') });
    await page.locator('[data-running-trigger]').click();
    await pause(page, 500);
    await page.screenshot({ path: join(outDir, 'live-running-2-popover.png') });
    // The first chat's command: a command stops on the click (no question).
    const firstChat = page.locator('[data-running-chat]').filter({ hasText: first }).first();
    await firstChat.locator('[data-running-task][data-kind="shell"] [data-running-stop]').click();
    await pause(page, 1500);
    await page.screenshot({ path: join(outDir, 'live-running-3-stopped.png') });
    await page.keyboard.press('Escape');
    // The second reply ends, its agents end (fake-claude: shortly after the turn) and the
    // task-notification turn runs; its command keeps running.
    await page.locator('[data-center-tab="chat"] [data-state="background"]').waitFor({ timeout: 40_000 });
    await pause(page, 800);
    const project = page.getByRole('button', { name: first, exact: true });
    if ((await project.getAttribute('aria-expanded')) === 'true') await project.click();
    // Away from the row: its hover actions take the counts' place.
    await page.mouse.move(500, 500);
    await pause(page, 600);
    await page.screenshot({ path: join(outDir, 'live-running-4-collapsed.png') });
    await page.locator('[data-running-trigger]').click();
    await pause(page, 500);
  },
  // W3-01c: "Show Claude's checklist" on for the account (Settings › Accounts), then a new
  // chat whose prompt runs a workflow, makes a checklist and schedules a cron. The Workflow
  // card waits for the click; Allow once starts the run; the Activity tab lists the run with
  // its phases, the cron and the checklist with ids; "Ask to cancel" fills the box and sends
  // nothing. Writes live-workflows-1-card.png, -2-tab.png on the way.
  'live-checklist-on': async (page) => {
    await openSettings(page, 'Accounts');
    const toggle = page.locator('[data-setting="checklist"] [role="switch"]').first();
    await toggle.scrollIntoViewIfNeeded();
    if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
    await pause(page, 600);
  },
  'live-workflows': async (page) => {
    await startFromHome(page, 'workflow todo cron: audit the routes, keep a checklist, check the deploy', 3500);
    await page.locator('[data-workflow-card]').waitFor({ timeout: 15_000 });
    await pause(page, 400);
    await page.screenshot({ path: join(outDir, 'live-workflows-1-card.png') });
    await page.getByRole('button', { name: /^Once|^Allow once/ }).first().click();
    await pause(page, 2500);
    if (!(await page.locator('[data-activity-tab]').isVisible().catch(() => false))) {
      await page.locator('[data-activity-counts]').click();
      await pause(page, 600);
    }
    await page.screenshot({ path: join(outDir, 'live-workflows-2-tab.png') });
    await page.locator('[data-scheduled-job^="cron:"] [data-ask-to-cancel]').click();
    await pause(page, 800);
  },
  // W4-08b: the browser pane on the dev mocks (the mock page is a box over the app, as the
  // engine's window is). The real engine needs a desktop: docs/reports/w4-08b.md.
  'browser-page': mock('demo,open:m1,browser,browser-two', (page) => pause(page, 1600)),
  'browser-start': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.keyboard.press('Control+Shift+KeyB');
    await pause(page, 900);
  }),
  // Words that are no address: nothing is sent before an engine is picked. Over a page the bar
  // keeps the page's own address (writes browser-search-1-page.png).
  'browser-search': mock('demo,open:m1,browser,browser-search', async (page) => {
    await pause(page, 1600);
    await page.getByRole('tab', { name: 'Issue tracker' }).click();
    await pause(page, 500);
    await page.locator('[data-browser-address]').fill('accounts.example.com secure sign-in');
    await page.keyboard.press('Enter');
    await pause(page, 500);
    await page.screenshot({ path: join(outDir, 'browser-search-1-page.png') });
    await page.getByRole('tab', { name: 'New tab' }).click();
    await pause(page, 500);
  }),
  // What was typed stays while the profiles are read.
  'browser-pending': mock('demo,open:m1,browser-slow', async (page) => {
    await pause(page, 600);
    await page.keyboard.press('Control+Shift+KeyB');
    await pause(page, 600);
    await page.locator('[data-browser-address]').fill('localhost:3000/issues');
    await page.keyboard.press('Enter');
    await pause(page, 500);
  }),
  // A site that does not answer: the address stays, and can be copied.
  'browser-silent': mock('demo,open:m1,browser-silent', async (page) => {
    await pause(page, 600);
    await page.keyboard.press('Control+Shift+KeyB');
    await pause(page, 600);
    await page.locator('[data-browser-address]').fill('https://slow.example.org/report');
    await page.keyboard.press('Enter');
    await pause(page, 900);
    await page.locator('[data-browser-menu]').click();
    await pause(page, 300);
  }),
  'browser-ask': mock('demo,open:m1,browser-ask', (page) => pause(page, 1600)),
  'browser-dialog': mock('demo,open:m1,browser-dialog', (page) => pause(page, 1600)),
  'browser-download': mock('demo,open:m1,browser-download', (page) => pause(page, 1600)),
  'browser-error': mock('demo,open:m1,browser-error', (page) => pause(page, 1600)),
  'browser-guard': mock('demo,open:m1,browser-guard', (page) => pause(page, 1600)),
  // An HTML file: offline with the popover open (the page is frozen under it).
  'browser-file': mock('demo,open:m1,browser-file', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-browser-web]').click();
    await pause(page, 500);
  }),
  'browser-web': mock('demo,open:m1,browser-web', async (page) => {
    await pause(page, 2200);
    await page.locator('[data-browser-web]').click();
    await pause(page, 500);
  }),
  'browser-identity': mock('demo,open:m1,browser', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-browser-identity]').first().click();
    await pause(page, 500);
  }),
  // The profiles are not known: Private is all there is to pick.
  'browser-private': mock('demo,open:m1,browser,browser-none', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-browser-identity]').first().click();
    await pause(page, 500);
  }),
  'browser-link': mock('demo,open:m1,browser', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-browser-menu]').click();
    await pause(page, 300);
    await page.getByRole('menuitem', { name: 'Open in system browser…' }).click();
    await pause(page, 600);
  }),
  'browser-settings': mock('demo,open:m1,browser-stale', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser');
    await pause(page, 600);
    await page.locator('[data-browser-sites]').scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),
  // The browser profiles: a row under the pointer with its menu, a row that is edited, and one that
  // is made and has a name of another (browser-profiles-1-menu.png, -2-edit.png; the screenshot is
  // the last).
  'browser-profiles': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser');
    await pause(page, 600);
    await page.locator('[data-browser-profiles]').scrollIntoViewIfNeeded();
    await page.locator('[data-profile-row="b2"]').hover();
    await page.locator('[data-profile-menu="b2"]').click();
    await pause(page, 400);
    await page.screenshot({ path: join(outDir, 'browser-profiles-1-menu.png') });
    await page.locator('[data-profile-edit]').click();
    await pause(page, 400);
    await page.screenshot({ path: join(outDir, 'browser-profiles-2-edit.png') });
    await page.keyboard.press('Escape');
    await pause(page, 300);
    // Escape closed the form alone.
    if (!(await page.locator('[data-browser-profiles]').isVisible())) throw new Error('the settings closed');
    await page.locator('[data-profile-add]').click();
    await page.keyboard.type('work');
    await page.keyboard.press('Enter');
    await page.getByText('Another profile has this name.').waitFor();
    await pause(page, 300);
  }),
  // A row that is dragged, and moved with the arrows; the order is the menu's (the screenshot).
  'browser-profiles-order': mock('demo,open:m1,browser', async (page) => {
    await pause(page, 1600);
    await openSettings(page, 'Browser');
    await pause(page, 600);
    const order = () =>
      page.locator('[data-profile-row]').evaluateAll((rows) => rows.map((r) => r.dataset.profileRow).join());
    await page.locator('[data-browser-profiles]').scrollIntoViewIfNeeded();
    await page.locator('[data-profile-row="b1"]').hover();
    const from = await page.locator('[data-profile-handle="b1"]').boundingBox();
    const to = await page.locator('[data-profile-row="b3"]').boundingBox();
    if (!from || !to) throw new Error('no handle');
    await page.mouse.move(from.x + 8, from.y + 12);
    await page.mouse.down();
    await page.mouse.move(from.x + 8, to.y + to.height - 4, { steps: 12 });
    await pause(page, 200);
    await page.screenshot({ path: join(outDir, 'browser-profiles-order-1-drag.png') });
    await page.mouse.up();
    await pause(page, 300);
    if ((await order()) !== 'b2,b3,b1') throw new Error(`dragged: ${await order()}`);
    await page.locator('[data-profile-handle="b1"]').focus();
    await page.keyboard.press('ArrowUp');
    await pause(page, 300);
    if ((await order()) !== 'b2,b1,b3') throw new Error(`moved: ${await order()}`);
    if (!(await page.locator('[data-profile-handle="b1"]').evaluate((el) => el === document.activeElement)))
      throw new Error('the handle lost the focus');
    await page.keyboard.press('Escape');
    await pause(page, 400);
    await page.locator('[data-browser-identity]').first().click();
    await pause(page, 500);
  }),
  // The first profile alone: it stays, and has nothing to be moved among.
  'browser-profiles-first': mock('demo,open:m1,browser-first', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser');
    await pause(page, 600);
    await page.locator('[data-browser-profiles]').scrollIntoViewIfNeeded();
    await page.locator('[data-profile-menu]').click();
    await pause(page, 400);
  }),
  // Without the database they are not known.
  'browser-profiles-unknown': mock('demo,open:m1,browser-none', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser');
    await pause(page, 600);
    await page.locator('[data-browser-profiles]').scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  // The questions before a profile's data is cleared and before it is removed, and the row while its
  // data goes (writes browser-clear-1-question.png, -2-remove.png).
  'browser-clear': mock('demo,open:m1,browser-slow', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser');
    await pause(page, 5200);
    await page.locator('[data-profile-menu="b2"]').click();
    await page.locator('[data-profile-remove]').click();
    await pause(page, 400);
    await page.screenshot({ path: join(outDir, 'browser-clear-2-remove.png') });
    await page.keyboard.press('Escape');
    await pause(page, 300);
    await page.locator('[data-profile-menu="b2"]').click();
    await page.locator('[data-profile-clear]').click();
    await pause(page, 400);
    await page.screenshot({ path: join(outDir, 'browser-clear-1-question.png') });
    await page.locator('[data-browser-confirm="clear"]').click();
    await pause(page, 500);
  }),
  // Writes browser-file-entry-1-tree.png; the screenshot is the preview tab's own button.
  'browser-file-entry': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openFiles(page);
    for (const dir of ['docs', 'docs/previews']) {
      await page.locator(`[data-file-row="${dir}"]`).click();
      await pause(page, 300);
    }
    await page.locator('[data-file-row="docs/previews/page.html"]').click({ button: 'right' });
    await pause(page, 500);
    await page.screenshot({ path: join(outDir, 'browser-file-entry-1-tree.png') });
    await page.keyboard.press('Escape');
    await page.locator('[data-file-row="docs/previews/page.html"]').click();
    await pause(page, 900);
  }),
  // 900 × 560: the context panel floats and the pane makes room for it.
  'browser-narrow': mock('demo,open:m1,browser,panel:changes', async (page) => {
    await emulateSize(page, 900, 560);
    await pause(page, 1800);
  }),
  // W3-13 phase B: the layout (docs/design/ide-layout.md), the real app on the dev mocks.
  // The approved mocks are in docs/design/ide-layout/; these capture the build.
  "layout-chat": mock("demo,open:m1", (page) => pause(page, 900)),
  "layout-files": mock("demo,open:m1", async (page) => {
    await pause(page, 600);
    await openFiles(page);
    await page
      .locator('[data-file-row="crates/monolith-pty/src/session.rs"]')
      .dblclick();
    await page
      .locator('[data-file-row="crates/monolith-pty/src/lib.rs"]')
      .click();
    await page
      .locator('[data-file-row="crates/monolith-pty/src/session.rs"]')
      .click();
    await pause(page, 700);
  }),
  // Writes layout-path-1-hover.png (a code span naming a file, hovered); the screenshot is
  // after a click on an Edit row's file: a preview tab at the changed line.
  "layout-path": mock("demo,open:m1", async (page) => {
    await pause(page, 600);
    await scrollChat(page, 0.42);
    const span = page
      .locator("[data-path-link]")
      .filter({ hasText: "src/session.rs" })
      .first();
    await span.scrollIntoViewIfNeeded();
    await span.hover();
    await pause(page, 900);
    await page.screenshot({ path: join(outDir, "layout-path-1-hover.png") });
    await page.mouse.move(5, 400);
    const edit = page
      .locator('[data-tool-row="edit"] [data-path-link="tool"]')
      .filter({ hasText: "session.rs" })
      .first();
    // The list is windowed and consecutive edits fold into a group: scroll up until the
    // group with the Edit of session.rs is rendered, and open it.
    const group = page
      .locator('[data-tool-group="edit"] > button[aria-expanded="false"]')
      .first();
    for (const at of [0.42, 0.36, 0.3, 0.25, 0.2, 0.15]) {
      if ((await edit.count()) > 0) break;
      if ((await group.count()) > 0) {
        await group.click();
        await pause(page, 300);
        continue;
      }
      await scrollChat(page, at);
    }
    await edit.scrollIntoViewIfNeeded();
    await edit.click();
    await pause(page, 900);
  }),
  "layout-terminal": mock("demo,open:m1", async (page) => {
    await pause(page, 600);
    await openFiles(page);
    await page
      .locator('[data-file-row="crates/monolith-pty/src/session.rs"]')
      .dblclick();
    await page.locator('[data-center-tab="chat"]').first().click();
    await page.getByRole("button", { name: /^Hide side panel/ }).click();
    await page.keyboard.press("Control+Backquote");
    await pause(page, 1500);
  }),
  "layout-narrow": mock("demo,open:m1", async (page) => {
    await emulateSize(page, 900, 560);
    await pause(page, 600);
    await openFiles(page);
    await page
      .locator('[data-file-row="crates/monolith-pty/src/session.rs"]')
      .dblclick();
    // The mock's language server asks at every Rust file, and covers the tree at this size.
    await page.getByRole("button", { name: "Not now" }).click();
    await page
      .locator('[data-file-row="crates/monolith-pty/tests/resize.rs"]')
      .dblclick();
    await page.getByRole("button", { name: "Not now" }).click();
    await page
      .locator('[data-file-row="crates/monolith-pty/src/lib.rs"]')
      .dblclick();
    await page.locator('[data-center-tab="chat"]').first().click();
    await pause(page, 700);
  }),
  // Switching project swaps the tab set: a file open in monolith, then a chat of
  // loontail-launcher (its own set), then back. Writes layout-project-1-other.png.
  "layout-project": mock("demo,open:m1", async (page) => {
    await pause(page, 600);
    await openFiles(page);
    await page
      .locator('[data-file-row="crates/monolith-pty/src/session.rs"]')
      .dblclick();
    await page
      .getByRole("button", { name: "loontail-launcher", exact: true })
      .click();
    await pause(page, 300);
    await page.locator('[data-chat-row="m6"]').click();
    await pause(page, 900);
    await page.screenshot({ path: join(outDir, "layout-project-1-other.png") });
    await page.locator('[data-chat-row="m1"]').click();
    await pause(page, 900);
  }),
  // W3-13 phase B live (fake-claude; after live-signin-done, live-project with the scratch
  // folder alpha and live-start): the Read row's file opens as a tab.
  'live-layout-path': async (page) => {
    await openLiveChat(page);
    const link = page.locator('[data-tool-row] [data-path-link="tool"]').first();
    await link.scrollIntoViewIfNeeded();
    await link.click();
    await pause(page, 1500);
  },
  // A second project (UI_SNAPSHOT_PROJECT=beta, live-project again): a chat there gets its
  // own tab set; back in alpha its file tab is still there. Writes live-layout-project-1-beta.png.
  'live-layout-project': async (page) => {
    const beta = process.env.UI_SNAPSHOT_PROJECT_B;
    if (!beta) throw new Error('set UI_SNAPSHOT_PROJECT_B to a second scratch folder');
    const name = beta.split('\\').pop();
    const row = page.getByRole('button', { name, exact: true });
    await row.hover();
    await page.getByRole('button', { name: `New chat in ${name}` }).click();
    await pause(page, 500);
    await page.getByRole('textbox', { name: 'Task description' }).click();
    await page.keyboard.type('Please read the files');
    await page.keyboard.press('Enter');
    await pause(page, 2500);
    const trust = page.getByRole('button', { name: 'Trust this folder' });
    if (await trust.isVisible().catch(() => false)) await trust.click();
    await pause(page, 5000);
    await page.screenshot({ path: join(outDir, 'live-layout-project-1-beta.png') });
    await page.locator('[data-chat-row]').first().click();
    await pause(page, 1500);
  },
  // Ctrl+` opens a shell in the chat's folder (W3-15's panel in its W3-13 place).
  'live-layout-terminal': async (page) => {
    await openLiveChat(page);
    await page.keyboard.press('Control+Backquote');
    await pause(page, 3000);
  },  // The title bar's tabs at 2x (a context of its own with a device scale of 2).
  "layout-tabs-2x": mock("demo,open:m1", async (page) => {
    const context = await page
      .context()
      .browser()
      .newContext({
        viewport: { width: 1280, height: 820 },
        deviceScaleFactor: 2,
      });
    const zoomed = await context.newPage();
    await zoomed.goto(page.url(), { waitUntil: "networkidle" });
    await pause(zoomed, 900);
    await openFiles(zoomed);
    await zoomed
      .locator('[data-file-row="crates/monolith-pty/src/session.rs"]')
      .dblclick();
    await zoomed
      .locator('[data-file-row="crates/monolith-pty/tests/resize.rs"]')
      .click();
    await zoomed
      .locator('[data-file-row="crates/monolith-pty/src/session.rs"]')
      .click();
    await zoomed.getByRole("button", { name: /^Hide side panel/ }).click();
    await pause(zoomed, 600);
    await zoomed.screenshot({
      path: join(outDir, "layout-tabs-2x.png"),
      clip: { x: 264, y: 0, width: 760, height: 44 },
    });
    await context.close();
  }),
  // W3-06b: chat previews on the dev mocks (`previews` adds m1's turn with rich cards, path
  // links, a local image and formulas). Each viewer opens from a code span in the answer.
  'preview-cards': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    const read = await findInChat(page, page.locator('[data-tool-row="read"] > button').filter({ hasText: 'session.rs' }));
    await read.click();
    await pause(page, 400);
    const group = page.locator('[data-tool-group="edit"] > button[aria-expanded="false"]').last();
    if ((await group.count()) > 0) await group.click();
    await pause(page, 300);
    const edit = page.locator('[data-tool-row="edit"] > button').filter({ hasText: 'README.md' }).last();
    await edit.click();
    await pause(page, 600);
    await read.scrollIntoViewIfNeeded();
    await pause(page, 400);
  }),
  'preview-cards-2': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    const group = await findInChat(page, page.locator('[data-tool-group="edit"] > button[aria-expanded="false"]'));
    await group.click();
    await pause(page, 300);
    for (const kind of ['write', 'bash']) {
      const row = page.locator(`[data-tool-row="${kind}"] > button`).last();
      await row.scrollIntoViewIfNeeded();
      await row.click();
      await pause(page, 400);
    }
    await page.locator('[data-tool-row="write"]').last().scrollIntoViewIfNeeded();
    await pause(page, 600);
  }),
  'preview-answer': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-math]').last().scrollIntoViewIfNeeded();
    await pause(page, 1200);
  }),
  'preview-lightbox': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    const thumb = await findInChat(page, page.locator('[data-pdf-card] [data-tool-images] button'));
    await thumb.click();
    await pause(page, 900);
  }),
  'preview-path-menu': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    const span = page.locator('[data-path-link]').filter({ hasText: 'docs/previews/guide.md' }).last();
    await span.scrollIntoViewIfNeeded();
    await span.click({ button: 'right' });
    await pause(page, 600);
  }),
  'preview-at': mock('demo,previews,open:m1', async (page) => {
    await pause(page, 900);
    await page.locator('textarea[aria-label="Message to Claude Code"]').click();
    await page.keyboard.type('Look at @docs/prev');
    await pause(page, 2500);
  }),
  ...Object.fromEntries(
    [
      ['markdown', 'guide.md'],
      ['image', 'chart.png'],
      ['svg', 'logo.svg'],
      ['json', 'package.json'],
      ['csv', 'files.csv'],
      ['log', 'server.log'],
      ['hex', 'tool.bin'],
    ].map(([name, file]) => [
      `preview-${name}`,
      mock('demo,previews,open:m1', async (page) => {
        await pause(page, 900);
        const span = page.locator('[data-path-link]').filter({ hasText: `docs/previews/${file}` }).last();
        await span.scrollIntoViewIfNeeded();
        await span.click();
        // A viewer is a chunk of its own: the first one may still be loading.
        await page.locator('[data-preview-view] [data-image-viewer], [data-preview-view] [data-json-viewer="ok"], [data-preview-view] [data-table-viewer], [data-preview-view] [data-lines-viewer], [data-preview-view] [data-hex-viewer], [data-preview-view] [data-markdown-viewer]').first().waitFor({ timeout: 15000 });
        await pause(page, 1500);
        if (name === 'json') {
          const toggles = page.locator('[data-json-viewer] [role="treeitem"] button');
          if ((await toggles.count()) > 2) await toggles.nth(2).click();
          await pause(page, 400);
        }
        if (name === 'hex') {
          await page.locator('[data-hex-viewer] button').nth(20).click();
          await pause(page, 300);
        }
      }),
    ]),
  ),
  // W5-05 on the dev mocks: one viewer per family, opened from a code span in the answer. The
  // YAML tree opens from the path menu.
  ...Object.fromEntries(
    [
      ['sheet', 'budget.xlsx', '[data-data-viewer="ok"] [role="gridcell"]'],
      ['sqlite', 'people.sqlite', '[data-data-viewer="ok"] [role="gridcell"]'],
      ['parquet', 'events.parquet', '[data-data-viewer="ok"] [role="gridcell"]'],
      ['archive', 'source.zip', '[data-archive-entry]'],
      ['docx', 'plan.docx', '[data-document-viewer="ok"]'],
      ['pptx', 'review.pptx', '[data-slide]'],
      ['old-office', 'old.doc', '[data-office-viewer]'],
      ['locked', 'locked.docx', '[data-preview-problem="encrypted"]'],
      ['epub', 'book.epub', '[data-epub-chapter]'],
      ['notebook', 'weekly.ipynb', '[data-notebook-viewer="ok"]'],
      ['font', 'sans.ttf', '[data-font-viewer]:not([data-font-viewer="loading"])'],
      ['picture', 'scan.tiff', '[data-image-viewer="picture"]'],
      ['tree', 'ci.yaml', '[data-json-viewer="ok"]'],
    ].map(([name, file, wait]) => [
      `preview-${name}`,
      mock('demo,previews,open:m1', async (page) => {
        await pause(page, 900);
        const span = await findInChat(page, page.locator('[data-path-link]').filter({ hasText: `docs/previews/${file}` }));
        if (name === 'tree') {
          await span.click({ button: 'right' });
          await page.getByRole('menuitem', { name: 'Open as tree' }).click();
        } else await span.click();
        await page.locator(wait).first().waitFor({ timeout: 15000 });
        await pause(page, 900);
        if (name === 'archive') {
          await page.locator('[data-archive-entry="src/main.rs"]').click();
          await page.locator('[data-archive-entry-view="text"]').waitFor({ timeout: 5000 });
        }
        if (name === 'parquet') {
          // The middle of two million rows.
          await page.locator('[data-data-viewer] [role="grid"]').evaluate((el) => {
            el.scrollTop = el.scrollHeight / 2;
          });
        }
        await pause(page, 900);
      }),
    ]),
  ),
  // W4-04 live (after live-project with UI_SNAPSHOT_PROJECT a scratch folder holding git
  // repositories): the project's home composer, then the context panel on Git (Ctrl+Shift+G).
  'live-git-panel': async (page) => {
    await openGitPanel(page);
    await page.locator('[data-git-repo] button[aria-expanded="false"]').first().click();
    await pause(page, 800);
    await redactUser(page);
  },
  // The root repository's full view as a tab, with a commit picked: graph, details, diff.
  'live-git-tab': async (page) => {
    await openGitPanel(page);
    await page.locator('[data-git-open-tab]').first().click();
    await page.locator('[data-git-row]').nth(2).waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await page.locator('[data-git-row]').nth(2).click();
    await pause(page, 1200);
    await redactUser(page);
  },
  // The uncommitted changes' row with a change's diff (the panel's click on a file).
  'live-git-change': async (page) => {
    await openGitPanel(page);
    const collapsed = page.locator('[data-git-panel] [data-git-repo] button[aria-expanded="false"]').first();
    if (await collapsed.isVisible().catch(() => false)) await collapsed.click();
    await page.locator('[data-git-panel] [data-git-change] button').first().click();
    await page.locator('[data-git-diff-rows]').first().waitFor({ timeout: 20_000 });
    await pause(page, 800);
    await redactUser(page);
  },
  // The writes on clicks in the repository tab (a change in UI_SNAPSHOT_STAGE, default
  // src/render.rs): stage it, commit it, create a branch and switch to it, then switch back
  // (the confirm while changes remain). Each step writes a picture.
  'live-git-writes': async (page) => {
    const file = process.env.UI_SNAPSHOT_STAGE ?? 'src/render.rs';
    await openGitPanel(page);
    await page.locator('[data-git-panel] [data-git-open-tab]').first().click();
    const tab = page.locator('[data-git-tab]:visible');
    await tab.locator('[data-git-row]').nth(2).waitFor({ timeout: 20_000 });
    const change = tab.locator(`[data-git-side] [data-git-change="${file}"][data-git-group="unstaged"]`);
    await change.hover();
    await change.locator('[data-git-toggle]').click();
    await tab.locator(`[data-git-side] [data-git-change="${file}"][data-git-group="staged"]`).waitFor();
    await tab.locator('[data-git-side] textarea').fill('feat(render): clear the frame');
    await tab.locator('[data-git-side] [data-git-commit]').click();
    // A scratch repository with a hook: its dialog names it; Run is the user's click here.
    const hooks = page.locator('[data-git-hooks]');
    await hooks.waitFor({ timeout: 3000 }).catch(() => {});
    if (await hooks.isVisible().catch(() => false)) {
      await redactUser(page);
      await page.screenshot({ path: join(outDir, 'live-git-writes-0-hooks.png') });
      await page.locator('[data-git-hooks-run]').click();
    }
    await tab.locator('[data-git-row]').filter({ hasText: 'clear the frame' }).waitFor({ timeout: 20_000 });
    await pause(page, 800);
    await redactUser(page);
    await page.screenshot({ path: join(outDir, 'live-git-writes-1-committed.png') });
    await tab.locator('[data-git-branch-menu]').click();
    await page.getByRole('menuitem', { name: 'New branch…' }).click();
    await page.locator('[data-git-new-branch] input[aria-label="Branch name"]').fill('feature/live-check');
    await page.locator('[data-git-branch-create]').click();
    await tab.locator('[data-git-ref="feature/live-check"]').first().waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await redactUser(page);
    await page.screenshot({ path: join(outDir, 'live-git-writes-2-branch.png') });
    const main = tab.locator('[data-git-refs] [data-git-branch="main"]').locator('..');
    await main.hover();
    await main.locator('[data-git-switch="main"]').click();
    await page.locator('[data-git-switch-confirm]').waitFor();
    await redactUser(page);
    await page.screenshot({ path: join(outDir, 'live-git-writes-3-confirm.png') });
    await page.locator('[data-git-switch-confirm]').getByRole('button', { name: 'Switch' }).click();
    await pause(page, 1500);
    await redactUser(page);
  },
  // Frame times while the graph of a big repository scrolls (UI_SNAPSHOT_PROJECT: a folder
  // with a 10k-commit repository). Writes live-git-perf.json next to the screenshot.
  'live-git-perf': async (page) => {
    await openGitPanel(page);
    const opened = Date.now();
    await page.locator('[data-git-open-tab]').first().click();
    await page.locator('[data-git-row]').nth(5).waitFor({ timeout: 60_000 });
    const firstRows = Date.now() - opened;
    await pause(page, 1500);
    const stats = await page.evaluate(async () => {
      const box = document.querySelector('[data-git-graph]');
      const tab = document.querySelector('[data-git-tab]');
      if (!box || !tab) return null;
      const run = (stepPx, frames) =>
        new Promise((resolve) => {
          const times = [];
          let last = performance.now();
          let n = 0;
          const tick = (now) => {
            times.push(now - last);
            last = now;
            box.scrollTop += stepPx;
            if (++n < frames) requestAnimationFrame(tick);
            else resolve(times.slice(2));
          };
          requestAnimationFrame(tick);
        });
      const sum = (t) => {
        const s = [...t].sort((a, b) => a - b);
        const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
        return {
          frames: t.length,
          meanMs: +(t.reduce((a, b) => a + b, 0) / t.length).toFixed(2),
          p50Ms: +q(0.5).toFixed(2),
          p95Ms: +q(0.95).toFixed(2),
          maxMs: +s[s.length - 1].toFixed(2),
          over20Ms: t.filter((x) => x > 20).length,
        };
      };
      box.scrollTop = 0;
      const wheel = await run(72, 300);
      box.scrollTop = 0;
      const fling = await run(2400, 120);
      return {
        rows: Number(box.getAttribute('data-git-graph')),
        rowsInDom: document.querySelectorAll('[data-git-row]').length,
        logMs: Number(tab.getAttribute('data-git-log-ms')),
        layoutMs: Number(tab.getAttribute('data-git-layout-ms')),
        wheel: sum(wheel),
        fling: sum(fling),
      };
    });
    const result = { firstRowsMs: firstRows, ...stats };
    console.log(`live-git-perf: ${JSON.stringify(result)}`);
    await redactUser(page);
    writeFileSync(join(outDir, 'live-git-perf.json'), JSON.stringify(result, null, 2));
  },
  // W3-06b live (fake-claude; after live-signin-done, live-project with a scratch folder that
  // holds the preview files, and live-start): the `previews` and `screenshot` prompt words.
  'live-previews': async (page) => {
    await openLiveChat(page);
    await page.locator('textarea[aria-label="Message to Claude Code"]').click();
    await page.keyboard.type('previews screenshot please');
    await page.keyboard.press('Enter');
    await pause(page, 6000);
  },
  // The `previews` turn's cards: the Read's excerpt and the Edit's patch, then (second
  // screenshot) the Write, the commit chips and the screenshot's image.
  'live-preview-cards': async (page) => {
    await openLiveChat(page);
    const read = await findInChat(page, page.locator('[data-tool-row="read"] > button').filter({ hasText: 'main.rs' }));
    await read.click();
    await pause(page, 500);
    const group = page.locator('[data-tool-group="edit"] > button[aria-expanded="false"]').last();
    if ((await group.count()) > 0) await group.click();
    await pause(page, 300);
    await page.locator('[data-tool-row="edit"] > button').filter({ hasText: 'README.md' }).last().click();
    await pause(page, 600);
    await read.scrollIntoViewIfNeeded();
    await pause(page, 600);
    await page.screenshot({ path: join(outDir, 'live-preview-cards-1-read-edit.png') });
    for (const kind of ['write', 'bash']) {
      await page.locator(`[data-tool-row="${kind}"] > button`).last().click();
      await pause(page, 400);
    }
    await page.locator('[data-tool-row="write"]').last().scrollIntoViewIfNeeded();
    await pause(page, 800);
    await page.screenshot({ path: join(outDir, 'live-preview-cards-2-write-bash.png') });
    const mcp = page.locator('[data-tool-row="mcp"] > button').last();
    await mcp.scrollIntoViewIfNeeded();
    await mcp.click();
    await pause(page, 800);
  },
  // The `@` picker over the chat folder's index (a running chat too, W2-02f), then a PDF and a
  // JSON file attached (their chips), sent: the bubble lists them as documents.
  'live-preview-at': async (page) => {
    await openLiveChat(page);
    await chatBox(page).click();
    await page.keyboard.type('Compare @dat');
    await page.locator('[data-at-picker] [data-mention]').first().waitFor({ timeout: 10000 });
    await pause(page, 600);
    await page.screenshot({ path: join(outDir, 'live-preview-at-1-picker.png') });
    await page.locator('[data-at-picker] [data-mention="data/files.csv"]').click();
    await page.keyboard.type('with the spec');
    const folder = process.env.UI_SNAPSHOT_PROJECT;
    if (!folder) throw new Error('set UI_SNAPSHOT_PROJECT to the scratch folder');
    await page.locator('input[type="file"]').setInputFiles([`${folder}\\docs\\spec.pdf`, `${folder}\\data\\package.json`]);
    await pause(page, 900);
    await page.screenshot({ path: join(outDir, 'live-preview-at-2-chips.png') });
    await page.keyboard.press('Enter');
    await pause(page, 3000);
  },
  // UI_SNAPSHOT_FILE names a file of the reply's list; writes live-preview-open-<name>.png and
  // the window title (an SVG's script must not have changed it).
  'live-preview-open': async (page) => {
    await openLiveChat(page);
    const file = process.env.UI_SNAPSHOT_FILE ?? 'docs/chart.png';
    const span = await findInChat(page, page.locator('[data-path-link]').filter({ hasText: file }));
    await span.click();
    await page.locator('[data-preview-view]:not([data-preview-view="loading"])').first().waitFor({ timeout: 15000 });
    await pause(page, 2500);
    const name = file.split('/').pop();
    await page.screenshot({ path: join(outDir, `live-preview-open-${name}.png`) });
    console.log(`ui-snapshot: title after ${name}: ${await page.title()}`);
  },
  // W5-04 live (after live-previews in a folder that scripts/lib/model-fixtures.mjs filled):
  // one of each 3D format, opened from the reply and drawn; writes live-model-<name>.png.
  // UI_SNAPSHOT_MODELS names other files (comma-separated).
  'live-models': async (page) => {
    const files = (process.env.UI_SNAPSHOT_MODELS ?? LIVE_MODELS.join(',')).split(',');
    for (const file of files) {
      await openLiveChat(page);
      await page.locator('[data-center-tab="chat"]').first().click();
      const span = await findInChat(page, page.locator('[data-path-link]').filter({ hasText: file }));
      await span.click();
      const viewer = page.locator(`[data-tab-view$="|${file}"] [data-model-viewer]`);
      await page.locator(`[data-tab-view$="|${file}"] [data-model-viewer="shown"]`).waitFor({ timeout: 60000 });
      await pause(page, 1500);
      const facts = (await viewer.locator('[data-model-facts]').innerText()).replace(/\s+/g, ' ');
      const noted = viewer.locator('[data-model-notes]');
      if ((await noted.count()) > 0) {
        await noted.click();
        await pause(page, 400);
      }
      const name = file.split('/').pop();
      await page.screenshot({ path: join(outDir, `live-model-${name}.png`) });
      console.log(`ui-snapshot: ${file}: ${facts}`);
    }
  },
};

/** One model of each format the 3D page reads (scripts/lib/model-fixtures.mjs). */
const LIVE_MODELS = [
  'models/ring.glb',
  'models/parts.gltf',
  'models/scene.obj',
  'models/bracket.stl',
  'models/ring.ply',
  'models/crate.fbx',
  'models/plate.3mf',
];

// The primitives of the design system (scripts/ui/design.mjs): function scenarios that open the
// gallery themselves, so they need no dev mocks.
Object.assign(SCENARIOS, designScenes);

// One raw CDP session for viewport emulation, so it can be cleared again (Playwright's
// own setViewportSize cannot be undone on a page it did not create).
let cdp = null;
/** `scale`: the display's scaling, 2 for 200 %; 0 leaves it. */
async function emulateSize(page, width, height, scale = 0) {
  // A browser of our own (--launch) is simply resized.
  if (option('launch') && scale === 0) return page.setViewportSize({ width, height });
  cdp ??= await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: scale,
    mobile: false,
  });
}
/** Drops the emulated viewport so the page follows the real window again. */
async function resetViewport(page) {
  await cdp?.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  if (option('launch')) await page.setViewportSize({ width: 1280, height: 820 });
}

if (args.includes('--list')) {
  console.log(Object.keys(SCENARIOS).join('\n'));
  process.exit(0);
}

const requested = option('scenario');
const names =
  requested === 'all'
    ? Object.keys(SCENARIOS)
    : requested === 'mocks'
      ? Object.keys(SCENARIOS).filter((n) => typeof SCENARIOS[n] === 'object')
      : (requested?.split(',') ?? []).flatMap((n) =>
          n.endsWith('*') ? Object.keys(SCENARIOS).filter((name) => name.startsWith(n.slice(0, -1))) : [n],
        );
const runs = requested
  ? names.map((name) => {
      const scenario = SCENARIOS[name];
      if (!scenario) {
        console.error(`ui-snapshot: unknown scenario ${name}; --list shows them`);
        process.exit(2);
      }
      // A name with a colon is no file name on Windows.
      const prefix = `${name.replaceAll(':', '-')}-`;
      return typeof scenario === 'function'
        ? { prefix, run: scenario, mocks: null }
        : { prefix, run: scenario.run, mocks: scenario.mocks };
    })
  : [
      {
        prefix: option('name') ?? '',
        run: null,
        mocks: option('mocks') ?? null,
      },
    ];

// --launch=<url>: a headless Edge of its own (temporary profile) at the window's size, for
// dev-mock captures without a Tauri build (e.g. a Vite dev server on another port). The
// launched browser is closed at the end; nothing else is touched.
const launchUrl = option('launch');
const browser = launchUrl
  ? await chromium.launch({ channel: 'msedge', headless: true }).catch((e) => {
      console.error('ui-snapshot: cannot launch Edge for --launch.');
      console.error(String(e?.message ?? e));
      process.exit(2);
    })
  : await chromium.connectOverCDP(endpoint).catch((e) => {
      console.error(
        `ui-snapshot: cannot reach ${endpoint}; start a debug build with MONOLITH_DEV_CDP=1` +
          (cdpPort === DEFAULT_CDP_PORT ? '.' : ` and MONOLITH_DEV_CDP_PORT=${cdpPort}.`),
      );
      console.error(String(e?.message ?? e));
      process.exit(2);
    });
if (launchUrl) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    deviceScaleFactor: 1,
  });
  const first = await context.newPage();
  // A dev server may optimize and reload on the first visit: let that settle first.
  await first.goto(launchUrl, { waitUntil: 'networkidle' });
  await first.waitForTimeout(1500);
}

try {
  const pages = browser.contexts().flatMap((c) => c.pages());
  const page =
    pages.find((p) =>
      /^(https?:\/\/tauri\.localhost|tauri:\/\/localhost|http:\/\/localhost:\d+)/.test(p.url()),
    ) ?? pages[0];
  if (!page) throw new Error('no page found over CDP');

  // A missing control fails fast (and the scenario is skipped) instead of after 30 s.
  page.setDefaultTimeout(5000);
  const log = [];
  page.on('console', (m) => log.push(`[console.${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => log.push(`[pageerror] ${e.message}`));
  mkdirSync(outDir, { recursive: true });

  const size = option('size')?.split('x').map(Number);
  // The app's own address, without any dev-mock flags.
  const home = new URL(page.url());
  home.search = '';
  home.hash = '';
  for (const { prefix, run, mocks } of runs) {
    log.length = 0;
    const target = new URL(home);
    if (mocks) target.searchParams.set('devMocks', lookFlags ? `${mocks},${lookFlags}` : mocks);
    if (page.url() !== target.href)
      await page
        .goto(target.href, { waitUntil: 'load' })
        .catch(() => page.goto(target.href, { waitUntil: 'load' }));
    else if (reload || run) await page.reload({ waitUntil: 'load' });
    // CSP violations are also reported as DOM events; collect them in the page.
    await page.evaluate(() => {
      window.__monolithCsp = [];
      document.addEventListener('securitypolicyviolation', (e) =>
        window.__monolithCsp.push(`${e.effectiveDirective} blocked ${e.blockedURI || '(inline)'}`),
      );
    });
    if (size?.length === 2) await emulateSize(page, size[0], size[1]);
    await page.waitForTimeout(waitMs);
    if (run) {
      // A scenario that does not apply to the data shown (e.g. warnings when there are
      // none) is reported and skipped; the others still run.
      const tools = { resize: (width, height, scale) => emulateSize(page, width, height, scale) };
      const failed = await run(page, tools).then(
        () => null,
        (e) => String(e?.message ?? e).split('\n')[0],
      );
      if (failed) {
        console.log(`ui-snapshot: ${prefix.slice(0, -1)} skipped: ${failed}`);
        await page.keyboard.press('Escape').catch(() => {});
        continue;
      }
    }
    for (const action of actions) {
      if (action.kind === 'click') await page.click(action.value, { timeout: 5000 });
      if (action.kind === 'hover') await page.hover(action.value, { timeout: 5000 });
      if (action.kind === 'press') await page.keyboard.press(action.value);
      if (action.kind === 'type') await page.keyboard.type(action.value);
      if (action.kind === 'select') {
        const [selector, value] = action.value.split('::');
        await page.selectOption(selector, value ?? '', { timeout: 5000 });
      }
      await page.waitForTimeout(300);
    }

    await page.screenshot({ path: join(outDir, `${prefix}screenshot.png`) });
    const text = await page.evaluate(() => document.body.innerText);
    writeFileSync(join(outDir, `${prefix}dom.txt`), `${page.url()}\n\n${text}\n`);
    const aria = await page.locator('body').ariaSnapshot();
    writeFileSync(join(outDir, `${prefix}aria.txt`), `${aria}\n`);
    const csp = await page.evaluate(() => window.__monolithCsp ?? []);
    // W3-14 (spike-ide rec 19): CodeMirror's styles must apply under the CSP. When an editor
    // is on screen its scroller computes `overflow-x: auto`; anything else means style-mod's
    // <style> was blocked (Tauri adds a nonce once the page has an inline style).
    const editorStyles = await page.evaluate(() =>
      [...document.querySelectorAll('.cm-scroller')].map((el) => getComputedStyle(el).overflowX),
    );
    const broken = editorStyles.filter((v) => v !== 'auto');
    if (broken.length) {
      csp.push(`editor styles did not apply: .cm-scroller overflow-x is ${broken.join(', ')}`);
      process.exitCode = 1;
      console.log(`ui-snapshot: FAIL ${prefix.slice(0, -1)}: CodeMirror's styles did not apply (CSP)`);
    } else if (editorStyles.length) {
      console.log(`ui-snapshot: ${prefix.slice(0, -1)}: editor styles apply (.cm-scroller overflow-x: auto)`);
    }
    const small = await smallText(page);
    if (small.length) {
      process.exitCode = 1;
      console.log(`ui-snapshot: FAIL ${prefix.slice(0, -1)}: text under 12 px`);
      for (const line of small) console.log(`    ${line}`);
    }
    if (checkContrast)
      for (const line of await lowContrast(page)) console.log(`ui-snapshot: contrast ${prefix.slice(0, -1)}: ${line}`);
    // Last: it moves the focus through the page.
    if (checkFocus)
      for (const line of await hiddenFocus(page)) console.log(`ui-snapshot: focus ${prefix.slice(0, -1)}: ${line}`);
    const lines = [...log, ...csp.map((c) => `[csp] ${c}`)];
    writeFileSync(
      join(outDir, `${prefix}console.txt`),
      lines.length ? `${lines.join('\n')}\n` : '(no messages)\n',
    );
    console.log(`ui-snapshot: ${relative(root, outDir)}/${prefix}screenshot.png (${lines.length} console/CSP message(s))`);

    // Leave the shared state as found: the theme is saved, the viewport is emulated.
    if (run && (prefix.startsWith('light') || prefix.startsWith('chat-light'))) {
      await page.keyboard.press('Escape');
      await setTheme(page, 'black');
    }
    await resetViewport(page);
  }
  // Back to the real app (no dev mocks) when done.
  if (page.url() !== home.href) await page.goto(home.href, { waitUntil: 'load' });
} finally {
  // Disconnects without closing the app's webview.
  await browser.close();
}
