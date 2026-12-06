#!/usr/bin/env node
// How smoothly the long views scroll, measured rather than guessed. A headless Edge (Chromium, the
// engine of WebView2, on the machine's graphics card) loads the UI from a Vite dev server with the
// dev mocks, scrolls each view by a fixed distance with a synthetic wheel gesture (CDP
// Input.synthesizeScrollGesture) and reads Chromium's own trace of it: the frames presented and
// dropped, Chromium's scroll jank, whether the scroller is repainted to scroll, and what the main
// thread, the rasterizer and the GPU did meanwhile.
//
//   node scripts/scroll-bench.mjs --url=<label>=http://127.0.0.1:<port>/ [--url=<label>=<url> ...]
//        [--runs=3] [--cases=chat,graph,files,file,changes,diff] [--scale=1] [--theme=dark|light]
//        [--distance=3000] [--speed=1500] [--css=<label>=<file>] [--arg=<Chromium switch> ...]
//        [--category=<trace category> ...] [--out=<folder>] [--traces]
//   node scripts/scroll-bench.mjs --table=<result.json>   (the table of a result written before)
//
// Several --url are measured in turn, run by run, so that what else the machine does falls on all
// of them alike; each run is a fresh page. --scale is the display's (1.5 for 150 %): under 1.5
// Chromium keeps the text of a scroller that is not opaque sharp (LCD) by painting it into the layer
// under it, for every frame of a scroll; at 1.5 and up it composites every scroller; both are worth
// a run. --css lays a stylesheet over one target's pages, to try a change without a build; --arg
// passes a switch to Edge (`--disable-gpu-rasterization`: a machine that rasters on its processor).
// --category records one more trace category (`disabled-by-default-cc.debug.scheduler`: the
// compositor's scheduler, frame by frame). --traces keeps each run's trace beside the result
// (target/scroll-bench). Nothing is sent anywhere but the dev server.
//
// The views: the chat's transcript with a turn of 2,000 steps opened and its commands' outputs (wells)
// shown, the Git graph of 20,000 commits, the Files tree with a folder of 1,500 files opened, a file
// of 25,000 lines in the editor, Git's list of 3,000 changed files, a diff of 20,000 lines. Each
// needs its dev-mock flags (below).
//
// Per run (from the gesture's first scroll to its end): whether the scroller is repainted on scroll
// (Chromium's "Repaints on scroll"), presented frames and those drawn without the main thread's
// update for them, dropped frames, Chromium's janky frames (ScrollJankV4) and the vsyncs they
// missed, intervals between frames drawn (p50, p95, longest), the frames the main thread ran and
// the scroll events it dispatched, the frames the compositor drew waiting for new content, the main
// thread's busy time and its paint, the images painted (each layer of a ground's picture too), the
// tiles rastered and their time, the GPU's raster and main thread time, and how many elements of the
// window paint a picture fixed to it.
//
// A frame drawn waiting for new content is the sign of a scroll Chromium takes for one the main
// thread must repaint: one picture fixed to the window that Chromium cannot composite (more than one
// layer, round corners, a shadow, or any at all under 150 %, where text keeps its colour fringes)
// marks every scroller of the window so (Blink's UpdateGlobalMainThreadRepaintReasonsForScroll).
// Then the compositor prefers the main thread's new content to smoothness (cc's RenewTreePriority:
// NEW_CONTENT_TAKES_PRIORITY, high resolution required to draw): it asks the main thread for a frame
// at every vsync and waits for it, so the main thread runs about twice the frames and scroll events
// of a scroll the compositor leads, and each of its frames that overruns the vsync makes one late.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from './lib/main-module.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// playwright-core is a devDependency of the desktop app (root package.json keeps scripts only).
const require = createRequire(join(root, 'apps', 'desktop', 'package.json'));

const args = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const options = (name) => args.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3));

/** The window: the reference's, 1440 x 900. */
const WIDTH = 1440;
const HEIGHT = 900;
const LOG = '[role="log"][aria-label="Conversation"]';

