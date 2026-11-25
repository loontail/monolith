// The privileged UI of the spike. It reports the pane slot's rectangle (CSS px) and lets
// Rust toggle the overlay and the freeze-frame through `eval` (no CDP on this webview).
const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
const slot = document.getElementById('slot');
const freeze = document.getElementById('freeze');
const overlay = document.getElementById('overlay');

function rect() {
  const r = slot.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height, dpr: window.devicePixelRatio };
}

function overlayRect() {
  const r = overlay.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

window.s8 = {
  state(text) { document.getElementById('state').textContent = text; },
  step(text) { document.getElementById('steps').textContent = text; },
  overlay(on) {
    overlay.classList.toggle('on', on);
    // Report after layout so Rust samples the right pixels.
    requestAnimationFrame(() => invoke('ui_report', { kind: 'overlay', value: { on, rect: overlayRect() } }));
  },
  // Row 5.14: the overlay exactly over a rectangle (CSS px), or gone.
  overlayAt(r) {
    overlay.classList.toggle('on', !!r);
    if (r) Object.assign(overlay.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    else overlay.removeAttribute('style');
    requestAnimationFrame(() => invoke('ui_report', { kind: 'overlayAt', value: { on: !!r, rect: overlayRect() } }));
  },
  freeze(dataUrl) {
    freeze.onload = () => requestAnimationFrame(() => invoke('ui_report', { kind: 'freeze', value: { loaded: true, w: freeze.naturalWidth, h: freeze.naturalHeight } }));
    freeze.onerror = () => invoke('ui_report', { kind: 'freeze', value: { loaded: false } });
    freeze.src = dataUrl;
    freeze.classList.add('on');
  },
  unfreeze() {
    freeze.classList.remove('on');
    freeze.removeAttribute('src');
    requestAnimationFrame(() => invoke('ui_report', { kind: 'unfreeze', value: {} }));
  },
};

// A control: this webview does have the IPC bridge.
document.getElementById('probe').textContent = `__TAURI_INTERNALS__ here: ${typeof window.__TAURI_INTERNALS__}`;

new ResizeObserver(() => invoke('pane_rect', { rect: rect() })).observe(slot);
invoke('ui_ready', { rect: rect() });
