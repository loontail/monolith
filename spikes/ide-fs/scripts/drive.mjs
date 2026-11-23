// Drives the spike over CDP: starts ide-fs.exe with IDEFS_CDP_PORT (default 9339, never
// 9222), runs the S-IDE-1 checks and the CodeMirror bench, writes one JSON file under
// <scratch>\out\, then quits the app. Usage: node scripts/drive.mjs [step ...]
// Steps: info prepare fs other frames nav oopif transfer busy proto cm (default: all).
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PORT = process.env.IDEFS_CDP_PORT || '9339';
if (['1420', '1421', '9222'].includes(PORT)) throw new Error(`port ${PORT} belongs to the user's app`);
const scratch = process.env.IDEFS_SCRATCH || join(process.env.LOCALAPPDATA, 'Dardanus-dev', 'scratch', 'w2-14');
const outDir = join(scratch, 'out');
mkdirSync(outDir, { recursive: true });
const exe = resolve('src-tauri/target/debug/ide-fs.exe');
// eval (IDEFS_EVAL) and cmpage are for debugging.
const ALL = ['info', 'prepare', 'fs', 'other', 'frames', 'nav', 'oopif', 'transfer', 'busy', 'proto', 'cm'];
const steps = process.argv.length > 2 ? process.argv.slice(2) : ALL;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    this.ready = new Promise((r, j) => { this.ws.onopen = r; this.ws.onerror = j; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: ok, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} ${msg.error.data || ''}`));
        else ok(msg.result);
      } else for (const l of this.listeners) l(msg);
    };
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((ok, reject) => this.pending.set(id, { resolve: ok, reject }));
  }
}

const log = createWriteStream(join(outDir, 'app.log'));
const child = spawn(exe, [], { env: { ...process.env, IDEFS_CDP_PORT: PORT, IDEFS_ON_TOP: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.pipe(log);
child.stderr.pipe(log);
say(`started ide-fs.exe pid ${child.pid}, CDP 127.0.0.1:${PORT}`);

let version = null;
for (let i = 0; i < 100 && !version; i++) {
  await sleep(300);
  version = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json(), () => null);
}
if (!version) { child.kill(); throw new Error('CDP did not come up'); }
const cdp = new Cdp(version.webSocketDebuggerUrl);
await cdp.ready;
const findPage = async () => (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.startsWith('http://tauri.localhost/'));
let page = null;
for (let i = 0; i < 50 && !page; i++) { page = await findPage(); if (!page) await sleep(200); }
const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
await cdp.send('Runtime.enable', {}, sessionId);
await cdp.send('Page.enable', {}, sessionId);
await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
const consoleLines = [];
cdp.listeners.push((m) => {
  if (m.method === 'Runtime.consoleAPICalled' && m.sessionId === sessionId) consoleLines.push(m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300));
});

async function evaluate(expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
}
async function waitFor(expr, ms = 20000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* page loading */ }
    await sleep(200);
  }
  throw new Error(`timeout: ${expr}`);
}
async function navigate(path, ready) {
  await cdp.send('Page.navigate', { url: `http://tauri.localhost/${path}` }, sessionId);
  await sleep(500);
  await waitFor(ready);
}
async function typeKeys(n, gapMs) {
  for (let i = 0; i < n; i++) {
    const ch = 'abcdefghij'[i % 10];
    const vk = ch.toUpperCase().charCodeAt(0);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, code: `Key${ch.toUpperCase()}`, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }, sessionId);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }, sessionId);
    await sleep(gapMs);
  }
}
const procSummary = (p) => {
  const types = {};
  for (const x of p.processInfo) types[x.type] = (types[x.type] || 0) + 1;
  return types;
};

