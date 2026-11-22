#!/usr/bin/env node
// Captures what the Dardanus UI shows (brief 12.7). Debug builds only: start the app with
// DARDANUS_DEV_CDP=1 so its main webview listens for CDP on 127.0.0.1:9222, then run
//
//   node scripts/ui-snapshot.mjs [--name=<prefix>] [--wait=<ms>] [--no-reload]
//                                [--click=<css>] [--press=<key, e.g. Control+Comma>]
//                                [--select=<css>::<value>] ...
//
// Writes to target/ui/ (git-ignored):
//   <prefix>screenshot.png  the window content
//   <prefix>dom.txt         the visible text (document.body.innerText)
//   <prefix>aria.txt        the accessibility tree (roles and names)
//   <prefix>console.txt     console messages and CSP violations seen during the run
// By default the page is reloaded first so load-time messages (CSP errors) are captured.
// Actions run in the order given, after the load. Nothing is sent anywhere but 127.0.0.1.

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
const prefix = option('name') ?? '';
const waitMs = Number(option('wait') ?? 800);
// UI actions, run in the order given after the load.
const actions = args.flatMap((a) => {
  const match = /^--(click|press|select)=(.*)$/s.exec(a);
  return match ? [{ kind: match[1], value: match[2] }] : [];
});
const reload = !args.includes('--no-reload');
const endpoint = 'http://127.0.0.1:9222';
const outDir = join(root, 'target', 'ui');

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

  const log = [];
  page.on('console', (m) => log.push(`[console.${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => log.push(`[pageerror] ${e.message}`));

  if (reload) {
    await page.reload({ waitUntil: 'load' });
  }
  // CSP violations are also reported as DOM events; collect them in the page.
  await page.evaluate(() => {
    window.__dardanusCsp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__dardanusCsp.push(`${e.effectiveDirective} blocked ${e.blockedURI || '(inline)'}`),
    );
  });
  await page.waitForTimeout(waitMs);
  for (const action of actions) {
    if (action.kind === 'click') await page.click(action.value, { timeout: 5000 });
    if (action.kind === 'press') await page.keyboard.press(action.value);
    if (action.kind === 'select') {
      const [selector, value] = action.value.split('::');
      await page.selectOption(selector, value ?? '', { timeout: 5000 });
    }
    await page.waitForTimeout(300);
  }

  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: join(outDir, `${prefix}screenshot.png`) });
  const text = await page.evaluate(() => document.body.innerText);
  writeFileSync(join(outDir, `${prefix}dom.txt`), `${page.url()}\n\n${text}\n`);
  const aria = await page.locator('body').ariaSnapshot();
  writeFileSync(join(outDir, `${prefix}aria.txt`), `${aria}\n`);
  const csp = await page.evaluate(() => window.__dardanusCsp ?? []);
  const lines = [...log, ...csp.map((c) => `[csp] ${c}`)];
  writeFileSync(join(outDir, `${prefix}console.txt`), lines.length ? `${lines.join('\n')}\n` : '(no messages)\n');

  console.log(`ui-snapshot: ${page.url()} -> target/ui/${prefix}{screenshot.png,dom.txt,aria.txt,console.txt}`);
  console.log(`ui-snapshot: ${lines.length} console/CSP message(s)`);
} finally {
  // Disconnects without closing the app's webview.
  await browser.close();
}
