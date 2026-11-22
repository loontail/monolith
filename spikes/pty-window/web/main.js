// S1 window spike: stream a ConPTY session into xterm.js and measure frame gaps.
import { Terminal } from './vendor/xterm.mjs';
import { WebglAddon } from './vendor/addon-webgl.mjs';

const { invoke, Channel } = window.__TAURI__.core;
const bar = document.getElementById('bar');
const log = (line) => invoke('log', { line: String(line) }).catch(() => {});
window.addEventListener('error', (e) => log('error: ' + e.message + ' at ' + e.filename + ':' + e.lineno));
window.addEventListener('unhandledrejection', (e) => log('rejection: ' + (e.reason && e.reason.stack || e.reason)));
log('page loaded');

const term = new Terminal({
  cols: 120,
  rows: 30,
  scrollback: 10000,
  windowsPty: { backend: 'conpty', buildNumber: 26100 },
});
term.open(document.getElementById('term'));
let renderer = 'dom';
try {
  const webgl = new WebglAddon();
  webgl.onContextLoss(() => { webgl.dispose(); renderer = 'dom (webgl context lost)'; });
  term.loadAddon(webgl);
  renderer = 'webgl';
} catch (e) {
  renderer = 'dom (webgl failed: ' + e + ')';
}

// Frame-gap sampling with requestAnimationFrame.
const gaps = [];
let last = performance.now();
let sampling = true;
function frame(t) {
  gaps.push(t - last);
  last = t;
  if (sampling) requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

let bytes = 0;
let messages = 0;
let writeMs = 0;
const data = new Channel();
data.onmessage = (payload) => {
  const u8 = payload instanceof ArrayBuffer ? new Uint8Array(payload) : new Uint8Array(payload);
  bytes += u8.length;
  messages += 1;
  const t0 = performance.now();
  term.write(u8);
  writeMs += performance.now() - t0;
};

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

const status = new Channel();
const startedAt = performance.now();
let floodStartGapIndex = 0;
status.onmessage = (msg) => {
  log('status: ' + JSON.stringify(msg) + ' jsBytes=' + bytes + ' messages=' + messages);
  if (!msg.done) return;
  // Let xterm finish parsing what it has queued, then report.
  term.write('\r\n', async () => {
    sampling = false;
    const during = gaps.slice(floodStartGapIndex).sort((a, b) => a - b);
    const mem = performance.memory ? { usedJSHeapMB: performance.memory.usedJSHeapSize / 1048576, totalJSHeapMB: performance.memory.totalJSHeapSize / 1048576 } : null;
    const report = {
      renderer,
      rust: msg,
      js: {
        bytes,
        messages,
        writeCallMs: writeMs,
        wallMs: performance.now() - startedAt,
        frames: during.length,
        gapP50: percentile(during, 50),
        gapP95: percentile(during, 95),
        gapP99: percentile(during, 99),
        gapMax: during.length ? during[during.length - 1] : 0,
        gapsOver50ms: during.filter((g) => g > 50).length,
        scrollbackLines: term.buffer.active.length,
        memory: mem,
      },
    };
    bar.textContent = 'done: ' + JSON.stringify(report.js);
    await invoke('report', { report });
  });
};

const cfg = await invoke('config');
bar.textContent = 'S1 window spike: renderer ' + renderer + ', flooding ' + cfg.mb + ' MB...';
log('renderer ' + renderer + ', mb ' + cfg.mb);
floodStartGapIndex = gaps.length;
invoke('start', { data, status, mb: cfg.mb, cols: 120, rows: 30 })
  .then((label) => log('started: ' + label))
  .catch((e) => { bar.textContent = 'start failed: ' + e; log('start failed: ' + e); });