const results = { startedAt: new Date().toISOString(), port: PORT, browser: version.Browser, protocol: version['Protocol-Version'], userAgent: version['User-Agent'] };
await waitFor("typeof window.spike === 'object'");
try {
  for (const step of steps) {
    say(`step ${step}`);
    if (step === 'info') results.info = await evaluate('spike.info()');
    else if (step === 'eval') { results.eval = await evaluate(process.env.IDEFS_EVAL); console.log(JSON.stringify(results.eval, null, 1)); }
    else if (step === 'cmreload') {
      await navigate('cm.html', "typeof window.cm === 'object'");
      results.cmReload = { lang: await evaluate('cm.reloadTest({ lang: true })'), plain: await evaluate('cm.reloadTest({ lang: false })') };
      if (process.env.IDEFS_WORST === '1') results.cmReloadWorst = await evaluate('cm.reloadTest({ lang: true, worstDefaults: true })');
      await navigate('index.html', "typeof window.spike === 'object'");
    } else if (step === 'cmpage') await navigate('cm.html', "typeof window.cm === 'object'");
    else if (step === 'prepare') results.prepare = await evaluate('spike.prepareFiles()');
    else if (step === 'fs') results.fs = await evaluate('spike.fsTests()');
    else if (step === 'other') results.other = await evaluate('spike.otherWindowTest()');
    else if (step === 'frames') results.frames = await evaluate('spike.frameTests()');
    else if (step === 'nav') results.nav = await evaluate('spike.navTests()');
    else if (step === 'oopif') {
      const p0 = await cdp.send('SystemInfo.getProcessInfo');
      const attached = [];
      const onAttach = (m) => { if (m.method === 'Target.attachedToTarget') attached.push({ type: m.params.targetInfo.type, url: m.params.targetInfo.url.replace(/tok=[0-9a-f]+/, 'tok=<tok>') }); };
      cdp.listeners.push(onAttach);
      await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
      const frames = await evaluate('spike.keepFrames()');
      await sleep(1500);
      const t1 = (await cdp.send('Target.getTargets')).targetInfos;
      const p1 = await cdp.send('SystemInfo.getProcessInfo');
      const frameTree = await cdp.send('Page.getFrameTree', {}, sessionId);
      await evaluate('spike.dropFrames()');
      await sleep(1500);
      const p2 = await cdp.send('SystemInfo.getProcessInfo');
      await cdp.send('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }, sessionId);
      results.oopif = {
        framesInPage: frames,
        iframeTargets: t1.filter((t) => t.type === 'iframe').map((t) => ({ url: t.url.replace(/tok=[0-9a-f]+/, 'tok=<tok>'), attached: t.attached })),
        autoAttachedFromPageSession: attached,
        framesInMainFrameTree: (frameTree.frameTree.childFrames || []).map((f) => f.frame.url.replace(/tok=[0-9a-f]+/, 'tok=<tok>')),
        processTypesBefore: procSummary(p0),
        processTypesWithFrames: procSummary(p1),
        processTypesAfterRemoval: procSummary(p2),
      };
    } else if (step === 'transfer') {
      results.transfer = { view: await evaluate('spike.transferTest("view")'), view2: await evaluate('spike.transferTest("view2", 100, 1)') };
    } else if (step === 'busy') {
      results.busy = { view: await evaluate('spike.busyTest("view")'), view2: await evaluate('spike.busyTest("view2")'), opaque: await evaluate('spike.busyTest("opaque")') };
    } else if (step === 'proto') {
      await cdp.send('Page.setBypassCSP', { enabled: true }, sessionId);
      await navigate('index.html', "typeof window.spike === 'object'");
      results.proto = await evaluate(`(async () => {
        const { rootToken } = await spike.info();
        await window.__TAURI_INTERNALS__.invoke('req_log', { clear: true });
        const u = 'http://dardanus-fs.localhost/r/' + rootToken + '/big.mp4';
        const p = 'http://dardanus-fs.localhost/r/' + rootToken + '/test.png';
        const go = async (n, name, url, init) => {
          const sep = url.includes('?') ? '&' : '?';
          try { const r = await fetch(url + sep + 'case=' + n, { cache: 'no-store', ...init }); const b = init?.method === 'HEAD' ? 0 : (await r.arrayBuffer()).byteLength; return { n, name, js: { status: r.status, len: r.headers.get('content-length'), bodyBytes: b } }; }
          catch (e) { return { n, name, js: 'failed: ' + e.message }; }
        };
        const etag = '"x"';
        const rows = [];
        rows.push(await go(1, 'HEAD (Content-Length, empty body)', u, { method: 'HEAD' }));
        rows.push(await go(2, 'HEAD without Content-Length', u + '?nolen=1', { method: 'HEAD' }));
        rows.push(await go(12, 'HEAD png (Content-Length, empty body)', p, { method: 'HEAD' }));
        rows.push(await go(13, 'HEAD png without Content-Length', p + '?nolen=1', { method: 'HEAD' }));
        rows.push(await go(3, 'Range bytes=0-99', u, { headers: { Range: 'bytes=0-99' } }));
        rows.push(await go(4, 'Range bytes=-100', u, { headers: { Range: 'bytes=-100' } }));
        rows.push(await go(5, 'Range bytes=0-', u, { headers: { Range: 'bytes=0-' } }));
        rows.push(await go(6, 'Range past end', u, { headers: { Range: 'bytes=999999999999-' } }));
        rows.push(await go(7, 'Range two parts', u, { headers: { Range: 'bytes=0-1,5-6' } }));
        rows.push(await go(8, 'GET whole mp4 (over the cap)', u));
        rows.push(await go(9, 'POST', p, { method: 'POST', body: 'x' }));
        rows.push(await go(10, 'preflighted GET (X-Test header)', p, { headers: { 'X-Test': '1' } }));
        rows.push(await go(11, 'GET png', p));
        await new Promise((r) => setTimeout(r, 300));
        const log = await window.__TAURI_INTERNALS__.invoke('req_log', { clear: false });
        for (const row of rows) row.rust = log.filter((e) => e.path.includes('case=' + row.n + '')).filter((e) => e.path.match(new RegExp('case=' + row.n + '($|&)'))).map((e) => e.method + ' ' + e.status + ' ' + e.bytes + 'B' + (e.range ? ' ' + e.range : ''));
        return rows;
      })()`);
      await cdp.send('Page.setBypassCSP', { enabled: false }, sessionId);
      await navigate('index.html', "typeof window.spike === 'object'");
    } else if (step === 'cm') {
      await navigate('cm.html', "typeof window.cm === 'object'");
      // IDEFS_CM_SCEN (JSON) replaces the scenario list, e.g. [["code20m",{"lang":true},["middle"]]].
      const scen = process.env.IDEFS_CM_SCEN ? JSON.parse(process.env.IDEFS_CM_SCEN) : [
        ['code50k', { lang: true }, ['middle', 'end']],
        ['code50k', { lang: false }, ['middle']],
        ['line1m', { lang: true }, ['lineMiddle', 'end']],
        ['line1m', { lang: false }, ['lineMiddle']],
        ['line1m', { lang: false, wrap: true }, ['lineMiddle']],
        ['code20m', { lang: false }, ['middle']],
      ];
      results.cm = [];
      results.cmDocs = await evaluate('cm.pregen()');
      const privMb = (mem) => mem.reduce((a, p) => a + p.privateBytes, 0) / 1048576;
      for (const [kind, opts, wheres] of scen) {
        say(`cm ${kind} ${JSON.stringify(opts)}`);
        await evaluate('window.gc ? gc() : 0');
        const before = await evaluate('cm.procMem()');
        const r = { open: await evaluate(`cm.open(${JSON.stringify(kind)}, ${JSON.stringify(opts)})`) };
        const mem = await evaluate('cm.procMem()');
        r.styledOverflowX = await evaluate('cm.styled()');
        r.processPrivateMb = +privMb(mem).toFixed(0);
        r.openPrivateDeltaMb = +(privMb(mem) - privMb(before)).toFixed(0);
        r.typing = [];
        for (const w of wheres) {
          await evaluate(`cm.typingPrep(${JSON.stringify(w)})`);
          await typeKeys(60, 40);
          await sleep(300);
          r.typing.push({ where: w, cdpKeys: await evaluate('cm.typingStats()'), synthetic: await evaluate(`cm.syntheticTyping(${JSON.stringify(w)}, 60)`) });
        }
        r.scroll = await evaluate('cm.scrollTest()');
        if (kind.startsWith('line') && !opts.wrap) r.scrollHorizontal = await evaluate('cm.scrollTest({ horizontal: true, px: 400 })');
        if (!kind.startsWith('line')) r.jumps = await evaluate('cm.jumpTest()');
        results.cm.push(r);
      }
      say('cm reload');
      if (!process.env.IDEFS_CM_SCEN) results.cmReload = { lang: await evaluate('cm.reloadTest({ lang: true })'), plain: await evaluate('cm.reloadTest({ lang: false })') };
      if (process.env.IDEFS_WORST === '1') results.cmReloadWorst = await evaluate('cm.reloadTest({ lang: true, worstDefaults: true })');
      await navigate('index.html', "typeof window.spike === 'object'");
    }
  }
} catch (e) {
  results.error = String(e.stack || e);
  say(`error: ${e.message}`);
} finally {
  results.console = consoleLines.slice(-50);
  results.finishedAt = new Date().toISOString();
  const file = join(outDir, `drive-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(results, null, 1));
  say(`wrote ${file}`);
  try { await evaluate("window.__TAURI_INTERNALS__.invoke('quit')"); } catch { /* exiting */ }
  await sleep(1500);
  if (child.exitCode === null) child.kill();
  process.exit(results.error ? 1 : 0);
}
