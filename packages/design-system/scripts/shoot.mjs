#!/usr/bin/env node
// Pictures of stories from the static Storybook (storybook-static/), each in Dusk and in Fog, so a
// story can be seen without a window. A headless Edge (Windows) or Chrome or Edge (macOS), as
// scripts/ui-snapshot.mjs uses; the build is served on a port of its own on 127.0.0.1.
//
//   node scripts/shoot.mjs [options] <story id or pattern>...
//     kit-controls-button--sizes          one story
//     kit-controls-button--*              every story of a component
//     kit-controls-*                      a group
//   --build            build Storybook first (otherwise the build there is used; none: it builds)
//   --out=<dir>        where the pictures go (default: <repo>/target/storybook-shots)
//   --themes=dark,light  which themes (default both: <id>-dark.png, <id>-light.png)
//   --os=windows|macos --text=small|normal|large   the toolbar's platform and text size
//   --size=1100x760    the window; the picture is the whole page, however long
//   --list             print the story ids the patterns find, and stop
//
// `pnpm -C packages/design-system shoot -- kit-controls-*` runs it.

import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(here, '..', '..');
const built = join(here, 'storybook-static');
const require = createRequire(join(here, 'package.json'));

const args = process.argv.slice(2).filter((a) => a !== '--');
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const patterns = args.filter((a) => !a.startsWith('--'));
const outDir = resolve(repo, option('out') ?? join('target', 'storybook-shots'));
const themes = (option('themes') ?? 'dark,light').split(',').filter(Boolean);
const os = option('os') ?? 'windows';
const text = option('text') ?? 'normal';
const [width, height] = (option('size') ?? '1100x760').split('x').map(Number);

function fail(message) {
  console.error(`shoot: ${message}`);
  process.exit(2);
}
if (patterns.length === 0 && !args.includes('--list'))
  fail('name one or more story ids or patterns (kit-controls-*)');
if (themes.some((t) => t !== 'dark' && t !== 'light')) fail('--themes takes dark and light');
if (!(width > 0 && height > 0)) fail('--size is <width>x<height>');

if (args.includes('--build') || !existsSync(join(built, 'index.json'))) {
  console.log('shoot: building Storybook');
  const run = spawnSync(process.execPath, [join(here, 'scripts', 'storybook.mjs'), 'build'], {
    cwd: here,
    stdio: 'inherit',
  });
  if (run.status !== 0) fail('the build failed');
}

/** Every story of the build, by id. */
const index = JSON.parse(readFileSync(join(built, 'index.json'), 'utf8'));
const ids = Object.values(index.entries)
  .filter((e) => e.type === 'story')
  .map((e) => e.id);
const matcher = (pattern) =>
  new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
const wanted = patterns.length === 0 ? ids : ids.filter((id) => patterns.some((p) => matcher(p).test(id)));
if (args.includes('--list')) {
  for (const id of wanted) console.log(id);
  process.exit(0);
}
if (wanted.length === 0) fail(`no story matches ${patterns.join(' ')} (--list lists them)`);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

/** Serves the build on 127.0.0.1, a port the system picks. */
function serve(folder) {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname);
    let file = normalize(join(folder, path));
    if (!file.startsWith(folder + sep) && file !== folder) file = join(folder, 'index.html');
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    createReadStream(file).pipe(response);
  });
  return new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () =>
      done({
        url: `http://127.0.0.1:${server.address().port}/`,
        close: () => (server.closeAllConnections(), server.close()),
      }),
    );
  });
}

const { chromium } = require('playwright-core');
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
  fail(`cannot launch ${channels.join(' or ')}:\n${errors.join('\n')}`);
}

const served = await serve(built);
const browser = await launchBrowser();
mkdirSync(outDir, { recursive: true });
let failed = 0;
try {
  for (const theme of themes) {
    // A page per theme: the stores of the app's components stay with the page (see .storybook/mocks.ts).
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    // What a story's `play` threw: Storybook tells its channel, and the play still comes to its end.
    await page.addInitScript(() => {
      const listen = () => {
        const channel = globalThis.__STORYBOOK_ADDONS_CHANNEL__;
        if (!channel) return void setTimeout(listen, 10);
        channel.on('playFunctionThrewException', (e) => {
          globalThis.__shootPlayError = String(e?.message ?? e);
        });
      };
      listen();
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e?.message ?? e)));
    for (const id of wanted) {
      errors.length = 0;
      const globals = `theme:${theme};os:${os};textSize:${text}`;
      await page.goto(
        `${served.url}iframe.html?id=${encodeURIComponent(id)}&viewMode=story&globals=${globals}`,
        { waitUntil: 'load' },
      );
      try {
        await page.waitForFunction(
          () =>
            document.querySelector('#storybook-root [data-story]') !== null ||
            document.querySelector('.sb-show-errordisplay') !== null,
          null,
          { timeout: 20_000 },
        );
      } catch {
        errors.push('the story did not render in 20 s');
      }
      // A story's `play` (the clicks that open a menu or a dialog) has run to its end.
      const phase = await page
        .waitForFunction(
          () => {
            // A story without a render of its own (docs, an error page) has no phase to wait for.
            const now = globalThis.__STORYBOOK_PREVIEW__?.currentRender?.phase;
            if (now === undefined || now === 'completed') return 'finished';
            return ['finished', 'errored', 'aborted'].includes(now) ? now : false;
          },
          null,
          { timeout: 30_000 },
        )
        .then((handle) => handle.jsonValue())
        .catch(() => 'unfinished');
      if (phase !== 'finished')
        errors.push(`the story's play ${phase === 'unfinished' ? 'did not end in 30 s' : phase}`);
      const threw = await page.evaluate(() => globalThis.__shootPlayError ?? null);
      if (threw) errors.push(`its play threw: ${threw}`);
      await page.evaluate(() => document.fonts.ready);
      // The states are put on a frame after the story draws; the mocks' first answers come late.
      await page.waitForTimeout(400);
      const shown = await page.evaluate(() => document.body.classList.contains('sb-show-errordisplay'));
      if (shown) errors.push((await page.textContent('#error-message').catch(() => '')) ?? 'an error');
      const file = join(outDir, `${id}-${theme}.png`);
      await page.screenshot({ path: file, fullPage: true });
      if (errors.length > 0) {
        failed++;
        console.error(`shoot: ${id} (${theme}): ${errors.join('; ')}`);
      } else console.log(`shoot: ${file}`);
    }
    await context.close();
  }
} finally {
  await browser.close();
  served.close();
}
process.exitCode = failed > 0 ? 1 : 0;
