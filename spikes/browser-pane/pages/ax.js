// CDP test page: buttons for AX refs and clicks, a covered button for the hit-test, hidden
// text for rendered-text extraction, console output, an exception and network traffic.
window.__clicks = { save: 0, cancel: 0, covered: 0, shield: 0 };
const count = () => {
  document.getElementById('count').textContent = String(Object.values(window.__clicks).reduce((a, b) => a + b, 0));
};
for (const id of ['save', 'cancel', 'covered', 'shield']) {
  document.getElementById(id).addEventListener('click', () => {
    window.__clicks[id] += 1;
    console.log(`clicked ${id}`);
    count();
  });
}
console.log('ax ready');
console.error('ax error sample');
fetch('/api/data').then((r) => r.json()).then((j) => console.info('api items', j.items.length));
fetch('http://127.0.0.1:9/unreachable').catch(() => console.warn('unreachable failed as expected'));
setTimeout(() => {
  throw new Error('ax uncaught sample');
}, 50);
setTimeout(() => {
  document.getElementById('later').textContent = 'Loaded later';
}, 1500);
// A page that tampers with globals: Dardanus's fixed functions must run in an isolated world.
setTimeout(() => {
  Array.prototype.map = function () {
    return ['patched'];
  };
  document.querySelector = () => null;
  window.__patched = true;
}, 100);
