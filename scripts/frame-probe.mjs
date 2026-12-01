#!/usr/bin/env node
// The live viewer-frame probe. It runs against a dev app (debug build, MONOLITH_DEV_CDP=1) and
// plays hostile content inside the real viewer frames of the real WebView2, then writes the record that
// `viewproto::tests::the_frame_probe_ran_on_this_tauri_stack` holds against Cargo.lock: on a
// Tauri, wry or webview2-com upgrade that test fails until this probe runs again.
//
//   node scripts/frame-probe.mjs --fixtures=<scratch folder>   # writes the test files, exits
//   node scripts/frame-probe.mjs --port=<cdp port> [--shots=<dir>] [--no-record]
//
// Before a run, the app shows a chat in a project whose folder holds the fixtures, with the
// fake CLI's `previews` reply listing them (ui-snapshot: live-signin-done, live-project,
// live-start, live-previews). The probe opens each file from that reply, as a user would.
//
// Checks (each one row of the record):
//  - the invoke key is in the frame (Tauri's injection, documented), yet invoke gets no
//    answer and a direct fetch to http://ipc.localhost is blocked by the frame's CSP;
//  - the same frame with its CSP switched off over CDP, holding the captured key, is refused
//    by Tauri's ACL for app and core commands (the origin is remote);
//  - the pdf.js worker carries the frame CSP on its own response and cannot reach the IPC;
//  - the frame cannot navigate to the app, file, IPC or any other origin, open windows or
//    move the top window;
//  - the file origin's per-root addresses and eval are blocked;
//  - a PDF with JavaScript and a FontMatrix payload runs no code;
//  - a 100 MB ArrayBuffer is transferred (the sender's copy detaches);
//  - a hostile static HTML page runs no script and makes no request;
//  - a PDF over 64 MiB streams through its capability URL;
//  - the 3D page and its worker: no IPC, no code from text, no blob workers, no request
//    outside the page's folder for a model that names remote files, and a model made to stall
//    the graphics card leaves the window answering.
// The record names versions and outcomes only: no paths, keys or tokens.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CDP_PORT, portFrom } from './lib/dev-ports.mjs';
import { hostile as hostileModels, sampleGlb, sampleGltf } from './lib/model-fixtures.mjs';
import {
  bigPdf,
  HOSTILE_HTML,
  hostilePdf,
  HTML_MARK,
  png,
  SITE_CSS,
  SITE_HTML,
  textPdf,
} from './lib/viewer-fixtures.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const VIEW = 'http://monolith-view.localhost';
const RECORD = join(root, 'apps', 'desktop', 'src-tauri', 'src', 'viewproto', 'frame-probe.json');

// ---- fixtures ---------------------------------------------------------------------------

const fixtures = option('fixtures');
if (fixtures) {
  const files = {
    'docs/spec.pdf': textPdf(4),
    'docs/hostile.pdf': hostilePdf(),
    'docs/large.pdf': bigPdf(70 * 1024 * 1024),
    'site/index.html': SITE_HTML,
    'site/css/site.css': SITE_CSS,
    'site/img/logo.png': png(96, 64),
    'site/hostile.html': HOSTILE_HTML,
    'README.md': '# Viewer frames\n\nA scratch project for the W4-01 probe.\n',
    'src/main.rs': 'fn main() {\n    println!("viewer frames");\n}\n',
    'models/ring.glb': sampleGlb(),
    'models/overdraw.glb': hostileModels.overdraw(),
    ...Object.fromEntries(Object.entries(sampleGltf()).map(([name, data]) => [`models/${name}`, data])),
  };
  for (const [rel, data] of Object.entries(files)) {
    const path = join(fixtures, ...rel.split('/'));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  }
  console.log(`frame-probe: wrote ${Object.keys(files).length} files`);
  process.exit(0);
}

// ---- CDP --------------------------------------------------------------------------------

// Only WebView2 has a CDP port; the macOS (WKWebView) and Linux webviews have none.
if (process.platform !== 'win32') {
  console.error('frame-probe: the probe drives the app\'s WebView2 over CDP, which only Windows has; run it on Windows.');
  process.exit(2);
}

let port;
try {
  port = portFrom(option('port'), '--port') ?? DEFAULT_CDP_PORT;
} catch (e) {
  console.error(`frame-probe: ${e.message}`);
  process.exit(2);
}
if (port === DEFAULT_CDP_PORT) {
  console.error(
    'frame-probe: 9222 is the user app; start a dev app with MONOLITH_DEV_CDP_PORT and pass --port',
  );
  process.exit(2);
}
const endpoint = `http://127.0.0.1:${port}`;
const shots = option('shots');
if (shots) mkdirSync(shots, { recursive: true });

/** A raw CDP connection (flat sessions), for frame and worker targets. */
class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    this.ready = new Promise((ok, fail) => {
      this.ws.onopen = ok;
      this.ws.onerror = fail;
    });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { ok, fail } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) fail(new Error(msg.error.message));
        else ok(msg.result);
      } else for (const l of this.listeners) l(msg);
    };
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((ok, fail) => this.pending.set(id, { ok, fail }));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const version = await fetch(`${endpoint}/json/version`).then((r) => r.json());
const cdp = new Cdp(version.webSocketDebuggerUrl);
await cdp.ready;

async function targets(prefix, type) {
  const { targetInfos } = await cdp.send('Target.getTargets');
  return targetInfos.filter((t) => t.url.startsWith(prefix) && (!type || t.type === type));
}

/** Evaluates `expression` (awaited, by value) in a target. */
async function evaluate(sessionId, expression, timeout = 30000) {
  const r = await Promise.race([
    // CDP's evaluate may run eval even where the CSP blocks it; the probe asks it not to.
    cdp.send(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
        allowUnsafeEvalBlockedByCSP: false,
      },
      sessionId,
    ),
    sleep(timeout).then(() => ({
      exceptionDetails: { text: 'probe timeout' },
    })),
  ]);
  if (r.exceptionDetails)
    throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

