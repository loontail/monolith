// S-IDE-1 harness in the main webview (app origin, the product CSP from tauri.conf.json).
// Every check is a function on window.spike, so scripts/drive.mjs can run it over CDP and
// a human can run it from the buttons. Results are observations: request logs from Rust,
// pings that reached Rust, events seen here.
import { Muxer, StreamTarget } from 'mp4-muxer';

const invoke = (cmd, args, opts) => window.__TAURI_INTERNALS__.invoke(cmd, args, opts);
const FS = 'http://monolith-fs.localhost';
const VIEW = 'http://monolith-view.localhost';
const VIEW2 = 'http://monolith-view2.localhost';
const stage = document.getElementById('stage');
const out = document.getElementById('log');
const log = (...a) => { out.textContent += a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n'; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();
const epochNow = () => performance.timeOrigin + performance.now();
let INFO = null;
const tok = () => INFO.rootToken;
// Rust shortens 32-hex tokens in its log to their first four digits plus "..".
const TOK_RE = /\/r\/[0-9a-f]{4}\.\./;

// Violations of the main page's own CSP (frame-src among them) are collected here.
const mainViolations = [];
document.addEventListener('securitypolicyviolation', (e) => {
  mainViolations.push({ t: now(), directive: e.effectiveDirective, blocked: e.blockedURI, source: e.sourceFile || null });
});

function once(target, ev, ms = 15000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${ev}`)), ms);
    target.addEventListener(ev, (e) => { clearTimeout(t); resolve(e); }, { once: true });
  });
}

function waitMessage(pred, ms = 15000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { window.removeEventListener('message', h); reject(new Error('timeout waiting for message')); }, ms);
    function h(e) {
      if (pred(e)) { clearTimeout(t); window.removeEventListener('message', h); resolve(e); }
    }
    window.addEventListener('message', h);
  });
}

async function info() {
  INFO = await invoke('info');
  INFO.ua = navigator.userAgent;
  try {
    INFO.uaFull = (await navigator.userAgentData.getHighEntropyValues(['fullVersionList'])).fullVersionList;
  } catch { INFO.uaFull = null; }
  return INFO;
}

// ---------------------------------------------------------------------------------------
// Test files: a PNG with known colours, a filler over the 32 MiB whole-body cap, and a big
// H.264 MP4 encoded here with WebCodecs and muxed by mp4-muxer (moov at the end, so the
// player must Range-read the tail first). Each frame carries its index as 16 blocks.

async function writeFile(name, bytes, offset = 0, truncate = false) {
  await invoke('write_chunk', bytes, { headers: { 'x-name': name, 'x-offset': String(offset), 'x-truncate': truncate ? '1' : '0' } });
}

async function makePng() {
  const c = new OffscreenCanvas(256, 256);
  const g = c.getContext('2d');
  const q = [['#ff0000', 0, 0], ['#00ff00', 128, 0], ['#0000ff', 0, 128], ['#0a141e', 128, 128]];
  for (const [col, x, y] of q) { g.fillStyle = col; g.fillRect(x, y, 128, 128); }
  const blob = await c.convertToBlob({ type: 'image/png' });
  await writeFile('test.png', new Uint8Array(await blob.arrayBuffer()), 0, true);
}

const BLOCK = { x0: 40, y0: 24, step: 64, size: 48 };
function drawIndex(g, i) {
  g.fillStyle = '#808080';
  g.fillRect(BLOCK.x0 - 8, BLOCK.y0 - 8, 16 * BLOCK.step + 8, BLOCK.size + 16);
  for (let b = 0; b < 16; b++) {
    g.fillStyle = (i >> b) & 1 ? '#ffffff' : '#000000';
    g.fillRect(BLOCK.x0 + b * BLOCK.step, BLOCK.y0, BLOCK.size, BLOCK.size);
  }
}
function readIndex(g) {
  let v = 0;
  for (let b = 0; b < 16; b++) {
    const p = g.getImageData(BLOCK.x0 + b * BLOCK.step + BLOCK.size / 2, BLOCK.y0 + BLOCK.size / 2, 1, 1).data;
    if (p[0] > 128) v |= 1 << b;
  }
  return v;
}

async function makeVideo({ name = 'big.mp4', seconds = 120, fps = 30, w = 1280, h = 720, bitrate = 24_000_000 } = {}) {
  const t0 = now();
  let cfg = null;
  for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42002a']) {
    for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
      const c = { codec, width: w, height: h, bitrate, framerate: fps, hardwareAcceleration, bitrateMode: 'constant', avc: { format: 'avc' } };
      const s = await VideoEncoder.isConfigSupported(c).catch(() => ({ supported: false }));
      if (s.supported) { cfg = c; break; }
    }
    if (cfg) break;
  }
  if (!cfg) throw new Error('no H.264 encoder');
  let writes = Promise.resolve();
  let pending = 0;
  let first = true;
  let written = 0;
  const target = new StreamTarget({
    chunked: true,
    chunkSize: 8 << 20,
    onData: (data, position) => {
      const copy = data.slice();
      const trunc = first;
      first = false;
      pending++;
      writes = writes.then(() => writeFile(name, copy, position, trunc)).then(() => { pending--; written += copy.length; });
    },
  });
  const muxer = new Muxer({ target, video: { codec: 'avc', width: w, height: h, frameRate: fps }, fastStart: false, firstTimestampBehavior: 'offset' });
  let encErr = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { encErr = e; } });
  enc.configure(cfg);
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d', { willReadFrequently: false });
  const noiseH = 200;
  const noise = new ImageData(w, noiseH);
  for (let i = 0; i < noise.data.length; i++) noise.data[i] = (i & 3) === 3 ? 255 : (Math.random() * 256) | 0;
  const total = seconds * fps;
  for (let i = 0; i < total; i++) {
    if (encErr) throw encErr;
    g.fillStyle = `hsl(${(i * 3) % 360} 40% 30%)`;
    g.fillRect(0, 0, w, h);
    const sx = (i * 97) % w;
    g.putImageData(noise, -sx, h - noiseH);
    g.putImageData(noise, w - sx, h - noiseH);
    g.fillStyle = '#ffffff';
    g.font = 'bold 120px sans-serif';
    g.fillText(`t=${(i / fps).toFixed(2)}s`, 60, 330);
    drawIndex(g, i);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
    enc.encode(frame, { keyFrame: i % (fps * 2) === 0 });
    frame.close();
    if (enc.encodeQueueSize > 20) await once(enc, 'dequeue', 30000);
    while (pending > 6) await sleep(5);
    if (i % 300 === 0) log(`encode ${i}/${total}`);
  }
  await enc.flush();
  muxer.finalize();
  await writes;
  return { name, codec: cfg.codec, hardwareAcceleration: cfg.hardwareAcceleration, seconds, fps, w, h, bitrate, bytes: written, ms: now() - t0 };
}

async function prepareFiles({ force = false } = {}) {
  await info();
  const have = Object.fromEntries(INFO.files.map((f) => [f.name, f.size]));
  const res = {};
  if (force || !have['test.png']) { await makePng(); res.png = 'made'; } else res.png = 'cached';
  res.filler = await invoke('make_filler', { name: 'filler40.bin', mb: 40 });
  if (force || !(have['big.mp4'] > 100 << 20)) res.video = await makeVideo();
  else res.video = { cached: have['big.mp4'] };
  await info();
  return res;
}

// ---------------------------------------------------------------------------------------
// monolith-fs checks.

function loadImg(url, crossOrigin) {
  return new Promise((resolve) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    const t0 = now();
    img.onload = () => resolve({ ok: true, img, ms: now() - t0 });
    img.onerror = () => resolve({ ok: false, img, ms: now() - t0 });
    img.src = url;
  });
}

async function logFor(substr) {
  const l = await invoke('req_log', { clear: false });
  return l.filter((e) => e.path.includes(substr));
}

async function videoTest() {
  await invoke('req_log', { clear: true });
  const v = document.createElement('video');
  v.muted = true;
  v.crossOrigin = 'anonymous';
  v.preload = 'metadata';
  v.width = 400;
  stage.append(v);
  const t0 = now();
  v.src = `${FS}/r/${tok()}/big.mp4`;
  await once(v, 'loadedmetadata', 30000);
  const tMeta = now() - t0;
  if (v.readyState < 2) await once(v, 'loadeddata', 30000);
  const tData = now() - t0;
  const c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  const g = c.getContext('2d', { willReadFrequently: true });
  const fps = 30;
  const seeks = [];
  for (const f of [0.5, 0.1, 0.9, 0.3, 0.75, 0.999]) {
    const target = +(v.duration * f).toFixed(3);
    const s0 = now();
    v.currentTime = target;
    await once(v, 'seeked', 30000);
    const ms = now() - s0;
    let index = null;
    let corsOk = true;
    try { g.drawImage(v, 0, 0); index = readIndex(g); } catch (e) { corsOk = `${e.name}: ${e.message}`; }
    seeks.push({ target, currentTime: v.currentTime, ms: +ms.toFixed(1), frameIndex: index, expected: Math.floor(target * fps + 1e-6), corsOk });
  }
  v.currentTime = 10;
  await once(v, 'seeked', 30000);
  const p0 = v.currentTime;
  await v.play();
  await sleep(2000);
  v.pause();
  const played = v.currentTime - p0;
  await sleep(300);
  const entries = (await invoke('req_log', { clear: false })).filter((e) => e.proto === 'fs' && e.path.includes('big.mp4'));
  const size = INFO.files.find((f) => f.name === 'big.mp4')?.size;
  const statuses = {};
  for (const e of entries) statuses[e.status] = (statuses[e.status] || 0) + 1;
  const res = {
    size,
    duration: v.duration,
    loadedMetadataMs: +tMeta.toFixed(1),
    loadedDataMs: +tData.toFixed(1),
    seeks,
    playedSecondsIn2s: +played.toFixed(2),
    requests: entries.length,
    statuses,
    maxPartBytes: Math.max(0, ...entries.map((e) => e.bytes)),
    bytesServed: entries.reduce((a, e) => a + e.bytes, 0),
    firstRanges: entries.slice(0, 4).map((e) => e.range),
    sampleRequest: entries[0] ? { origin: entries[0].origin, dest: entries[0].dest, label: entries[0].label } : null,
    handlerMsMax: Math.max(0, ...entries.map((e) => e.handlerMs)),
  };
  v.remove();
  return res;
}

function pixel2d(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  try {
    const p = g.getImageData(10, 10, 1, 1).data;
    return { ok: true, rgba: Array.from(p) };
  } catch (e) { return { ok: false, error: `${e.name}: ${e.message}` }; }
}

function pixelGl(img) {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) return { ok: false, error: 'no WebGL context' };
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  try {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  } catch (e) { return { ok: false, error: `${e.name}: ${e.message}` }; }
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const p = new Uint8Array(4);
  gl.readPixels(200, 10, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p);
  return { ok: true, rgba: Array.from(p), glError: gl.getError(), webgl2: gl instanceof WebGL2RenderingContext };
}

async function corsTest() {
  const out = {};
  const cases = [
    ['crossorigin + ACAO', `${FS}/r/${tok()}/test.png?case=cors`, 'anonymous'],
    ['crossorigin, no ACAO (control)', `${FS}/r/${tok()}/test.png?case=nocors&nocors=1`, 'anonymous'],
    ['no crossorigin attribute (control)', `${FS}/r/${tok()}/test.png?case=plain`, null],
  ];
  for (const [name, url, co] of cases) {
    const r = await loadImg(url, co);
    out[name] = { loaded: r.ok, canvas2d: r.ok ? pixel2d(r.img) : null, webgl: r.ok ? pixelGl(r.img) : null };
  }
  const l = await logFor('test.png?case=');
  out.log = l.map((e) => ({ path: e.path.replace(TOK_RE, '/r/<tok>'), status: e.status, origin: e.origin, dest: e.dest }));
  return out;
}

async function tokenTest() {
  const cap = await invoke('mint_cap', { name: 'test.png' });
  const bad = '0123456789abcdef0123456789abcdef';
  const cases = [
    ['root token, file', `${FS}/r/${tok()}/test.png?t=1`, true],
    ['wrong root token', `${FS}/r/${bad}/test.png?t=2`, false],
    ['garbage token', `${FS}/r/abc/test.png?t=3`, false],
    ['capability URL', `${FS}/c/${cap}?t=4`, true],
    ['traversal %2F', `${FS}/r/${tok()}/..%2F..%2Fout%2Fx.json?t=5`, false],
    ['traversal %2e%2e', `${FS}/r/${tok()}/%2e%2e/files/test.png?t=6`, false],
    ['missing file', `${FS}/r/${tok()}/nope.png?t=7`, false],
    ['whole body over 32 MiB', `${FS}/r/${tok()}/filler40.bin?t=8`, false],
  ];
  const res = [];
  for (const [name, url, expect] of cases) {
    const r = await loadImg(url, 'anonymous');
    res.push({ name, loaded: r.ok, expect, pass: r.ok === expect });
  }
  await invoke('revoke_cap', { cap });
  const r = await loadImg(`${FS}/c/${cap}?t=9`, 'anonymous');
  res.push({ name: 'revoked capability URL', loaded: r.ok, expect: false, pass: r.ok === false });
  const l = await logFor('?t=');
  for (const e of l) {
    const n = +e.path.split('?t=')[1];
    if (res[n - 1]) res[n - 1].status = e.status;
  }
  // The browser normalises %2e%2e before the request leaves; record what arrived.
  const trav = l.find((e) => e.path.endsWith('?t=6'));
  return { cases: res, traversal2Arrived: trav ? trav.path.replace(TOK_RE, '/r/<tok>') : null };
}

async function mainWasmTest() {
  const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11]);
  try {
    const r = await WebAssembly.instantiate(bytes);
    return `allowed (add=${r.instance.exports.add(2, 3)})`;
  } catch (e) { return `blocked: ${e.name}: ${e.message}`; }
}

async function fsTests() {
  if (!INFO) await info();
  const r = {
    video: await videoTest(),
    cors: await corsTest(),
    tokens: await tokenTest(),
    mainPageWasm: await mainWasmTest(),
  };
  await invoke('save_result', { name: 's-ide-1-fs', value: r });
  return r;
}

async function otherWindowTest() {
  if (!INFO) await info();
  await invoke('pings', { clear: true });
  await invoke('req_log', { clear: true });
  await invoke('open_other');
  let report = null;
  for (let i = 0; i < 100 && !report; i++) {
    await sleep(100);
    report = (await invoke('pings', { clear: false })).find((p) => p.from === 'other-report');
  }
  const entries = (await invoke('req_log', { clear: false })).filter((e) => e.proto === 'fs');
  await invoke('close_other');
  return {
    report: report ? { webview: report.webview, value: report.value } : 'no report within 10 s',
    fsRequests: entries.map((e) => ({ label: e.label, status: e.status, path: e.path.replace(TOK_RE, '/r/<tok>') })),
  };
}

// ---------------------------------------------------------------------------------------
// monolith-view frames.

const VARIANTS = {
  view: { origin: VIEW, sandbox: 'allow-scripts allow-same-origin', csp: 'frame' },
  view2: { origin: VIEW2, sandbox: 'allow-scripts allow-same-origin', csp: 'frame' },
  'view-nocsp': { origin: VIEW, sandbox: 'allow-scripts allow-same-origin', csp: 'none' },
  'view-selfconnect': { origin: VIEW, sandbox: 'allow-scripts allow-same-origin', csp: 'self-connect' },
  opaque: { origin: VIEW, sandbox: 'allow-scripts', csp: 'frame' },
};

function makeFrame(variant, page, extra = '') {
  const v = VARIANTS[variant];
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', v.sandbox);
  f.width = 420;
  f.height = 200;
  f.src = `${v.origin}/${page}?csp=${v.csp}&variant=${variant}&tok=${tok()}${extra}`;
  f.dataset.variant = variant;
  return f;
}
const fromFrame = (f) => (e) => e.source === f.contentWindow;

async function frameTest(variant = 'view', { keep = false } = {}) {
  if (!INFO) await info();
  await invoke('pings', { clear: true });
  const v0 = mainViolations.length;
  const f = makeFrame(variant, 'probe.html');
  const got = waitMessage((e) => fromFrame(f)(e) && e.data?.type === 'probe-result', 30000);
  stage.append(f);
  const e = await got;
  await sleep(1500);
  const pings = await invoke('pings', { clear: false });
  const log = (await invoke('req_log', { clear: false })).filter((x) => x.proto.startsWith('view') && x.path.includes(`variant=${variant}`) || x.proto.startsWith('view') && !x.path.includes('?'));
  const res = {
    variant,
    sandbox: VARIANTS[variant].sandbox,
    csp: VARIANTS[variant].csp,
    messageOrigin: e.origin,
    probe: e.data.results,
    pingsThatReachedRust: pings.map((p) => ({ from: p.from, webview: p.webview, originHeader: p.originHeader })),
    mainViolations: mainViolations.slice(v0),
    viewRequests: log.slice(-30).map((x) => ({ proto: x.proto, path: x.path.replace(/tok=[0-9a-f]+/, 'tok=<tok>'), dest: x.dest, origin: x.origin, label: x.label, status: x.status })),
  };
  if (!keep) f.remove();
  return res;
}

async function frameTests() {
  const r = {};
  for (const v of Object.keys(VARIANTS)) r[v] = await frameTest(v);
  await invoke('save_result', { name: 's-ide-1-frames', value: r });
  return r;
}

async function navTest(variant = 'view') {
  if (!INFO) await info();
  await invoke('req_log', { clear: true });
  const v = VARIANTS[variant];
  const other = v.origin === VIEW ? VIEW2 : VIEW;
  const targets = [
    ['same view origin (allowed)', `${v.origin}/nav-target.html?n=1`],
    ['other view origin in frame-src (allowed)', `${other}/nav-target.html?n=2`],
    ['app origin', 'http://tauri.localhost/index.html?nav=3'],
    ['monolith-fs origin', `${FS}/r/${tok()}/test.png?nav=4`],
    ['loopback http', 'http://127.0.0.1:9/?nav=5'],
    ['data: URL', 'data:text/html,%3Cp%3Edata%3C/p%3E'],
    ['about:blank', 'about:blank'],
  ];
  const res = [];
  for (const [name, url] of targets) {
    const v0 = mainViolations.length;
    const f = makeFrame(variant, 'nav.html', `&to=${encodeURIComponent(url)}`);
    const arrived = waitMessage((e) => fromFrame(f)(e) && e.data?.type === 'nav-arrived', 2500).then(() => true, () => false);
    let loads = 0;
    f.addEventListener('load', () => loads++);
    stage.append(f);
    const ok = await arrived;
    await sleep(300);
    let sameOriginHref = null;
    try { sameOriginHref = f.contentWindow.location.href; } catch { sameOriginHref = '(cross-origin)'; }
    const viol = mainViolations.slice(v0).map((x) => `${x.directive} ${x.blocked}`);
    res.push({ name, url: url.replace(/\/r\/[0-9a-f]+/, '/r/<tok>'), arrivedMessage: ok, frameSrcViolation: viol.some((x) => x.startsWith('frame-src')), violations: viol, loads, sameOriginHref });
    f.remove();
  }
  const fsLog = (await invoke('req_log', { clear: false })).filter((e) => e.proto === 'fs' && e.path.includes('nav=4'));
  const r = { variant, targets: res, fsRequestsForNavTarget: fsLog.length };
  return r;
}

async function navTests() {
  const r = { view: await navTest('view'), view2: await navTest('view2') };
  await invoke('save_result', { name: 's-ide-1-nav', value: r });
  return r;
}

function memByPid(list) { return Object.fromEntries(list.map((p) => [p.pid, p])); }
function memDelta(a, b) {
  const A = memByPid(a);
  const rows = b.map((p) => ({ pid: p.pid, name: p.name, privateMb: +(p.privateBytes / 1048576).toFixed(1), deltaPrivateMb: +((p.privateBytes - (A[p.pid]?.privateBytes ?? 0)) / 1048576).toFixed(1) }));
  return rows.filter((r) => Math.abs(r.deltaPrivateMb) >= 5);
}
function totalPrivateMb(list) { return +(list.reduce((a, p) => a + p.privateBytes, 0) / 1048576).toFixed(1); }

async function transferTest(variant = 'view', mb = 100, rounds = 3) {
  if (!INFO) await info();
  const v = VARIANTS[variant];
  const f = makeFrame(variant, 'probe.html', '&mode=transfer');
  const ready = waitMessage((e) => fromFrame(f)(e) && e.data?.type === 'transfer-ready', 15000);
  stage.append(f);
  await ready;
  const target = v.origin;
  const res = { variant, mb, rounds: [] };
  const m0 = await invoke('proc_mem');
  for (let r = 0; r < rounds; r++) {
    const buf = new ArrayBuffer(mb << 20);
    new Uint8Array(buf).fill(r + 1);
    const mAlloc = await invoke('proc_mem');
    const ack = waitMessage((e) => fromFrame(f)(e) && e.data?.type === 'buf-ack', 30000);
    const back = waitMessage((e) => fromFrame(f)(e) && e.data?.type === 'buf-back', 30000);
    const t0 = epochNow();
    const p0 = now();
    f.contentWindow.postMessage({ type: 'buf', buf, t0 }, target, [buf]);
    const postMs = now() - p0;
    const a = await ack;
    const mInFrame = await invoke('proc_mem');
    const b = await back;
    const tBack = epochNow();
    res.rounds.push({
      postCallMs: +postMs.toFixed(2),
      parentToFrameMs: +(a.data.tRecv - t0).toFixed(2),
      frameToParentMs: +(tBack - b.data.tSend).toFixed(2),
      roundTripMs: +(tBack - t0).toFixed(2),
      parentDetached: buf.byteLength === 0,
      frameSawBytes: a.data.len,
      sampleOk: a.data.sampleOk,
      backBytes: b.data.buf.byteLength,
      memAfterAlloc: memDelta(m0, mAlloc),
      memWhileInFrame: memDelta(mAlloc, mInFrame),
      totalPrivateMb: { before: totalPrivateMb(m0), afterAlloc: totalPrivateMb(mAlloc), inFrame: totalPrivateMb(mInFrame) },
    });
  }
  // Structured clone without transfer (a copy), once.
  {
    const buf = new ArrayBuffer(mb << 20);
    new Uint8Array(buf).fill(7);
    const ack = waitMessage((e) => fromFrame(f)(e) && e.data?.type === 'buf-ack', 30000);
    const t0 = epochNow();
    f.contentWindow.postMessage({ type: 'buf', buf, t0, noBack: true }, target);
    const a = await ack;
    res.cloneNoTransfer = { parentToFrameMs: +(a.data.tRecv - t0).toFixed(2), parentStillHas: buf.byteLength };
  }
  // A frame-allocated buffer to the parent.
  {
    const got = waitMessage((e) => fromFrame(f)(e) && e.data?.type === 'buf-made', 30000);
    f.contentWindow.postMessage({ type: 'make', mb }, target);
    const g = await got;
    res.frameAllocToParent = { ms: +(epochNow() - g.data.tSend).toFixed(2), bytes: g.data.buf.byteLength };
  }
  await sleep(500);
  res.memEnd = { totalPrivateMb: totalPrivateMb(await invoke('proc_mem')) };
  f.remove();
  return res;
}

async function busyTest(variant = 'view', ms = 1500) {
  if (!INFO) await info();
  const f = makeFrame(variant, 'probe.html', '&mode=transfer');
  const ready = waitMessage((e) => fromFrame(f)(e) && e.data?.type === 'transfer-ready', 15000);
  stage.append(f);
  await ready;
  async function measure(start) {
    const gaps = [];
    let last = now();
    let running = true;
    const tick = () => { const t = now(); gaps.push(t - last); last = t; if (running) setTimeout(tick, 4); };
    setTimeout(tick, 4);
    await sleep(100);
    await start();
    await sleep(ms + 400);
    running = false;
    return +Math.max(...gaps).toFixed(1);
  }
  const frameBusy = await measure(async () => {
    const done = waitMessage((e) => fromFrame(f)(e) && e.data?.type === 'busy-done', ms + 5000);
    f.contentWindow.postMessage({ type: 'busy', ms }, VARIANTS[variant].origin);
    void done;
  });
  const parentBusy = await measure(async () => {
    setTimeout(() => { const t = now(); while (now() - t < ms) { /* spin */ } }, 0);
  });
  f.remove();
  return { variant, busyMs: ms, parentMaxTimerGapWhileFrameBusyMs: frameBusy, parentMaxTimerGapWhileParentBusyMs: parentBusy };
}

async function keepFrames() {
  if (!INFO) await info();
  for (const v of ['view', 'view2', 'opaque']) {
    const f = makeFrame(v, 'probe.html', '&mode=transfer');
    const ready = waitMessage((e) => fromFrame(f)(e) && e.data?.type === 'transfer-ready', 15000);
    stage.append(f);
    await ready;
  }
  return document.querySelectorAll('iframe').length;
}
function dropFrames() { for (const f of document.querySelectorAll('iframe')) f.remove(); return true; }

window.spike = {
  info, prepareFiles, fsTests, videoTest, corsTest, tokenTest, mainWasmTest, otherWindowTest,
  frameTest, frameTests, navTest, navTests, transferTest, busyTest, keepFrames, dropFrames,
  save: (name, value) => invoke('save_result', { name, value }),
  procMem: () => invoke('proc_mem'),
};

for (const b of document.querySelectorAll('button[data-run]')) {
  b.addEventListener('click', async () => {
    const fn = window.spike[b.dataset.run];
    log(`> ${b.dataset.run}`);
    try { log(JSON.stringify(await fn(), null, 1)); } catch (e) { log(`error: ${e}`); }
  });
}
info().then((i) => log(`ready: WebView2 ${i.webview2}, tauri ${i.tauri}`), (e) => log(`info failed: ${e}`));