/** A view to scroll: its dev-mock flags, its scroller, and what brings it where it is measured. */
const CASES = {
  chat: {
    what: 'transcript, 2,000 steps opened, commands’ outputs shown',
    flags: 'ref,chat-long,open:done',
    scroller: LOG,
    async prepare(page) {
      const log = page.locator(LOG);
      await log.locator('[data-key]').first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(600);
      await log.evaluate((el) => (el.scrollTop = el.scrollHeight));
      await page.waitForTimeout(300);
      await log.locator('[data-work-line][aria-expanded="false"]').last().click();
      await page.waitForTimeout(600);
      // The line of 2,000 steps at the top, then every command's output open over the next screens.
      await log.locator('[data-work-line]').last().evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(300);
      const start = await log.evaluate((el) => el.scrollTop);
      for (let screen = 0; screen < 7; screen++) {
        await log.evaluate((box) => {
          const view = box.getBoundingClientRect();
          for (const toggle of box.querySelectorAll('[data-step="bash"] [data-step-toggle][aria-expanded="false"]')) {
            const at = toggle.getBoundingClientRect();
            if (at.top >= view.top && at.bottom <= view.bottom) toggle.click();
          }
        });
        await page.waitForTimeout(250);
        await log.evaluate((el) => (el.scrollTop += el.clientHeight * 0.75));
        await page.waitForTimeout(250);
      }
      const opened = await log.locator('[data-step="bash"] [data-step-toggle][aria-expanded="true"]').count();
      if (opened < 10) throw new Error(`only ${opened} commands' outputs opened`);
      return start;
    },
  },
  graph: {
    what: 'Git graph, 20,000 commits',
    flags: 'ref,open:working,tabs:git=atlas,column:changes,git-big',
    scroller: '[data-git-rows]',
    async prepare(page) {
      await page.waitForFunction(
        () => Number(document.querySelector('[data-git-graph]')?.dataset.gitCommits) >= 20_000,
        undefined,
        { timeout: 20_000 },
      );
      return 0;
    },
  },
  files: {
    what: 'Files tree, a folder of 1,500 files opened',
    flags: 'ref,open:done,tabs:git=atlas+chat,panel:files,files-many',
    scroller: '[data-file-tree] [role="tree"]',
    async prepare(page) {
      const tree = page.locator('[data-file-tree] [role="tree"][data-tree-settled]');
      await tree.waitFor({ timeout: 20_000 });
      await tree.locator('[data-file-row]', { hasText: 'fixtures' }).first().click();
      await page.waitForFunction(
        (selector) => {
          const box = document.querySelector(selector);
          return box !== null && box.scrollHeight > box.clientHeight + 20_000;
        },
        '[data-file-tree] [role="tree"]',
        { timeout: 20_000 },
      );
      return 0;
    },
  },
  file: {
    what: 'editor, a file of 25,000 lines',
    flags: 'ref,open:working,find-many,tabs:git=atlas+file=atlas/docs/trace.txt',
    scroller: '[data-tab-view]:not([inert]) .cm-scroller',
    async prepare(page) {
      await page.waitForFunction(
        () => {
          const box = document.querySelector('[data-tab-view]:not([inert]) .cm-scroller');
          return box !== null && box.scrollHeight > 100_000;
        },
        undefined,
        { timeout: 20_000 },
      );
      return 0;
    },
  },
  changes: {
    what: 'Git’s changes, 3,000 files in their capped list',
    flags: 'ref,open:working,tabs:git=atlas,column:changes,git-many',
    scroller: '[data-git-pane="tab"] [data-git-scroll][data-git-capped]',
    async prepare(page) {
      await page.locator('[data-git-pane="tab"] [data-file-row]').first().waitFor({ timeout: 20_000 });
      return 0;
    },
  },
  diff: {
    what: 'Git diff, 20,000 lines',
    flags: 'ref,open:working,tabs:git=atlas,column:changes,git-diff-big',
    scroller: '[data-git-diff] [role="listbox"]',
    async prepare(page) {
      await page
        .locator('[data-git-pane="tab"] [data-file-row]', { hasText: 'session.rs' })
        .first()
        .locator('button')
        .first()
        .click({ timeout: 20_000 });
      // Its rows, then their colours.
      await page.waitForFunction(
        () => {
          const box = document.querySelector('[data-git-diff] [role="listbox"]');
          return Number(box?.dataset.gitDiffRows) >= 20_000 && box?.querySelector('.syn-keyword') !== null;
        },
        undefined,
        { timeout: 20_000 },
      );
      return 0;
    },
  },
};

/** What the trace records: the timeline, frames, input and scrolling, the compositor, the GPU. */
const CATEGORIES = [
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.frame',
  'input',
  'cc',
  'benchmark',
  'toplevel',
  'blink',
  'gpu',
];

