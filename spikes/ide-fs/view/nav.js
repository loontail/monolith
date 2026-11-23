// Navigates this frame itself to ?to=; the parent watches for frame-src violations.
const to = new URLSearchParams(location.search).get('to');
parent.postMessage({ type: 'nav-start' }, 'http://tauri.localhost');
setTimeout(() => { location.href = to; }, 50);
