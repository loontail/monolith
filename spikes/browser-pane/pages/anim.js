// Counts animation frames, timer ticks, visibility changes and clicks, so the runner can
// tell whether a hidden, occluded, minimized or suspended tab still runs and renders.
const s = { raf: 0, ticks: 0, bumps: 0, vis: [], start: performance.now() };
const n = document.getElementById('n');
function frame() {
  s.raf += 1;
  if (s.raf % 5 === 0) n.textContent = `raf ${s.raf}`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setInterval(() => { s.ticks += 1; }, 100);
document.addEventListener('visibilitychange', () => s.vis.push([Math.round(performance.now()), document.visibilityState]));
document.getElementById('bump').addEventListener('click', () => { s.bumps += 1; });
window.__anim = () => ({ raf: s.raf, ticks: s.ticks, bumps: s.bumps, vis: s.vis.slice(), state: document.visibilityState, hasFocus: document.hasFocus(), t: Math.round(performance.now()) });