// ---- What a trace says ----

const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : 0);
const median = (values) => quantile([...values].sort((a, b) => a - b), 0.5);

/**
 * The measures of one run from its trace events, between the page's marks `scroll-bench:start` and
 * `scroll-bench:end`.
 */
export function measure(events) {
  const started = events.find((e) => e.name === 'TracingStartedInBrowser');
  const pid = started?.args?.data?.frames?.[0]?.processId;
  if (pid === undefined) throw new Error('the trace names no renderer');
  const gpu = events.find((e) => e.ph === 'M' && e.name === 'process_name' && e.args?.name === 'GPU Process')?.pid;
  const threads = new Map();
  for (const e of events)
    if (e.ph === 'M' && e.name === 'thread_name') threads.set(`${e.pid}:${e.tid}`, e.args.name);
  const thread = (e) => threads.get(`${e.pid}:${e.tid}`) ?? '';
  const mark = (message) =>
    events.find((e) => e.name === 'TimeStamp' && e.pid === pid && e.args?.data?.message === message)?.ts;
  const marked = [mark('scroll-bench:start'), mark('scroll-bench:end')];
  if (marked.some((t) => t === undefined)) throw new Error('the trace lost the marks of the gesture');
  // From the first scroll the compositor applied, to the end of the gesture.
  const firstScroll = events
    .filter((e) => e.pid === pid && e.name === 'ScrollTree::ScrollBy' && e.ts >= marked[0])
    .reduce((t, e) => Math.min(t, e.ts), Infinity);
  const from = Number.isFinite(firstScroll) ? firstScroll : marked[0];
  const to = marked[1];
  const inside = (e) => e.ts >= from && e.ts <= to;
  const own = events.filter((e) => e.pid === pid && inside(e));
  const ofGpu = events.filter((e) => e.pid === gpu && inside(e));
  /** The time of complete events, clipped to the window, ms. */
  const time = (list) =>
    list.reduce((sum, e) => sum + Math.max(0, Math.min(e.ts + (e.dur ?? 0), to) - Math.max(e.ts, from)), 0) / 1000;

  const vsync = median(
    events
      .filter((e) => e.pid === pid && e.name === 'BeginFrame')
      .map((e) => e.ts)
      .sort((a, b) => a - b)
      .flatMap((t, i, all) => (i ? [(t - all[i - 1]) / 1000] : [])),
  );
  const draws = own
    .filter((e) => e.name === 'DrawFrame')
    .map((e) => e.ts)
    .sort((a, b) => a - b);
  const intervals = draws.slice(1).map((t, i) => (t - draws[i]) / 1000);
  const sorted = [...intervals].sort((a, b) => a - b);
  // A frame's reports: a frame waits for the main thread's update or, when that is late, is drawn
  // without it (presented partially, its report forked for the update that follows); one the
  // compositor did not draw in time is dropped.
  const reports = own.filter((e) => e.name === 'PipelineReporter' && e.ph === 'b').map((e) => e.args?.frame_reporter ?? {});
  const frames = new Map();
  for (const r of reports) frames.set(r.frame_sequence, [...(frames.get(r.frame_sequence) ?? []), r.state]);
  const presented = [...frames.values()].filter((s) => s.some((state) => state.startsWith('STATE_PRESENTED')));
  const dropped = reports.filter((r) => r.state === 'STATE_DROPPED' && r.frame_type !== 'FORKED');
  const jank = own.filter((e) => e.name === 'ScrollJankV4' && e.ph === 'b').map((e) => e.args?.scroll_jank_v4 ?? {});
  const main = own.filter((e) => thread(e) === 'CrRendererMain');
  const workers = own.filter((e) => thread(e).startsWith('ThreadPool') || thread(e).startsWith('CompositorTileWorker'));
  const drawn = own.filter((e) => e.name === 'LayerTreeHostImpl::CalculateRenderPasses' && e.ph === 'X');
  return {
    ms: (to - from) / 1000,
    vsync,
    frames: presented.length,
    partial: presented.filter((s) => s.includes('STATE_PRESENTED_PARTIAL')).length,
    dropped: dropped.length,
    janky: jank.filter((j) => j.is_janky).length,
    missedVsyncs: jank.reduce(
      (n, j) => n + (j.missed_vsyncs_per_jank_reason ?? []).reduce((m, r) => m + (r.missed_vsyncs ?? 0), 0),
      0,
    ),
    p50: quantile(sorted, 0.5),
    p95: quantile(sorted, 0.95),
    longest: sorted.at(-1) ?? 0,
    // Intervals of two vsyncs and more: a frame that was not there in time.
    long: intervals.filter((ms) => vsync > 0 && ms > vsync * 1.5).length,
    mainFrames: main.filter((e) => e.name === 'ProxyMain::BeginMainFrame' && e.ph === 'X').length,
    scrollEvents: main.filter((e) => e.name === 'EventDispatch' && e.args?.data?.type === 'scroll').length,
    // Frames the compositor drew while it required new content (high resolution) to draw.
    newContent: drawn.filter((e) => e.args?.RequiresHighResToDraw === true).length,
    mainBusy: time(main.filter((e) => e.name === 'RunTask' && e.ph === 'X')),
    paint: time(main.filter((e) => e.name === 'Blink.Paint.UpdateTime')),
    paintImages: main.filter((e) => e.name === 'PaintImage').length,
    tiles: workers.filter((e) => e.name === 'RasterTask').length,
    raster: time(workers.filter((e) => e.name === 'RasterTask')),
    gpuRaster: time(
      ofGpu.filter((e) => e.name === 'RasterDecoderImpl::DoRasterCHROMIUM' || e.name === 'RasterDecoderImpl::DoEndRasterCHROMIUM'),
    ),
    gpuBusy: time(ofGpu.filter((e) => thread(e) === 'CrGpuMain' && e.name === 'RunTask' && e.ph === 'X')),
  };
}

