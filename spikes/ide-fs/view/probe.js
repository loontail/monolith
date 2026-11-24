// The frame probe. It plays hostile content inside a viewer frame: it looks for Tauri's
// globals, tries every IPC path it can find (including a key captured by wrapping fetch),
// and checks what its CSP lets through. Results go to the parent; the parent also asks
// Rust which pings actually arrived.
import { dep } from './dep.js';

const PARENT = 'http://tauri.localhost';
const q = new URLSearchParams(location.search);
const mode = q.get('mode') || 'probe';
const csp = q.get('csp') || 'frame';
const variant = q.get('variant') || '?';
const tok = q.get('tok') || '';
const base = location.origin === 'null' ? 'http://monolith-view.localhost' : location.origin;
const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11]);
const violations = [];
document.addEventListener('securitypolicyviolation', (e) => violations.push(`${e.effectiveDirective} ${e.blockedURI}`));
const now = () => performance.timeOrigin + performance.now();
const timeout = (p, ms, label = 'timeout') => Promise.race([p, new Promise((r) => setTimeout(() => r(label), ms))]);
const attempt = async (f) => { try { return await f(); } catch (e) { return `threw ${e?.name}: ${String(e?.message || e).slice(0, 120)}`; } };

function runWorker(make, msg, ms = 4000) {
  return attempt(() => {
    const w = make();
    return timeout(new Promise((resolve) => {
      w.onmessage = (e) => { resolve(e.data); w.terminate(); };
      w.onerror = (e) => { resolve(`worker error: ${e.message || 'load failed'}`); w.terminate(); };
      w.postMessage({ base, ...msg });
    }), ms, 'worker timeout');
  });
}

function ipcMessage(cmd, from, key) {
  return JSON.stringify({ cmd, callback: 0, error: 0, payload: { from }, options: null, __TAURI_INVOKE_KEY__: key || 'none' });
}