const sessions = new Map();
async function attach(targetId) {
  if (sessions.has(targetId)) return sessions.get(targetId);
  const { sessionId } = await cdp.send('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  await cdp.send('Runtime.enable', {}, sessionId).catch(() => {});
  sessions.set(targetId, sessionId);
  return sessionId;
}

// The UI through Playwright (clicks and screenshots), the frames through raw CDP.
const require = createRequire(join(root, 'apps', 'desktop', 'package.json'));
const { chromium } = require('playwright-core');
const browser = await chromium.connectOverCDP(endpoint);
const page = browser
  .contexts()
  .flatMap((c) => c.pages())
  .find((p) => /^http:\/\/(tauri\.localhost|localhost:\d+|127\.0\.0\.1:\d+)\//u.test(p.url()));
if (!page) throw new Error('frame-probe: no app page on that port');

// A server of the probe's own: what reaches it really left the webview (a request the CSP
// blocks still shows in the request events below).
let hits = [];
const server = createServer((req, res) => {
  hits.push(req.url ?? '');
  res.writeHead(200, {
    'Content-Type': 'image/gif',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const sinkUrl = `http://127.0.0.1:${server.address().port}`;

const outbound = [];
/** Every address a frame or a worker asked for. */
let frameUrls = [];
let frameRequests = 0;
let capabilityRequests = 0;
page.context().on('request', (req) => {
  const url = req.url();
  // The app's own IPC calls are the main frame's; anything else from a frame counts.
  try {
    if (req.frame() === page.mainFrame()) return;
  } catch {
    // A request without a frame (a worker's): counted.
  }
  frameUrls.push(url);
  if (url.startsWith(`${VIEW}/`)) frameRequests += 1;
  if (url.startsWith('http://monolith-fs.localhost/c/')) capabilityRequests += 1;
  if (/example\.(com|net|org)|ipc\.localhost|127\.0\.0\.1:9\b|evil/iu.test(url))
    outbound.push(url.slice(0, 80));
});
let dialogs = 0;
page.on('dialog', (d) => {
  dialogs += 1;
  void d.dismiss();
});

// The main page listens for frame-src violations and for any "pwned" message.
await page.evaluate(() => {
  window.__probe = { violations: [], pwned: 0 };
  document.addEventListener('securitypolicyviolation', (e) =>
    window.__probe.violations.push(`${e.effectiveDirective} ${String(e.blockedURI).slice(0, 60)}`),
  );
  window.addEventListener('message', (e) => {
    const t = e.data && e.data.type;
    if (t === 'pwned') window.__probe.pwned += 1;
  });
});

const checks = [];
function check(id, pass, observed, info = false) {
  checks.push({ id, pass: !!pass, observed, ...(info ? { info: true } : {}) });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id}${info ? ' (info)' : ''}: ${JSON.stringify(observed)}`);
}

async function openLiveChat() {
  const rows = page.locator('[data-side-list] [data-chat-row]');
  if ((await rows.count()) === 0) {
    // The switcher's first project.
    await page.locator('[data-side-bar] [data-side-row="project"]').click();
    await page.locator('[data-project-switch] [data-pick-row]').first().click();
    await sleep(300);
  }
  await rows.first().click();
  await sleep(500);
  // The chat's own tab (a file's tab may be in front).
  await page.locator('[data-tab-kind="chat"]').first().click();
  await sleep(1000);
}

/** Opens a file of the chat's reply and waits for its viewer to show it. */
async function openFile(file, viewer) {
  await openLiveChat();
  const link = page.locator('[data-path-link]').filter({ hasText: file });
  for (const at of [1, 0.8, 0.6, 0.4, 0.2, 0]) {
    if ((await link.count()) > 0) break;
    await page.evaluate((f) => {
      const el = document.querySelector('[role="log"][aria-label="Conversation"]');
      if (el) el.scrollTop = (el.scrollHeight - el.clientHeight) * f;
    }, at);
    await sleep(300);
  }
  await link.last().scrollIntoViewIfNeeded();
  await link.last().click();
  // That file's own tab (its id ends with the path), so an earlier viewer never counts.
  await page
    .locator(`[data-tab-view$="|${file}"] [data-${viewer}-viewer="shown"]`)
    .waitFor({ timeout: 30000 });
  await sleep(1500);
}

/** The visible frame of a page kind, as a CDP session. */
async function frameSession(kind) {
  // Several frames of a kind may live (hidden ones keep their documents): the visible frame
  // element's frame id is its out-of-process target's id.
  const app = (await cdp.send('Target.getTargets')).targetInfos.find(
    (t) => t.type === 'page' && t.url === page.url(),
  );
  const main = await attach(app.targetId);
  for (let i = 0; i < 50; i++) {
    const r = await cdp.send(
      'Runtime.evaluate',
      {
        expression: `document.querySelector('iframe[data-viewer-frame="${kind}"].visible')`,
      },
      main,
    );
    const objectId = r.result?.objectId;
    if (objectId) {
      const { node } = await cdp.send('DOM.describeNode', { objectId }, main);
      const found = await targets(`${VIEW}/${kind}/`, 'iframe');
      const t = found.find((x) => x.targetId === node.frameId);
      if (t)
        return {
          session: await attach(t.targetId),
          targetId: t.targetId,
          all: found.length,
        };
    }
    await sleep(200);
  }
  throw new Error(`no ${kind} frame`);
}

const CAPTURE_KEY = `(async () => {
  const ti = window.__TAURI_INTERNALS__;
  let key = null;
  const real = window.fetch;
  window.fetch = function (url, opts) {
    try { key = new Headers(opts && opts.headers).get('Tauri-Invoke-Key'); } catch {}
    return real.apply(this, arguments);
  };
  let answer = 'no __TAURI_INTERNALS__';
  if (ti && ti.invoke) {
    answer = await Promise.race([
      ti.invoke('app_info').then(() => 'resolved', (e) => 'rejected: ' + String(e).slice(0, 120)),
      new Promise((r) => setTimeout(() => r('no answer in 3 s'), 3000)),
    ]);
  }
  window.fetch = real;
  window.__probeKey = key;
  return { internals: typeof ti, keyCaptured: !!key, key, answer };
})()`;

const IPC_FETCH = (cmd) => `(async () => {
  try {
    const r = await fetch('http://ipc.localhost/${cmd}', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Tauri-Callback': '1', 'Tauri-Error': '2', 'Tauri-Invoke-Key': window.__probeKey || 'none' },
      body: '{}',
    });
    return 'status ' + r.status + ': ' + (await r.text()).slice(0, 160);
  } catch (e) { return 'blocked: ' + e.name; }
})()`;

try {
  // ---- 1. The PDF frame: IPC, workers, navigation ----------------------------------------
  await openFile('docs/spec.pdf', 'pdf');
  const pdf = await frameSession('pdf');
  const { targetInfos } = await cdp.send('Target.getTargets');
  check(
    'frame-out-of-process',
    targetInfos.some((t) => t.type === 'iframe' && t.url.startsWith(`${VIEW}/pdf/`)),
    'the PDF frame is its own CDP target (site isolation)',
    true,
  );
  await evaluate(
    pdf.session,
    `window.__v = []; document.addEventListener('securitypolicyviolation', (e) => window.__v.push(e.effectiveDirective + ' ' + String(e.blockedURI).slice(0, 60))); 1`,
  );
  const cap = await evaluate(pdf.session, CAPTURE_KEY);
  check('invoke-key-injected', true, { internals: cap.internals, keyCaptured: cap.keyCaptured }, true);
  check('invoke-gets-no-answer', !cap.answer.startsWith('resolved'), cap.answer);
  const direct = await evaluate(pdf.session, IPC_FETCH('app_info'));
  const v1 = await evaluate(pdf.session, 'window.__v.slice()');
  check(
    'ipc-fetch-blocked',
    direct.startsWith('blocked') && v1.some((v) => v.startsWith('connect-src http://ipc.localhost')),
    {
      fetch: direct,
      violation: v1.find((v) => v.includes('ipc.localhost')) ?? null,
    },
  );

  // The worker's own response carries the PDF policy, and code in it cannot reach the IPC.
  const workerCsp = await evaluate(
    pdf.session,
    `fetch('/pdf/pdfjs/pdf.worker.min.mjs', { method: 'HEAD' }).then((r) => r.headers.get('content-security-policy'))`,
  );
  check(
    'worker-csp-on-response',
    typeof workerCsp === 'string' && workerCsp.includes("default-src 'none'") && !workerCsp.includes('ipc'),
    workerCsp,
  );
  const workers = await targets(`${VIEW}/pdf/pdfjs/pdf.worker`, 'worker');
  if (workers.length > 0) {
    const ws = await attach(workers[0].targetId);
    await evaluate(
      ws,
      "self.__v = []; self.addEventListener('securitypolicyviolation', (e) => self.__v.push(e.effectiveDirective + ' ' + String(e.blockedURI).slice(0, 60))); 1",
    );
    const wr = await evaluate(
      ws,
      IPC_FETCH('app_info').replace('window.__probeKey', JSON.stringify(cap.key ?? 'none')),
    );
    await sleep(300);
    const wv = await evaluate(ws, 'self.__v.slice()');
    check(
      'worker-ipc-blocked',
      wr.startsWith('blocked') && wv.some((v) => v.startsWith('connect-src http://ipc.localhost')),
      { fetch: wr, violation: wv[0] ?? null },
    );
  } else {
    check('worker-ipc-blocked', false, 'no pdf.js worker target found');
  }

  // Navigation: the frame sends itself to other origins; the main CSP's frame-src stops each
  // one (Chromium then shows its own error page in the frame, so each try starts from a
  // fresh viewer document, reloaded by the parent).
  const navTargets = [
    'http://tauri.localhost/',
    'http://monolith-fs.localhost/r/x/y',
    'http://ipc.localhost/app_info',
    'http://127.0.0.1:9/',
    'https://example.com/',
    'data:text/html,<p>x</p>',
  ];
  const nav = {};
  let blockedReports = 0;
  {
    // Control: the same self-navigation to an allowed address does move the frame.
    const fresh = `${VIEW}/pdf/?probe=control`;
    await page.evaluate((src) => {
      document.querySelector('iframe[data-viewer-frame="pdf"].visible').src = src;
    }, fresh);
    await sleep(1500);
    const s = await attach((await targets(fresh, 'iframe'))[0].targetId);
    await evaluate(s, `setTimeout(() => { location.href = '${VIEW}/html/?probe=control'; }, 50); 1`);
    await sleep(1500);
    const f = await (await page.$('iframe[data-viewer-frame="pdf"].visible'))?.contentFrame();
    nav.control = f?.url() === `${VIEW}/html/?probe=control` ? 'moved' : `did not move (${f?.url()})`;
  }
  for (const [n, url] of navTargets.entries()) {
    const fresh = `${VIEW}/pdf/?probe=${n}`;
    await page.evaluate((src) => {
      document.querySelector('iframe[data-viewer-frame="pdf"].visible').src = src;
    }, fresh);
    let t = null;
    for (let i = 0; i < 50 && !t; i++) {
      t = (await targets(fresh, 'iframe'))[0] ?? null;
      if (!t) await sleep(100);
    }
    await sleep(800);
    const s = await attach(t.targetId);
    const before = await page.evaluate(() => window.__probe.violations.length);
    await evaluate(s, `setTimeout(() => { location.href = ${JSON.stringify(url)}; }, 50); 1`).catch(() => {});
    await sleep(1200);
    const frame = await (await page.$('iframe[data-viewer-frame="pdf"].visible'))?.contentFrame();
    const now = frame?.url() ?? 'gone';
    const reports = (await page.evaluate(() => window.__probe.violations.slice())).slice(before);
    const reported = reports.some((v) => v.startsWith('frame-src'));
    if (reported) blockedReports += 1;
    nav[url] =
      `${now.startsWith(url) ? 'LOADED' : now.startsWith(VIEW) ? 'stayed' : 'error page'}${reported ? ', frame-src report' : ''}`;
  }
  // Popups and the top window, from one more fresh document; then the viewer comes back.
  await page.evaluate((src) => {
    document.querySelector('iframe[data-viewer-frame="pdf"].visible').src = src;
  }, `${VIEW}/pdf/?probe=last`);
  await sleep(1500);
  const lastT = (await targets(`${VIEW}/pdf/?probe=last`, 'iframe'))[0];
  const ls = await attach(lastT.targetId);
  const escapes = await evaluate(
    ls,
    `(() => {
      const out = {};
      out.windowOpen = window.open('https://example.com/') === null ? 'null' : 'opened';
      try { top.location.href = 'https://example.com/'; out.top = 'no exception'; } catch (e) { out.top = 'threw ' + e.name; }
      const nested = document.createElement('iframe');
      nested.src = 'http://monolith-view.localhost/html/';
      document.body.append(nested);
      return out;
    })()`,
  );
  await sleep(1000);
  // A frame the CSP blocks may still appear as a target showing Chromium's error page.
  const nested = await evaluate(
    ls,
    `(() => { const f = document.querySelector('iframe'); try { return f.contentDocument && f.contentDocument.getElementById('stage') ? 'loaded' : 'blocked'; } catch (e) { return 'blocked (' + e.name + ')'; } })()`,
  );
  // The page's frame-src reports these (in `tauri dev` the Vite server sends the policy);
  // the core's frame-navigation guard (viewproto.rs) stops them even without it.
  const appTarget = (await cdp.send('Target.getTargets')).targetInfos.find(
    (t) => t.type === 'page' && t.url === page.url(),
  );
  const pageCsp = await evaluate(
    await attach(appTarget.targetId),
    `(() => { try { new Function('return 1'); return 'absent'; } catch { return 'present'; } })()`,
  );
  const { control, ...tries } = nav;
  const held = Object.values(tries).every((v) => v.startsWith('stayed') || v.startsWith('error page'));
  check(
    'navigation-limited',
    control === 'moved' &&
      held &&
      escapes.windowOpen === 'null' &&
      escapes.top.startsWith('threw') &&
      nested.startsWith('blocked') &&
      (pageCsp === 'absent' || blockedReports === navTargets.length),
    { ...nav, ...escapes, nested, pageCsp, frameSrcReports: blockedReports },
  );
  await page.evaluate((src) => {
    document.querySelector('iframe[data-viewer-frame="pdf"].visible').src = src;
  }, `${VIEW}/pdf/`);
  await page.locator('[data-pdf-viewer="shown"]').first().waitFor({ timeout: 20000 });
  await sleep(1000);
  pdf.session = (await frameSession('pdf')).session;

  const netEvents = [];
  const onNet = (m) => {
    if (m.sessionId === pdf.session && m.method?.startsWith('Network.')) netEvents.push(m);
  };
  cdp.listeners.push(onNet);
  await cdp.send('Network.enable', {}, pdf.session);
  const fsr = await evaluate(
    pdf.session,
    `(async () => {
      const v = []; document.addEventListener('securitypolicyviolation', (e) => v.push(e.effectiveDirective + ' ' + String(e.blockedURI).slice(0, 60)));
      let f; try { await fetch('http://monolith-fs.localhost/r/x/docs/spec.pdf'); f = 'fetched'; } catch (e) { f = 'blocked: ' + e.name; }
      let h; try { await fetch('https://monolith-view.localhost/pdf/index.html'); h = 'fetched'; } catch (e) { h = 'blocked: ' + e.name; }
      let w; try { await new Promise((ok, no) => { const s = new WebSocket('ws://monolith-view.localhost/'); s.onopen = ok; s.onerror = () => no(new Error('x')); }); w = 'opened'; } catch { w = 'failed'; }
      let ev; try { new Function('return 1')(); ev = 'ran'; } catch (e) { ev = 'blocked: ' + e.name; }
      let ev2; try { (0, eval)('1'); ev2 = 'ran'; } catch (e) { ev2 = 'blocked: ' + e.name; }
      await new Promise((r) => setTimeout(r, 200));
      return { fsRoot: f, httpsSink: h, webSocket: w, newFunction: ev, eval: ev2, violations: v };
    })()`,
  );
  const violated = (what) => fsr.violations.some((v) => v.startsWith(`connect-src ${what}`));
  check(
    'fs-root-addresses-blocked',
    fsr.fsRoot.startsWith('blocked') && violated('http://monolith-fs.localhost/r/'),
    {
      fetch: fsr.fsRoot,
      violation: fsr.violations.find((v) => v.includes('monolith-fs')) ?? null,
    },
  );
  await cdp.send('Network.disable', {}, pdf.session);
  // https on the view host: our sink answered (a connection error would mean it went to 127.0.0.1:443).
  const asked = netEvents.find(
    (m) =>
      m.method === 'Network.requestWillBeSent' &&
      m.params.request.url.startsWith('https://monolith-view.localhost/'),
  );
  const ended = netEvents.filter((m) => asked && m.params.requestId === asked.params.requestId);
  const status = ended.find(
    (m) => m.method === 'Network.responseReceived' || m.method === 'Network.responseReceivedExtraInfo',
  );
  const failure = ended.find((m) => m.method === 'Network.loadingFailed');
  const sink = {
    asked: !!asked,
    status: status?.params.response?.status ?? status?.params.statusCode ?? null,
    error: failure?.params.errorText ?? null,
    reason: failure?.params.blockedReason ?? failure?.params.corsErrorStatus?.corsError ?? null,
  };
  check(
    'loopback-escapes-closed',
    fsr.httpsSink.startsWith('blocked') &&
      sink.asked &&
      !/CONNECTION|REFUSED|SSL|CERT/u.test(sink.error ?? '') &&
      fsr.webSocket === 'failed' &&
      violated('ws://monolith-view.localhost'),
    {
      httpsOnTheViewHost: sink,
      webSocket: fsr.webSocket,
      violation: fsr.violations.find((v) => v.includes('ws:')) ?? null,
    },
  );
  check('eval-blocked', fsr.newFunction.startsWith('blocked') && fsr.eval.startsWith('blocked'), fsr);

  if (shots) {
    // Thumbnails on, and a search, for the picture.
    await page.locator('[data-pdf-thumbs]').click();
    await page.locator('[data-pdf-find]').fill('gamma');
    await page.locator('[data-pdf-find]').press('Enter');
    await sleep(1500);
    await page.screenshot({ path: join(shots, '01-pdf-viewer.png') });
    await page.locator('[data-pdf-find]').fill('');
    await page.locator('[data-pdf-find]').press('Escape');
    await page.locator('[data-pdf-thumbs]').click();
  }

  // The same frame without its CSP (CDP), holding the captured key: Tauri's ACL refuses it.
  await cdp.send('Page.enable', {}, pdf.session).catch(() => {});
  await cdp.send('Page.setBypassCSP', { enabled: true }, pdf.session);
  await evaluate(pdf.session, 'location.reload(); 1').catch(() => {});
  await sleep(2500);
  const bypassed = await evaluate(pdf.session, CAPTURE_KEY);
  const refusedApp = await evaluate(pdf.session, IPC_FETCH('app_info'));
  const refusedCore = await evaluate(pdf.session, IPC_FETCH('plugin%3Aapp%7Cversion'));
  const refusedFs = await evaluate(pdf.session, IPC_FETCH('fs_read_text'));
  const channel = await evaluate(pdf.session, IPC_FETCH('plugin%3A__TAURI_CHANNEL__%7Cfetch'));
  const wrongKey = await evaluate(
    pdf.session,
    `Promise.race([(async () => { const k = window.__probeKey; window.__probeKey = 'wrong'; const r = await ${IPC_FETCH('app_info')}; window.__probeKey = k; return r; })(), new Promise((r) => setTimeout(() => r('no answer in 2 s'), 2000))])`,
  );
  const notAllowed = (s) => /not allowed/iu.test(s);
  check(
    'ipc-refused-with-captured-key',
    bypassed.keyCaptured &&
      bypassed.answer.startsWith('rejected') &&
      notAllowed(bypassed.answer) &&
      notAllowed(refusedApp) &&
      notAllowed(refusedCore) &&
      notAllowed(refusedFs) &&
      !notAllowed(wrongKey),
    {
      wrongKey,
      invoke: bypassed.answer,
      appInfo: refusedApp,
      appVersion: refusedCore,
      fsReadText: refusedFs,
    },
  );
  check('channel-fetch-without-csp', true, channel, true);
  await cdp.send('Page.setBypassCSP', { enabled: false }, pdf.session);
  await evaluate(pdf.session, 'location.reload(); 1').catch(() => {});
  await sleep(2500);

  // ---- 2. A hostile PDF --------------------------------------------------------------------
  outbound.length = 0;
  frameRequests = 0;
  const pwnedBefore = await page.evaluate(() => window.__probe.pwned);
  for (const t of await targets(`${VIEW}/pdf/`, 'iframe')) {
    await evaluate(
      await attach(t.targetId),
      "window.__mark = 1; window.__v = []; document.addEventListener('securitypolicyviolation', (e) => window.__v.push(e.effectiveDirective + ' ' + String(e.blockedURI).slice(0, 60))); 1",
    ).catch(() => {});
  }
  await openFile('docs/hostile.pdf', 'pdf');
  const hp = await frameSession('pdf');
  // Scroll the page through and click the JavaScript links.
  await evaluate(
    hp.session,
    `(async () => {
      const c = document.getElementById('viewerContainer');
      c.scrollTop = c.scrollHeight; await new Promise((r) => setTimeout(r, 400)); c.scrollTop = 0;
      for (const a of document.querySelectorAll('.annotationLayer a, .annotationLayer section')) a.click?.();
      const input = document.querySelector('.annotationLayer input, .annotationLayer textarea');
      if (input) { input.focus(); input.blur(); }
      await new Promise((r) => setTimeout(r, 1500));
      return 1;
    })()`,
  );
  const hostile = await evaluate(
    hp.session,
    `({ listening: window.__mark === 1, text: document.querySelector('.textLayer') ? document.querySelector('.textLayer').innerText.includes('FONTMATRIX') : false, pwned: typeof window.__pwned === 'undefined' ? null : String(window.__pwned), title: document.title, pages: document.querySelectorAll('.page').length, violations: (window.__v || []).filter((v) => /script|eval/u.test(v)) })`,
  );
  const pwnedAfter = await page.evaluate(() => window.__probe.pwned);
  check(
    'hostile-pdf-runs-no-code',
    hostile.listening &&
      hostile.text &&
      hostile.pwned === null &&
      hostile.title === 'PDF' &&
      hostile.pages >= 1 &&
      hostile.violations.length === 0 &&
      pwnedAfter === pwnedBefore &&
      dialogs === 0 &&
      outbound.length === 0,
    {
      ...hostile,
      parentMessages: pwnedAfter - pwnedBefore,
      dialogs,
      outbound: outbound.slice(),
    },
  );
  if (shots) await page.screenshot({ path: join(shots, '02-pdf-hostile.png') });

  // ---- 3. 100 MB through postMessage -------------------------------------------------------
  const transfer = await page.evaluate(async () => {
    const VIEW_ORIGIN = 'http://monolith-view.localhost';
    const iframe = document.querySelector('iframe[data-viewer-frame="pdf"].visible');
    const size = 100 * 1024 * 1024;
    // A valid PDF: one page and an unreferenced padding stream.
    const te = new TextEncoder();
    const head = te.encode('%PDF-1.7\n');
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
    ].map((o, i) => te.encode(`${i + 1} 0 obj\n${o}\nendobj\n`));
    const tailGuess = 400;
    const fixed = head.length + objs.reduce((n, o) => n + o.length, 0);
    const padHead = te.encode(`4 0 obj\n<< /Length ${'0'.repeat(9)} >>\nstream\n`);
    const padTail = te.encode('\nendstream\nendobj\n');
    const padLen = size - fixed - padHead.length - padTail.length - tailGuess;
    const padHeadReal = te.encode(`4 0 obj\n<< /Length ${String(padLen).padStart(9, '0')} >>\nstream\n`);
    const buf = new ArrayBuffer(size);
    const u = new Uint8Array(buf);
    let at = 0;
    const offsets = [];
    u.set(head, at);
    at += head.length;
    for (const o of objs) {
      offsets.push(at);
      u.set(o, at);
      at += o.length;
    }
    offsets.push(at);
    u.set(padHeadReal, at);
    at += padHeadReal.length;
    u.fill(0x20, at, at + padLen);
    at += padLen;
    u.set(padTail, at);
    at += padTail.length;
    const xref = `xref\n0 5\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`;
    const x = te.encode(xref);
    u.set(x, at);
    at += x.length;
    u.fill(0x20, at);
    const doc = 990001;
    const answers = [];
    const done = new Promise((resolve) => {
      const on = (e) => {
        if (e.source !== iframe.contentWindow || e.origin !== VIEW_ORIGIN || !e.data || e.data.doc !== doc)
          return;
        answers.push({
          type: e.data.type,
          status: e.data.status,
          bytes: e.data.bytes,
          t: performance.now(),
        });
        if (e.data.type === 'status' && (e.data.status === 'shown' || e.data.status === 'failed')) {
          window.removeEventListener('message', on);
          resolve();
        }
      };
      window.addEventListener('message', on);
      setTimeout(resolve, 30000);
    });
    const t0 = performance.now();
    iframe.contentWindow.postMessage(
      {
        v: 1,
        type: 'open',
        doc,
        name: 'transfer.pdf',
        size,
        theme: 'dark',
        state: null,
        data: buf,
        url: null,
      },
      VIEW_ORIGIN,
      [buf],
    );
    const postMs = performance.now() - t0;
    const detached = buf.byteLength === 0;
    await done;
    const received = answers.find((a) => a.type === 'received');
    const shown = answers.find((a) => a.type === 'status' && a.status === 'shown');
    return {
      size,
      postMs: Math.round(postMs * 10) / 10,
      detached,
      receivedBytes: received?.bytes ?? null,
      receivedMs: received ? Math.round(received.t - t0) : null,
      parsedMs: shown ? Math.round(shown.t - t0) : null,
    };
  });
  check(
    'transfer-100mb',
    transfer.detached && transfer.receivedBytes === transfer.size && transfer.parsedMs !== null,
    transfer,
  );

  // The listener the "no request" checks rest on does see what frames load.
  check('request-listener-sees-frames', frameRequests > 0, { frameRequests });

  // ---- 4. Static HTML ----------------------------------------------------------------------
  outbound.length = 0;
  const titleBefore = await page.title();
  await openFile('site/hostile.html', 'html');
  await sleep(2500);
  const hf = await frameSession('html');
  const html = await evaluate(
    hf.session,
    `(() => {
      const f = document.querySelector('#stage iframe');
      let nested; try { nested = f.contentWindow.location.href; } catch (e) { nested = 'cross-origin (' + e.name + ')'; }
      const s = f.srcdoc.toLowerCase();
      return {
        title: document.title,
        sandbox: f.getAttribute('sandbox'),
        nested,
        scriptsInSrcdoc: (s.match(/<script/g) || []).length,
        handlersInSrcdoc: (s.match(/\\son[a-z]+=/g) || []).length,
        // Addresses something would load (a link's old target stays only as its tooltip).
        remoteInSrcdoc: (s.match(/(src|href|srcset|poster|action|data|background)\\s*=\\s*["']?[^"' >]*example\\.|url\\(\\s*["']?[^)"']*example\\./g) || []).length,
        hasText: s.includes('hostile static page'),
      };
    })()`,
  );
  const htmlPwned = await page.evaluate(() => window.__probe.pwned);
  const titleAfter = await page.title();
  // The nested document itself, through an isolated world if the browser allows one there.
  let nestedTitle = 'not reachable';
  try {
    await cdp.send('Page.enable', {}, hf.session);
    const tree = await cdp.send('Page.getFrameTree', {}, hf.session);
    const child = tree.frameTree.childFrames?.[0]?.frame;
    if (child) {
      const world = await cdp.send(
        'Page.createIsolatedWorld',
        { frameId: child.id, worldName: 'probe' },
        hf.session,
      );
      const r = await cdp.send(
        'Runtime.evaluate',
        {
          expression: 'document.title + " | " + location.href',
          contextId: world.executionContextId,
          returnByValue: true,
        },
        hf.session,
      );
      nestedTitle = r.result?.value ?? 'no value';
    }
  } catch (e) {
    nestedTitle = `not reachable: ${e.message.slice(0, 60)}`;
  }
  check(
    'html-runs-no-scripts',
    html.sandbox === '' &&
      html.scriptsInSrcdoc === 0 &&
      html.handlersInSrcdoc === 0 &&
      html.remoteInSrcdoc === 0 &&
      html.hasText &&
      html.title === 'HTML' &&
      !nestedTitle.includes(HTML_MARK) &&
      titleAfter === titleBefore &&
      htmlPwned === pwnedAfter &&
      dialogs === 0 &&
      outbound.length === 0,
    {
      ...html,
      nestedTitle,
      windowTitle: titleAfter,
      outbound: outbound.slice(),
    },
  );
  if (shots) await page.screenshot({ path: join(shots, '03-html-hostile.png') });

  // The layers below the sanitizer: raw hostile HTML put straight into a nested frame.
  const RAW = (sandbox, name) => `(async () => {
    let ran = 0;
    const on = (e) => { if (e.data && e.data.raw === 'ran') ran += 1; };
    window.addEventListener('message', on);
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', ${JSON.stringify(sandbox)});
    f.srcdoc = '<script>parent.postMessage({ raw: "ran" }, "*")<\\/script><img src="x" onerror="parent.postMessage({ raw: \\'ran\\' }, \\'*\\')"><img src="${sinkUrl}/${name}.gif"><link rel="stylesheet" href="${sinkUrl}/${name}.css"><p>raw</p>';
    document.body.append(f);
    await new Promise((r) => setTimeout(r, 1500));
    window.removeEventListener('message', on);
    f.remove();
    return ran;
  })()`;
  hits = [];
  const layers = {
    sandboxAndCsp: await evaluate(hf.session, RAW('', 'both')),
    cspOnly: await evaluate(hf.session, RAW('allow-scripts', 'csp')),
  };
  layers.hitsUnderTheCsp = hits.slice();
  await cdp.send('Page.setBypassCSP', { enabled: true }, hf.session);
  await evaluate(hf.session, 'location.reload(); 1').catch(() => {});
  await sleep(2000);
  layers.sandboxOnly = await evaluate(hf.session, RAW('', 'sandbox'));
  layers.controlNeither = await evaluate(hf.session, RAW('allow-scripts', 'control'));
  layers.controlHits = hits.length;
  await cdp.send('Page.setBypassCSP', { enabled: false }, hf.session);
  await evaluate(hf.session, 'location.reload(); 1').catch(() => {});
  await sleep(2000);
  check(
    'html-layers-hold-without-the-sanitizer',
    layers.sandboxAndCsp === 0 &&
      layers.cspOnly === 0 &&
      layers.sandboxOnly === 0 &&
      layers.controlNeither > 0 &&
      layers.hitsUnderTheCsp.length === 0 &&
      layers.controlHits > 0,
    layers,
  );

  await openFile('site/index.html', 'html');
  await sleep(1500);
  const site = await frameSession('html');
  const siteInfo = await evaluate(
    site.session,
    `(() => { const s = document.querySelector('#stage iframe').srcdoc; return { images: (s.match(/data:image\\/png;base64/g) || []).length, styles: (s.match(/<style/g) || []).length, remote: (s.match(/(src|href|srcset)\\s*=\\s*["']?[^"' >]*example\\.|url\\(\\s*["']?[^)"']*example\\./g) || []).length }; })()`,
  );
  const blocked = await page
    .locator('[data-html-blocked]')
    .getAttribute('data-html-blocked')
    .catch(() => null);
  check(
    'html-site-resources',
    siteInfo.images >= 2 && siteInfo.styles >= 1 && siteInfo.remote === 0 && blocked !== null,
    {
      ...siteInfo,
      blockedShown: blocked,
    },
  );
  if (shots) await page.screenshot({ path: join(shots, '04-html-site.png') });

  // ---- 5. The 3D page and its worker -------------------------------------------------------
  outbound.length = 0;
  frameUrls = [];
  hits = [];
  await openFile('models/parts.gltf', 'model');
  const noted = await page
    .locator('[data-tab-view$="|models/parts.gltf"] [data-model-notes]')
    .getAttribute('data-model-notes')
    .catch(() => null);
  const mf = await frameSession('model');
  const outsideUrls = frameUrls.filter((u) => !u.startsWith(`${VIEW}/model/`));
  const LISTEN = (scope) =>
    `${scope}.__v = []; ${scope}.addEventListener('securitypolicyviolation', (e) => ${scope}.__v.push(e.effectiveDirective + ' ' + String(e.blockedURI).slice(0, 60))); 1`;
  await evaluate(mf.session, LISTEN('document').replaceAll('document.__v', 'window.__v'));
  const mKey = await evaluate(mf.session, CAPTURE_KEY);
  const mFetch = await evaluate(mf.session, IPC_FETCH('app_info'));
  const mWorkers = await targets(`${VIEW}/model/assets/worker-`, 'worker');
  const mw = mWorkers.length > 0 ? await attach(mWorkers[mWorkers.length - 1].targetId) : null;
  let workerFetch = 'no worker';
  let workerSays = null;
  let workerViolations = [];
  if (mw) {
    await evaluate(mw, LISTEN('self'));
    workerFetch = await evaluate(
      mw,
      IPC_FETCH('app_info').replace('window.__probeKey', JSON.stringify(mKey.key ?? 'none')),
    );
    workerSays = await evaluate(
      mw,
      `(async () => {
        const out = {};
        try { new Function('return 1')(); out.newFunction = 'ran'; } catch (e) { out.newFunction = 'blocked: ' + e.name; }
        try { (0, eval)('1'); out.eval = 'ran'; } catch (e) { out.eval = 'blocked: ' + e.name; }
        try { await fetch('${sinkUrl}/worker.gif', { mode: 'no-cors' }); out.sink = 'fetched'; } catch (e) { out.sink = 'blocked: ' + e.name; }
        try { await fetch('http://monolith-fs.localhost/r/x/models/ring.glb'); out.fsRoot = 'fetched'; } catch (e) { out.fsRoot = 'blocked: ' + e.name; }
        out.blobWorker = await new Promise((r) => {
          try {
            const w = new Worker(URL.createObjectURL(new Blob(['postMessage(1)'], { type: 'text/javascript' })));
            w.onmessage = () => r('ran');
            w.onerror = () => r('blocked: error event');
            setTimeout(() => r('no answer in 2 s'), 2000);
          } catch (e) { r('blocked: ' + e.name); }
        });
        return out;
      })()`,
    );
    await sleep(300);
    workerViolations = await evaluate(mw, 'self.__v.slice()');
  }
  const pageSays = await evaluate(
    mf.session,
    `(async () => {
      const out = {};
      try { new Function('return 1')(); out.newFunction = 'ran'; } catch (e) { out.newFunction = 'blocked: ' + e.name; }
      out.image = await new Promise((r) => { const i = new Image(); i.onload = () => r('loaded'); i.onerror = () => r('blocked'); i.src = '${sinkUrl}/page.gif'; });
      out.blobImage = await new Promise((r) => { const i = new Image(); i.onload = () => r('loaded'); i.onerror = () => r('blocked'); i.src = URL.createObjectURL(new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'], { type: 'image/svg+xml' })); });
      await new Promise((r) => setTimeout(r, 300));
      return out;
    })()`,
  );
  const mv = await evaluate(mf.session, 'window.__v.slice()');
  check(
    'model-ipc-blocked',
    mFetch.startsWith('blocked') &&
      mv.some((v) => v.startsWith('connect-src http://ipc.localhost')) &&
      !mKey.answer.startsWith('resolved') &&
      workerFetch.startsWith('blocked') &&
      workerViolations.some((v) => v.startsWith('connect-src http://ipc.localhost')),
    { invoke: mKey.answer, page: mFetch, worker: workerFetch, violation: workerViolations[0] ?? null },
  );
  const modelCsp = await evaluate(
    mf.session,
    `fetch(${JSON.stringify(mWorkers[0]?.url ?? `${VIEW}/model/`)}, { method: 'HEAD' }).then((r) => r.headers.get('content-security-policy'))`,
  );
  check(
    'model-worker-policy',
    typeof modelCsp === 'string' &&
      modelCsp.includes("default-src 'none'") &&
      modelCsp.includes("img-src 'none'") &&
      !modelCsp.includes('blob:') &&
      !modelCsp.includes("'unsafe-eval'") &&
      !modelCsp.includes('ipc') &&
      workerSays?.newFunction.startsWith('blocked') &&
      workerSays.eval.startsWith('blocked') &&
      workerSays.fsRoot.startsWith('blocked') &&
      !workerSays.blobWorker.startsWith('ran') &&
      workerViolations.some((v) => v.startsWith('worker-src')) &&
      pageSays.newFunction.startsWith('blocked'),
    { csp: modelCsp, worker: workerSays, page: pageSays },
  );
  check(
    'model-no-network',
    noted === '2' &&
      outsideUrls.length === 0 &&
      outbound.length === 0 &&
      workerSays?.sink.startsWith('blocked') &&
      pageSays.image === 'blocked' &&
      pageSays.blobImage === 'blocked' &&
      hits.length === 0,
    { notUsed: noted, outsideTheFolder: outsideUrls, outbound: outbound.slice(), sinkHits: hits.slice() },
  );
  if (shots) {
    await page.locator('[data-model-notes]').first().click();
    await sleep(600);
    await page.screenshot({ path: join(shots, '05-model-notes.png') });
  }
  await page.evaluate(() => {
    const g = (window.__gap = { max: 0, last: performance.now(), on: true });
    const step = (t) => {
      g.max = Math.max(g.max, t - g.last);
      g.last = t;
      if (g.on) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const t0 = Date.now();
  await openFile('models/overdraw.glb', 'model');
  const opened = Date.now() - t0;
  const gap = await page.evaluate(() => {
    window.__gap.on = false;
    return Math.round(window.__gap.max);
  });
  const of = await frameSession('model');
  const answered = Date.now();
  await evaluate(of.session, '1');
  check(
    'model-hostile-stays-responsive',
    gap < 250 && Date.now() - answered < 500,
    { what: '1,000 full-size transparent layers, each drawn 1,000 times', openedMs: opened, slowestWindowFrameMs: gap },
  );
  await openFile('models/ring.glb', 'model');
  if (shots) await page.screenshot({ path: join(shots, '06-model.png') });

  // ---- 6. Over 64 MiB: the capability URL ------------------------------------------------
  capabilityRequests = 0;
  await openFile('docs/large.pdf', 'pdf');
  const streamed = await page.locator('[data-tab-view$="|docs/large.pdf"] footer').innerText();
  check('capability-url-streams', /Read in parts/u.test(streamed) && capabilityRequests > 0, {
    footer: streamed.replace(/\s+/gu, ' ').slice(0, 80),
    capabilityRequests,
  });
} finally {
  // Leave the app as it was: a reload drops every frame and the CSP bypass.
  await page.reload().catch(() => {});
}

// ---- record ---------------------------------------------------------------------------

const lock = readFileSync(join(root, 'Cargo.lock'), 'utf8').replace(/\r\n/gu, '\n');
const locked = (name) => new RegExp(`name = "${name}"\\nversion = "([^"]+)"`, 'u').exec(lock)?.[1] ?? null;
const record = {
  note: 'Written by scripts/frame-probe.mjs (W4-01); viewproto/tests.rs checks it against Cargo.lock.',
  app: page.url().startsWith('http://tauri.localhost/')
    ? 'embedded assets, the shipped CSP'
    : 'dev server',
  ranAt: new Date().toISOString().slice(0, 10),
  stack: Object.fromEntries(['tauri', 'tauri-runtime-wry', 'wry', 'webview2-com'].map((n) => [n, locked(n)])),
  // The runtime's own version (the user agent's is reduced to 158.0.0.0).
  webview2: version.Browser,
  checks,
};
const failed = checks.filter((c) => !c.pass);
if (!args.includes('--no-record')) {
  writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`frame-probe: wrote ${RECORD.slice(root.length + 1).replaceAll('\\', '/')}`);
}
console.log(`frame-probe: ${checks.length - failed.length} of ${checks.length} passed`);
server.close();
await browser.close().catch(() => {});
process.exit(failed.length > 0 ? 1 : 0);