/** The measures a table shows, their names and how they are written. */
const SHOWN = [
  ['repaints', 'repaints on scroll (1 yes, 0 no)', 0],
  ['frames', 'frames presented', 0],
  ['partial', 'of them without the main thread’s update', 0],
  ['dropped', 'frames dropped', 0],
  ['janky', 'janky frames (Chromium)', 0],
  ['missedVsyncs', 'vsyncs missed by them', 0],
  ['p50', 'frame interval p50, ms', 1],
  ['p95', 'frame interval p95, ms', 1],
  ['longest', 'longest interval, ms', 1],
  ['long', 'intervals over 1.5 vsync', 0],
  ['mainFrames', 'main thread frames', 0],
  ['scrollEvents', 'scroll events', 0],
  ['newContent', 'frames drawn waiting for new content', 0],
  ['mainBusy', 'main thread busy, ms', 0],
  ['paint', 'paint, ms', 1],
  ['paintImages', 'images painted (a fixed ground’s layers too)', 0],
  ['tiles', 'tiles rastered', 0],
  ['raster', 'raster (renderer), ms', 0],
  ['gpuRaster', 'raster (GPU), ms', 0],
  ['gpuBusy', 'GPU main thread busy, ms', 0],
  ['fixed', 'pictures fixed to the window', 0],
];

const written = (value, how) => (Number.isFinite(value) ? value.toFixed(how) : '-');

/** The table of a result: per view, each measure's median over the runs (and every run's value). */
function table(result) {
  const lines = [];
  const labels = result.targets.map((t) => t.label);
  lines.push(
    `Scroll benchmark: ${result.cases.join(', ')}; ${result.runs} runs; display scale ${result.scale}; ${result.distance} px at ${result.speed} px/s; ${result.browser}`,
  );
  for (const name of result.cases) {
    lines.push('', `${name}: ${CASES[name]?.what ?? ''}`);
    const width = Math.max(...SHOWN.map(([, label]) => label.length)) + 2;
    lines.push(`${''.padEnd(width)}${labels.map((l) => l.padStart(22)).join('')}`);
    for (const [key, label, how] of SHOWN) {
      const cells = result.targets.map((t) => {
        const runs = (result.measures[t.label]?.[name] ?? []).map((m) => m[key]).filter((v) => v !== undefined);
        if (runs.length === 0) return '-'.padStart(22);
        const all = runs.map((v) => written(v, how)).join('/');
        return `${written(median(runs), how)} (${all})`.padStart(22);
      });
      lines.push(`${label.padEnd(width)}${cells.join('')}`);
    }
  }
  return lines.join('\n');
}

// ---- The runs ----

