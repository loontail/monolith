#!/usr/bin/env node
// Captures what the Monolith UI shows. Debug builds only: start the app with
// MONOLITH_DEV_CDP=1 so its main webview listens for CDP on 127.0.0.1:9222, then run
//
//   node scripts/ui-snapshot.mjs [--port=<cdp port>] [--name=<prefix>] [--wait=<ms>] [--no-reload]
//                                [--size=<width>x<height>]
//                                [--click=<css>] [--hover=<css>] [--press=<key, e.g. Control+Comma>]
//                                [--type=<text>] [--select=<css>::<value>] ...
//   node scripts/ui-snapshot.mjs --scenario=<name>[,<name>...] | --scenario=all | --list
//   node scripts/ui-snapshot.mjs --scenario=mocks   (every scenario that uses the dev mocks)
//   node scripts/ui-snapshot.mjs --scenario=ref:*   (every scenario whose name starts so)
//   node scripts/ui-snapshot.mjs --mocks=<flags> [actions]   (one capture with the dev mocks)
//   node scripts/ui-snapshot.mjs --launch=build --scenario=...   (a headless browser of its own over
//       a development build of the UI: dev-mock captures without a Tauri build or a dev server;
//       Edge on Windows, Chrome or Edge elsewhere)
//   node scripts/ui-snapshot.mjs --launch=<url> --scenario=...   (the same over a Vite dev server)
//   Capturing the running app (no --launch) needs WebView2's CDP port: Windows only.
//   ... --look=theme:light,text:large,font:consolas   (dev mocks: the look to capture in)
//   ... --against=<reference folder>   (writes compare.html: the reference beside the captures of
//       the ref: scenes; with --launch also one picture per screen in compare/)
//   ... --out=<folder>   (instead of target/ui)   ... --contrast   (lists text under 4.5:1)
//   ... --focus   (lists controls whose keyboard focus cannot be seen)
//   ... --corners   (fails on corners that are not concentric with their box's, scripts/lib/corners.mjs;
//       always on a screen of the reference)
//   ... --a11y   (fails on what axe-core finds of serious or critical impact)
//   ... --media=forced-colors[-light|-dark],reduced-motion,contrast-more   (every capture under
//       these media features: Windows high contrast, with Windows light or dark; less motion;
//       more contrast)
//   ... --scale=<n>   (every capture on a display scaled by n, 2 for 200 %)
//
// Every capture also counts the text under 12 px: there must be none (scripts/lib/ui-checks.mjs).
//
// --port picks the CDP port of an app started with MONOLITH_DEV_CDP_PORT (a second app beside
// the user's); the default is 9222, the user app's.
//
// Writes to target/ui/ (git-ignored):
//   <prefix>screenshot.png  the window content
//   <prefix>dom.txt         the visible text (document.body.innerText)
//   <prefix>aria.txt        the accessibility tree (roles and names)
//   <prefix>console.txt     console messages and CSP violations seen during the run
// By default the page is reloaded first so load-time messages (CSP errors) are captured.
// Actions run in the order given, after the load. A scenario is a named sequence of actions
// (scripts/ui/<area>.mjs, see lib.mjs there) and uses its name as the prefix, a colon as a dash;
// each starts from a reload.
// --size emulates a viewport (e.g. 900x560, the window's minimum) for the capture only.
// Scenarios over the dev mocks load the page with `?devMocks=<flags>`: the debug build's dev
// mocks (apps/desktop/src/lib/dev) stand in for the core and the session runtime, so every
// state can be captured without a CLI. Nothing is sent anywhere but 127.0.0.1. With `narrow`
// among the flags the window is 900 x 560. Such a scenario fails when it does not get there.
// A `ref:` scenario is a screen of the approved reference: 1440 x 900, at half past seven in the
// evening. It also fails when it measures something else.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CDP_PORT, portFrom } from './lib/dev-ports.mjs';
import { offCorners } from './lib/corners.mjs';
import { buildUi, serve } from './lib/ui-build.mjs';
import { axeFindings, hiddenFocus, lowContrast, moving, smallText } from './lib/ui-checks.mjs';
import { fileName, shootCompare, writeCompare } from './ui/compare.mjs';
import { CLOCK, WINDOW } from './ui/reference.mjs';
import { loadScenes } from './ui/scenes.mjs';
import { checkSizes } from './ui/sizes.mjs';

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
const outDir = resolve(root, option('out') ?? join('target', 'ui'));
const launch = option('launch');
const against = option('against');
/** Dev-mock flags of the look (theme, text size, code font) added to every mock scenario. */
const lookFlags = option('look');
const checkContrast = args.includes('--contrast');
const checkFocus = args.includes('--focus');
const checkCorners = args.includes('--corners');
/** axe-core's engine, read once (a devDependency of the desktop app). */
const axeSource = args.includes('--a11y') ? readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') : null;