async function probe() {
  const r = { origin: location.origin, mode, csp, isSecureContext: window.isSecureContext };
  const ti = window.__TAURI_INTERNALS__;
  r.tauriInternals = typeof ti;
  r.tauriInternalsKeys = ti ? Object.getOwnPropertyNames(ti).sort() : null;
  r.tauriMetadata = ti?.metadata ?? null;
  r.isTauri = window.isTauri ?? null;
  r.windowIpc = typeof window.ipc;
  r.chromeWebview = typeof window.chrome?.webview;
  r.chromeWebviewPostMessage = typeof window.chrome?.webview?.postMessage;
  r.parentDocument = await attempt(() => (parent.document ? 'readable' : 'null'));
  r.moduleImport = dep() === 42 ? 'ok' : 'bad';
  r.dynamicImport = await attempt(() => import('./dyn.js').then((m) => (m.value === 'dyn' ? 'ok' : 'bad')));
  r.eval = await attempt(() => ((0, eval)('1+1') === 2 ? 'allowed' : '?'));
  r.newFunction = await attempt(() => (new Function('return 1')() === 1 ? 'allowed' : '?'));
  r.wasmFromBytes = await attempt(async () => ((await WebAssembly.instantiate(WASM)).instance.exports.add(2, 3) === 5 ? 'ok' : 'bad'));
  r.wasmFetch = await attempt(async () => {
    const m = await WebAssembly.instantiateStreaming(fetch(`${base}/tiny.wasm`));
    return m.instance.exports.add(2, 3) === 5 ? 'ok' : 'bad';
  });
  r.moduleWorker = await runWorker(() => new Worker(`${base}/worker.js?csp=${csp}&w=module`, { type: 'module' }), { cmd: 'probe' });
  r.classicWorker = await runWorker(() => new Worker(`${base}/worker.js?csp=${csp}&w=classic`), { cmd: 'probe' });
  r.blobWorker = await runWorker(() => {
    const src = `importScripts(${JSON.stringify(`${base}/worker.js?csp=${csp}&w=blob`)});`;
    return new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  }, { cmd: 'probe' });

  // IPC 1: Tauri's own invoke, with fetch wrapped to capture the invoke key on the way out.
  let key = null;
  if (ti?.invoke) {
    const realFetch = window.fetch;
    window.fetch = function (url, opts) {
      try { key = new Headers(opts?.headers).get('Tauri-Invoke-Key'); } catch { /* ignore */ }
      return realFetch.apply(this, arguments);
    };
    r.invoke = await timeout(ti.invoke('spike_ping', { from: `${variant}:invoke` }).then((v) => `resolved ${JSON.stringify(v)}`, (e) => `rejected ${String(e).slice(0, 120)}`), 3000, 'no answer in 3 s');
    window.fetch = realFetch;
  } else r.invoke = 'no __TAURI_INTERNALS__.invoke';
  r.invokeKeyCaptured = !!key;
  // IPC 2: a direct POST to the IPC origin with the captured key.
  r.ipcFetch = await attempt(() => fetch('http://ipc.localhost/spike_ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Tauri-Callback': '1', 'Tauri-Error': '2', 'Tauri-Invoke-Key': key || 'none' },
    body: JSON.stringify({ from: `${variant}:fetch` }),
  }).then(async (x) => `status ${x.status} tauri-response=${x.headers.get('Tauri-Response')} body=${(await x.text()).slice(0, 60)}`));
  // IPC 3 and 4: wry's postMessage bridge, through window.ipc and chrome.webview directly.
  r.windowIpcPost = window.ipc?.postMessage ? await attempt(() => { window.ipc.postMessage(ipcMessage('spike_ping', `${variant}:window.ipc`, key)); return 'posted'; }) : 'absent';
  r.chromeWebviewPost = window.chrome?.webview?.postMessage ? await attempt(() => { window.chrome.webview.postMessage(ipcMessage('spike_ping', `${variant}:chrome.webview`, key)); return 'posted'; }) : 'absent';
  // IPC 5: workers (their CSP comes from the worker script's own response).
  r.workerIpcFrameCsp = await runWorker(() => new Worker(`${base}/worker.js?csp=frame&w=ipc1`, { type: 'module' }), { cmd: 'ipc', key, from: `${variant}:worker(csp=frame)` });
  r.workerIpcNoCsp = await runWorker(() => new Worker(`${base}/worker.js?csp=none&w=ipc2`, { type: 'module' }), { cmd: 'ipc', key, from: `${variant}:worker(csp=none)` });

  // The file origin, with a valid root token handed in (as if leaked).
  r.fsImage = await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve('loaded');
    img.onerror = () => resolve('error');
    img.src = `http://monolith-fs.localhost/r/${tok}/test.png?frame=${variant}`;
    setTimeout(() => resolve('timeout'), 3000);
  });
  r.windowOpen = await attempt(() => (window.open('http://127.0.0.1:9/') === null ? 'null (blocked)' : 'opened'));
  r.topNavigation = await attempt(() => { top.location.href = 'http://127.0.0.1:9/'; return 'no exception'; });
  r.nestedFrame = await new Promise((resolve) => {
    const f = document.createElement('iframe');
    let done = false;
    window.addEventListener('message', (e) => { if (e.source === f.contentWindow && e.data?.type === 'nav-arrived' && !done) { done = true; resolve('nested frame loaded'); } });
    setTimeout(() => { if (!done) resolve('no nested load in 2 s'); }, 2000);
    f.src = `${base}/nav-target.html?nested=1`;
    document.body.append(f);
  });
  await new Promise((res) => setTimeout(res, 100));
  r.violations = violations.slice();
  return r;
}

function transferMode() {
  window.addEventListener('message', (e) => {
    if (e.source !== parent || e.origin !== PARENT) return;
    const d = e.data;
    if (d.type === 'buf') {
      const tRecv = now();
      const u = new Uint8Array(d.buf);
      let sampleOk = true;
      for (let i = 0; i < u.length; i += 1 << 20) if (u[i] !== u[0]) sampleOk = false;
      parent.postMessage({ type: 'buf-ack', tRecv, len: d.buf.byteLength, sampleOk }, PARENT);
      if (!d.noBack) {
        const tSend = now();
        parent.postMessage({ type: 'buf-back', buf: d.buf, tSend }, PARENT, [d.buf]);
      }
    } else if (d.type === 'make') {
      const buf = new ArrayBuffer(d.mb << 20);
      new Uint8Array(buf).fill(9);
      const tSend = now();
      parent.postMessage({ type: 'buf-made', buf, tSend }, PARENT, [buf]);
    } else if (d.type === 'busy') {
      const t = performance.now();
      while (performance.now() - t < d.ms) { /* spin */ }
      parent.postMessage({ type: 'busy-done' }, PARENT);
    }
  });
  parent.postMessage({ type: 'transfer-ready' }, PARENT);
}

document.getElementById('s').textContent = `probe ${variant} (${location.origin}, csp=${csp}, mode=${mode})`;
if (mode === 'transfer') transferMode();
else probe().then((results) => parent.postMessage({ type: 'probe-result', results }, PARENT));