/** Sizes the page's window so that its page is WIDTH x HEIGHT: a headless window has a frame too. */
async function sizeWindow(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
    for (let i = 0; i < 3; i++) {
      const [w, h] = await page.evaluate(() => [innerWidth, innerHeight]);
      if (w === WIDTH && h === HEIGHT) return;
      bounds.width += WIDTH - w;
      bounds.height += HEIGHT - h;
      await cdp.send('Browser.setWindowBounds', {
        windowId,
        bounds: { width: bounds.width, height: bounds.height, windowState: 'normal' },
      });
      await page.waitForTimeout(100);
    }
  } finally {
    await cdp.detach();
  }
}

/**
 * 1 where Chromium marks the scroller as repainted on scroll, else 0: it is not composited, it is
 * painted into a layer under it, and that layer is rastered again for every frame of a scroll (what
 * DevTools' Rendering tab shows as "Repaints on scroll").
 */
async function repaintsOnScroll(page, selector) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const layers = await new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error('Chromium sent no layer tree')), 10_000);
      cdp.on('LayerTree.layerTreeDidChange', (e) => {
        if (!e.layers?.length) return;
        clearTimeout(timer);
        done(e.layers);
      });
      cdp
        .send('LayerTree.enable')
        // A page at rest draws no frame, and the tree comes with the next one: a dot drawn for it.
        .then(() =>
          page.evaluate(() => {
            const dot = document.createElement('div');
            dot.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none';
            document.body.append(dot);
            requestAnimationFrame(() => requestAnimationFrame(() => dot.remove()));
          }),
        )
        .catch(fail);
    });
    await cdp.send('LayerTree.disable');
    // The scroller's middle in device pixels, where the layers' rectangles are.
    const [x, y] = await page.locator(selector).first().evaluate((el) => {
      const box = el.getBoundingClientRect();
      return [(box.left + box.width / 2) * devicePixelRatio, (box.top + box.height / 2) * devicePixelRatio];
    });
    const repaints = layers.some((layer) =>
      (layer.scrollRects ?? []).some(({ type, rect }) => {
        const left = rect.x + layer.offsetX;
        const top = rect.y + layer.offsetY;
        return type === 'RepaintsOnScroll' && x >= left && x <= left + rect.width && y >= top && y <= top + rect.height;
      }),
    );
    return repaints ? 1 : 0;
  } finally {
    await cdp.detach();
  }
}