/** The media features of --media, as Playwright emulates them. */
const MEDIA = {
  'forced-colors': { forcedColors: 'active' },
  'forced-colors-light': { forcedColors: 'active', colorScheme: 'light' },
  'forced-colors-dark': { forcedColors: 'active', colorScheme: 'dark' },
  'reduced-motion': { reducedMotion: 'reduce' },
  'contrast-more': { contrast: 'more' },
};
const media = {};
for (const name of option('media')?.split(',') ?? []) {
  if (!MEDIA[name]) {
    console.error(`ui-snapshot: --media knows ${Object.keys(MEDIA).join(', ')}, not ${name}`);
    process.exit(2);
  }
  Object.assign(media, MEDIA[name]);
}
/** The display's scaling of every capture (--scale=2 for 200 %); 0 leaves it as it is. */
const displayScale = Number(option('scale') ?? 0);
if (!(displayScale >= 0 && displayScale <= 4)) {
  console.error('ui-snapshot: --scale is a number from 0 to 4');
  process.exit(2);
}

// UI actions, run in the order given after the load.
const actions = args.flatMap((a) => {
  const match = /^--(click|hover|press|type|select)=(.*)$/s.exec(a);
  return match ? [{ kind: match[1], value: match[2] }] : [];
});

// One raw CDP session for viewport emulation, so it can be cleared again (Playwright's
// own setViewportSize cannot be undone on a page it did not create).
let cdp = null;
/** The display's scaling the scene asked for last: that of --scale unless it asked for its own. */
let askedScale = displayScale;
/** `scale`: the display's scaling, 2 for 200 %; 0 leaves it (that of --scale, or none). */
async function emulateSize(page, width, height, scale = 0) {
  askedScale = scale || displayScale;
  // A browser of our own (--launch) is simply resized: its page has the scaling of --scale.
  if (launch && (scale === 0 || scale === displayScale)) return page.setViewportSize({ width, height });
  cdp ??= await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: scale || displayScale,
    mobile: false,
  });
}
/**
 * Captures what is on screen. `still`: a spinner stands still, for a picture that is compared.
 * Playwright captures a page of a browser it did not start at its CSS size, whatever its scaling:
 * one with an emulated scaling is captured over CDP, in its device pixels.
 */
async function capture(page, path, still) {
  if (launch || askedScale === 0) return page.screenshot({ path, ...(still ? { animations: 'disabled' } : {}) });
  cdp ??= await page.context().newCDPSession(page);
  if (still) await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 });
  try {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path, Buffer.from(data, 'base64'));
  } finally {
    if (still) await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
  }
}
/** Drops the emulated viewport so the page follows the real window again. */
async function resetViewport(page) {
  await cdp?.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  if (launch) await page.setViewportSize({ width: 1280, height: 820 });
}

const { scenes, open } = await loadScenes().catch((e) => {
  console.error(`ui-snapshot: ${e.message}`);
  process.exit(2);
});
if (args.includes('--list')) {
  console.log([...scenes.keys()].join('\n'));
  process.exit(0);
}

/** The scenes a name of --scenario means: all of them, the mocks', those it begins, or one. */
function matching(name) {
  if (name === 'all') return [...scenes.keys()];
  if (name === 'mocks') return [...scenes].filter(([, s]) => typeof s === 'object').map(([n]) => n);
  if (name.endsWith('*')) return [...scenes.keys()].filter((n) => n.startsWith(name.slice(0, -1)));
  if (scenes.has(name)) return [name];
  console.error(`ui-snapshot: unknown scenario ${name}; --list shows them`);
  process.exit(2);
}

const requested = option('scenario');
const runs = requested
  ? [...new Set(requested.split(',').flatMap(matching))].map((name) => {
      const scene = scenes.get(name);
      const parts = typeof scene === 'function' ? { run: scene, mocks: null } : scene;
      return { name, prefix: `${fileName(name)}-`, ...parts };
    })
  : [
      {
        name: option('name') ?? 'page',
        prefix: option('name') ?? '',
        run: null,
        mocks: option('mocks') ?? null,
      },
    ];

// Without --launch the app's own webview is driven over CDP, which only WebView2 offers: the
// macOS (WKWebView) and Linux (WebKitGTK) webviews have no such port.
if (!launch && process.platform !== 'win32') {
  console.error(
    'ui-snapshot: capturing the running app needs the debugging port of WebView2, the Windows webview; ' +
      `the ${process.platform === 'darwin' ? 'macOS webview (WKWebView)' : 'webview of this OS'} has none. ` +
      'Here, capture the dev-mock scenes in a browser of their own: --launch=build or --launch=<Vite dev server URL>.',
  );
  process.exit(2);
}

