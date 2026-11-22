#!/usr/bin/env node
// Captures what the Dardanus UI shows (brief 12.7). Debug builds only: start the app with
// DARDANUS_DEV_CDP=1 so its main webview listens for CDP on 127.0.0.1:9222, then run
//
//   node scripts/ui-snapshot.mjs [--name=<prefix>] [--wait=<ms>] [--no-reload]
//                                [--size=<width>x<height>]
//                                [--click=<css>] [--hover=<css>] [--press=<key, e.g. Control+Comma>]
//                                [--type=<text>] [--select=<css>::<value>] ...
//   node scripts/ui-snapshot.mjs --scenario=<name>[,<name>...] | --scenario=all | --list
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
// Nothing is sent anywhere but 127.0.0.1.

import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// playwright-core is a devDependency of the desktop app (root package.json keeps scripts only).
const require = createRequire(join(root, 'apps', 'desktop', 'package.json'));
const { chromium } = require('playwright-core');

const args = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const waitMs = Number(option('wait') ?? 800);
const reload = !args.includes('--no-reload');
const endpoint = 'http://127.0.0.1:9222';
const outDir = join(root, 'target', 'ui');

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
const setTheme = async (page, name) => {
  await openPalette(page, `theme ${name}`);
  await page.keyboard.press('Enter');
  await pause(page, 400);
};
const firstProject = (page) => page.locator('[aria-labelledby="projects-heading"] li').first();
const openProjectMenu = async (page, index = 0) => {
  const row = page.locator('[aria-labelledby="projects-heading"] ul > li').nth(index);
  await row.hover();
  await row.getByRole('button', { name: /^Actions for / }).click();
  await pause(page);
};
// The seeded demo data (crates/dardanus-store/examples/seed_ui_demo.rs) has a project
// named "dardanus" with seven live chats.
const expandDardanus = async (page) => {
  await page.getByRole('button', { name: 'dardanus', exact: true }).click();
  await pause(page);
};
const openFirstChat = async (page, nth = 0) => {
  await expandDardanus(page);
  await page.locator('[aria-labelledby="projects-heading"] ul ul button').nth(nth).click();
  await pause(page);
};

/** Named sequences: each runs after a reload and writes <name>-*.{png,txt}. */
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
  'project-expanded': async (page) => expandDardanus(page),
  'remove-dialog': async (page) => {
    await openProjectMenu(page, 0);
    await page.getByRole('menuitem', { name: /Remove from Dardanus/ }).click();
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
  'chat-split': async (page) => {
    await openFirstChat(page);
    await page.getByRole('radio', { name: 'Split' }).or(page.getByRole('button', { name: 'Split' })).click();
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
  light: async (page) => setTheme(page, 'light'),
  'light-settings': async (page) => {
    await setTheme(page, 'light');
    await openSettings(page);
  },
  'light-menu': async (page) => {
    await setTheme(page, 'light');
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
};

// One raw CDP session for viewport emulation, so it can be cleared again (Playwright's
// own setViewportSize cannot be undone on a page it did not create).
let cdp = null;
async function emulateSize(page, width, height) {
  cdp ??= await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false });
}
/** Drops the emulated viewport so the page follows the real window again. */
async function resetViewport() {
  await cdp?.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
}

if (args.includes('--list')) {
  console.log(Object.keys(SCENARIOS).join('\n'));
  process.exit(0);
}

const requested = option('scenario');
const runs = requested
  ? (requested === 'all' ? Object.keys(SCENARIOS) : requested.split(',')).map((name) => {
      if (!SCENARIOS[name]) {
        console.error(`ui-snapshot: unknown scenario ${name}; --list shows them`);
        process.exit(2);
      }
      return { prefix: `${name}-`, run: SCENARIOS[name] };
    })
  : [{ prefix: option('name') ?? '', run: null }];

const browser = await chromium.connectOverCDP(endpoint).catch((e) => {
  console.error(`ui-snapshot: cannot reach ${endpoint}; start a debug build with DARDANUS_DEV_CDP=1.`);
  console.error(String(e?.message ?? e));
  process.exit(2);
});

try {
  const pages = browser.contexts().flatMap((c) => c.pages());
  const page =
    pages.find((p) => /^(https?:\/\/tauri\.localhost|tauri:\/\/localhost|http:\/\/localhost:1420)/.test(p.url())) ??
    pages[0];
  if (!page) throw new Error('no page found over CDP');

  // A missing control fails fast (and the scenario is skipped) instead of after 30 s.
  page.setDefaultTimeout(5000);
  const log = [];
  page.on('console', (m) => log.push(`[console.${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => log.push(`[pageerror] ${e.message}`));
  mkdirSync(outDir, { recursive: true });

  const size = option('size')?.split('x').map(Number);
  for (const { prefix, run } of runs) {
    log.length = 0;
    if (reload || run) await page.reload({ waitUntil: 'load' });
    // CSP violations are also reported as DOM events; collect them in the page.
    await page.evaluate(() => {
      window.__dardanusCsp = [];
      document.addEventListener('securitypolicyviolation', (e) =>
        window.__dardanusCsp.push(`${e.effectiveDirective} blocked ${e.blockedURI || '(inline)'}`),
      );
    });
    if (size?.length === 2) await emulateSize(page, size[0], size[1]);
    await page.waitForTimeout(waitMs);
    if (run) {
      // A scenario that does not apply to the data shown (e.g. warnings when there are
      // none) is reported and skipped; the others still run.
      const failed = await run(page).then(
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
    const csp = await page.evaluate(() => window.__dardanusCsp ?? []);
    const lines = [...log, ...csp.map((c) => `[csp] ${c}`)];
    writeFileSync(join(outDir, `${prefix}console.txt`), lines.length ? `${lines.join('\n')}\n` : '(no messages)\n');
    console.log(`ui-snapshot: target/ui/${prefix}screenshot.png (${lines.length} console/CSP message(s))`);

    // Leave the shared state as found: the theme is saved, the viewport is emulated.
    if (run && prefix.startsWith('light')) {
      await page.keyboard.press('Escape');
      await setTheme(page, 'black');
    }
    await resetViewport();
  }
} finally {
  // Disconnects without closing the app's webview.
  await browser.close();
}