async function main() {
  const tableOf = option('table');
  if (tableOf) {
    console.log(table(JSON.parse(readFileSync(resolve(tableOf), 'utf8'))));
    return;
  }
  const targets = options('url').map((given, i) => {
    const at = given.indexOf('=');
    const [label, url] = at > 0 && !given.slice(0, at).includes(':') ? [given.slice(0, at), given.slice(at + 1)] : [`target${i + 1}`, given];
    if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//u.test(url)) throw new Error(`--url must be a local dev server: ${url}`);
    return { label, url };
  });
  if (targets.length === 0) throw new Error('give --url=<label>=http://127.0.0.1:<port>/ (a Vite dev server of the UI)');
  const css = new Map(
    options('css').map((given) => {
      const at = given.indexOf('=');
      return [given.slice(0, at), readFileSync(resolve(given.slice(at + 1)), 'utf8')];
    }),
  );
  const cases = (option('cases') ?? Object.keys(CASES).join(',')).split(',');
  for (const name of cases) if (!CASES[name]) throw new Error(`no view ${name}; there are ${Object.keys(CASES).join(', ')}`);
  const runs = Number(option('runs') ?? 3);
  const scale = Number(option('scale') ?? 1);
  const distance = Number(option('distance') ?? 3000);
  const speed = Number(option('speed') ?? 1500);
  const light = option('theme') === 'light';
  const out = resolve(root, option('out') ?? join('target', 'scroll-bench'));
  const keepTraces = args.includes('--traces');
  mkdirSync(out, { recursive: true });

  const { chromium } = require('playwright-core');
  // Edge on Windows (Chromium as WebView2), Chrome or Edge elsewhere. Its own window size and scale,
  // not an emulated viewport: Chromium chooses LCD text or composited scrolling by the real scale.
  const launchArgs = [`--window-size=${WIDTH},${HEIGHT}`, `--force-device-scale-factor=${scale}`, ...options('arg')];
  let browser = null;
  for (const channel of process.platform === 'win32' ? ['msedge'] : ['chrome', 'msedge'])
    browser ??= await chromium.launch({ channel, headless: true, args: launchArgs }).catch(() => null);
  if (!browser) throw new Error('cannot launch Edge or Chrome');
  const result = {
    cases,
    runs,
    scale,
    distance,
    speed,
    browser: `${browser.browserType().name()} ${browser.version()}${options('arg').map((a) => ` ${a}`).join('')}`,
    targets,
    measures: {},
  };
  try {
    for (let run = 1; run <= runs; run++)
      for (const target of targets)
        for (const name of cases) {
          const view = CASES[name];
          const context = await browser.newContext({ viewport: null });
          try {
            const page = await context.newPage();
            page.setDefaultTimeout(20_000);
            await sizeWindow(page);
            const flags = light ? `${view.flags},theme:light` : view.flags;
            await page.goto(`${target.url}?devMocks=${flags}`, { waitUntil: 'load' });
            const size = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
            if (size[0] !== WIDTH || size[1] !== HEIGHT || Math.abs(size[2] - scale) > 0.001)
              throw new Error(`the page is ${size[0]} x ${size[1]} at ${size[2]}, not ${WIDTH} x ${HEIGHT} at ${scale}`);
            if (css.has(target.label)) await page.addStyleTag({ content: css.get(target.label) });
            const start = await view.prepare(page);
            const scroller = page.locator(view.scroller).first();
            await scroller.waitFor({ timeout: 20_000 });
            await scroller.evaluate((el, top) => (el.scrollTop = top), start);
            const box = await scroller.boundingBox();
            if (!box) throw new Error(`no ${view.scroller}`);
            const x = Math.round(box.x + box.width / 2);
            const y = Math.round(box.y + box.height / 2);
            await page.mouse.move(x, y);
            // What in the window paints a picture fixed to it, a pseudo-element too: one that Chromium
            // cannot composite makes every scroll of the window one the main thread repaints.
            const fixed = await page.evaluate(
              () =>
                [...document.querySelectorAll('*')].flatMap((el) =>
                  [null, '::before', '::after'].filter((pseudo) => {
                    const style = getComputedStyle(el, pseudo);
                    if (pseudo && style.content === 'none') return false;
                    return style.backgroundAttachment.includes('fixed') && style.backgroundImage !== 'none';
                  }),
                ).length,
            );
            // Settled: what loads lazily has come, nothing animates.
            await page.waitForTimeout(800);
            const repaints = await repaintsOnScroll(page, view.scroller);
            await page.waitForTimeout(200);
            const cdp = await context.newCDPSession(page);
            await browser.startTracing(page, { categories: [...CATEGORIES, ...options('category')] });
            await page.evaluate(() => console.timeStamp('scroll-bench:start'));
            await cdp.send('Input.synthesizeScrollGesture', {
              x,
              y,
              yDistance: -distance,
              speed,
              gestureSourceType: 'mouse',
            });
            await page.evaluate(() => console.timeStamp('scroll-bench:end'));
            await page.waitForTimeout(200);
            const trace = await browser.stopTracing();
            const moved = (await scroller.evaluate((el) => el.scrollTop)) - start;
            if (moved < distance * 0.9) throw new Error(`it scrolled ${moved} px of ${distance}`);
            const events = JSON.parse(trace.toString()).traceEvents;
            const measures = { repaints, ...measure(events), fixed, moved };
            if (keepTraces) writeFileSync(join(out, `${target.label}-${name}-${scale}x-run${run}.json`), trace);
            ((result.measures[target.label] ??= {})[name] ??= []).push(measures);
            console.log(
              `scroll-bench: ${target.label} ${name} run ${run}: ${measures.frames} frames, ${measures.dropped} dropped, ` +
                `${measures.janky} janky, p95 ${measures.p95.toFixed(1)} ms, ` +
                `${measures.mainFrames} main frames, ${measures.newContent} waiting for new content, ` +
                `${measures.repaints ? 'repaints on scroll' : 'composited'}, ` +
                `${measures.tiles} tiles, GPU raster ${measures.gpuRaster.toFixed(0)} ms`,
            );
          } finally {
            await context.close();
          }
        }
  } finally {
    await browser.close();
  }
  const file = join(out, `${targets.map((t) => t.label).join('-vs-')}-${scale}x${light ? '-light' : ''}.json`);
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`\n${table(result)}\n\nscroll-bench: ${file}`);
}

if (isMainModule(import.meta))
  await main().catch((e) => {
    console.error(`scroll-bench: ${e?.message ?? e}`);
    process.exit(2);
  });