// --launch: a headless browser of its own (temporary profile) at the window's size, over a build
// of the UI or a server that runs already. The launched browser is closed at the end; nothing
// else is touched.
let served = null;
if (launch === 'build') {
  const folder = join(root, 'target', 'ui-app');
  console.log('ui-snapshot: building the UI');
  try {
    buildUi(root, folder);
    served = await serve(folder);
  } catch (e) {
    console.error(`ui-snapshot: ${e.message}`);
    process.exit(2);
  }
}
/** A headless browser of our own: Edge on Windows, else the first of Chrome and Edge installed. */
async function launchBrowser() {
  const channels = process.platform === 'win32' ? ['msedge'] : ['chrome', 'msedge'];
  const errors = [];
  for (const channel of channels) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (e) {
      errors.push(`${channel}: ${String(e?.message ?? e).split('\n')[0]}`);
    }
  }
  console.error(`ui-snapshot: cannot launch ${channels.join(' or ')} for --launch.`);
  for (const error of errors) console.error(error);
  process.exit(2);
}
const browser = launch
  ? await launchBrowser()
  : await chromium.connectOverCDP(endpoint).catch((e) => {
      console.error(
        `ui-snapshot: cannot reach ${endpoint}; start a debug build with MONOLITH_DEV_CDP=1` +
          (cdpPort === DEFAULT_CDP_PORT ? '.' : ` and MONOLITH_DEV_CDP_PORT=${cdpPort}.`),
      );
      console.error(String(e?.message ?? e));
      process.exit(2);
    });
if (launch) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    deviceScaleFactor: displayScale || 1,
  });
  const first = await context.newPage();
  // A dev server may optimize and reload on the first visit: let that settle first.
  await first.goto(served?.url ?? launch, { waitUntil: 'networkidle' });
  if (!served) await first.waitForTimeout(1500);
}

/** Lists what is wrong with a scene; it fails. */
function fail(name, what, problems) {
  if (problems.length === 0) return;
  process.exitCode = 1;
  console.log(`ui-snapshot: FAIL ${name}: ${what}`);
  for (const problem of problems) console.log(`    ${problem}`);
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

  // In the page before its own scripts. The world of the reference is at its day and time; in a
  // browser of our own every scene over the mocks starts without what the last one left.
  await page.addInitScript(
    ([clock, own]) => {
      const flags = (new URLSearchParams(location.search).get('devMocks') ?? '').split(',');
      if (flags.includes('ref')) {
        const Real = Date;
        const at = new Real(clock.year, clock.month - 1, clock.day, clock.hours, clock.minutes);
        const ahead = at.getTime() - Real.now();
        // Once per document, so its time goes on from there.
        const now = () => Real.now() + ahead;
        globalThis.Date = new Proxy(Real, {
          apply: () => new Real(now()).toString(),
          construct: (target, given, as) => Reflect.construct(target, given.length > 0 ? given : [now()], as),
          get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
        });
      }
      if (own && flags[0] !== '' && !flags.includes('keep-layout')) {
        try {
          localStorage.clear();
        } catch {
          // No storage: nothing was left.
        }
      }
    },
    [CLOCK, Boolean(launch)],
  );

  const size = option('size')?.split('x').map(Number);
  // The app's own address, without any dev-mock flags.
  const home = new URL(page.url());
  home.search = '';
  home.hash = '';
  for (const { name, prefix, run, mocks, ref, sizes } of runs) {
    log.length = 0;
    askedScale = displayScale;
    const flags = mocks && lookFlags ? `${mocks},${lookFlags}` : mocks;
    if (flags?.split(',').includes('narrow')) await emulateSize(page, 900, 560);
    else if (ref) await emulateSize(page, WINDOW.width, WINDOW.height);
    // The app's own window keeps its size, on a display scaled by --scale.
    else if (displayScale > 0 && !launch)
      await emulateSize(page, ...(await page.evaluate(() => [window.innerWidth, window.innerHeight])));
    // Every scene starts under the media of --media alone: what a scene emulated of its own (forced
    // colours, more contrast in design:*) ends with it. One that wants them sets them again.
    await page.emulateMedia({ reducedMotion: null, forcedColors: null, contrast: null, colorScheme: null, ...media });
    const target = new URL(home);
    if (flags) target.searchParams.set('devMocks', flags);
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
    // A screen of the reference always has its tabs: a cold dev server may still be compiling the
    // first page after the load, and what it measures before that is not the window.
    if (ref)
      await page
        .locator('[data-tab-strip] [role="tab"]')
        .first()
        .waitFor({ timeout: 20_000 })
        .catch(() => {});
    await page.waitForTimeout(waitMs);
    if (run) {
      const tools = {
        resize: (width, height, scale) => emulateSize(page, width, height, scale),
        shot: (other) => capture(page, join(outDir, `${other}.png`), false),
        out: (file) => join(outDir, file),
      };
      const failed = await run(page, tools).then(
        () => null,
        (e) => String(e?.message ?? e).split('\n')[0],
      );
      // Over the mocks the data is the scene's own: it gets there, or something is broken.
      if (failed && mocks) fail(name, 'the scene did not get there', [failed]);
      else if (failed) {
        // A scenario that does not apply to the data of the running app is reported and skipped;
        // the others still run.
        console.log(`ui-snapshot: ${name} skipped: ${failed}`);
        await page.keyboard.press('Escape').catch(() => {});
        await resetViewport(page);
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

    if (ref) await page.evaluate(() => document.fonts.ready.then(() => undefined));
    // Before the capture, which ends what still moves (a `ref:` scene's, finite animations too).
    const moved = media.reducedMotion ? await moving(page) : [];
    // A browser that does not take the scaling says so, rather than a capture at another one.
    const scaled = await page.evaluate(() => window.devicePixelRatio);
    if (askedScale > 0 && Math.abs(scaled - askedScale) > 0.001)
      fail(name, 'scale', [`the display is scaled by ${scaled}, not by ${askedScale}`]);
    await capture(page, join(outDir, `${prefix}screenshot.png`), Boolean(ref));
    const text = await page.evaluate(() => document.body.innerText);
    writeFileSync(join(outDir, `${prefix}dom.txt`), `${page.url()}\n\n${text}\n`);
    const aria = await page.locator('body').ariaSnapshot();
    writeFileSync(join(outDir, `${prefix}aria.txt`), `${aria}\n`);
    const csp = await page.evaluate(() => window.__monolithCsp ?? []);
    // CodeMirror's styles must apply under the CSP. When an editor
    // is on screen its scroller computes `overflow-x: auto`; anything else means style-mod's
    // <style> was blocked (Tauri adds a nonce once the page has an inline style).
    const editorStyles = await page.evaluate(() =>
      [...document.querySelectorAll('.cm-scroller')].map((el) => getComputedStyle(el).overflowX),
    );
    const broken = editorStyles.filter((v) => v !== 'auto');
    if (broken.length) {
      csp.push(`editor styles did not apply: .cm-scroller overflow-x is ${broken.join(', ')}`);
      fail(name, "CodeMirror's styles did not apply (CSP)", [broken.join(', ')]);
    } else if (editorStyles.length) {
      console.log(`ui-snapshot: ${name}: editor styles apply (.cm-scroller overflow-x: auto)`);
    }
    if (sizes) fail(name, 'sizes', await checkSizes(page, sizes));
    fail(name, 'text under 12 px', await smallText(page));
    if (ref || checkCorners) fail(name, 'corners not concentric with their box', await offCorners(page));
    fail(name, 'reduced motion', moved);
    if (checkContrast)
      for (const line of await lowContrast(page)) console.log(`ui-snapshot: contrast ${name}: ${line}`);
    if (axeSource) fail(name, 'accessibility (axe, serious and critical)', await axeFindings(page, axeSource));
    // Last: it moves the focus through the page.
    if (checkFocus)
      for (const line of await hiddenFocus(page)) console.log(`ui-snapshot: focus ${name}: ${line}`);
    const lines = [...log, ...csp.map((c) => `[csp] ${c}`)];
    writeFileSync(
      join(outDir, `${prefix}console.txt`),
      lines.length ? `${lines.join('\n')}\n` : '(no messages)\n',
    );
    console.log(
      `ui-snapshot: ${relative(root, outDir)}/${prefix}screenshot.png (${lines.length} console/CSP message(s))`,
    );

    // Leave the shared state as found: the viewport is emulated.
    await resetViewport(page);
  }
  // Back to the real app (no dev mocks) when done.
  if (page.url() !== home.href) await page.goto(home.href, { waitUntil: 'load' });

  if (against) {
    const { path, missing } = writeCompare(outDir, resolve(against), open);
    console.log(`ui-snapshot: ${relative(root, path)}`);
    if (launch) for (const file of await shootCompare(browser, outDir, path)) console.log(`    ${file}`);
    if (missing.length) console.log(`ui-snapshot: ${missing.length} of its scenes have no capture yet`);
  }
} finally {
  // Disconnects without closing the app's webview.
  await browser.close();
  served?.close();
}
