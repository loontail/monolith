// Runs in the second webview ("other"). It holds a valid root token (as if leaked) and
// tries the file origin; the shell's label check must refuse every request.
const t = new URLSearchParams(location.search).get('t');
const FS = 'http://monolith-fs.localhost';

function load(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve('loaded');
    img.onerror = () => resolve('error');
    img.src = url;
  });
}

function video(url) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.muted = true;
    v.onloadedmetadata = () => resolve('metadata');
    v.onerror = () => resolve(`error ${v.error?.code}`);
    setTimeout(() => resolve('timeout'), 5000);
    v.src = url;
  });
}

const value = {
  internals: typeof window.__TAURI_INTERNALS__,
  img: await load(`${FS}/r/${t}/test.png?other=1`),
  video: await video(`${FS}/r/${t}/big.mp4?other=2`),
};
document.getElementById('log').textContent = JSON.stringify(value, null, 1);
await window.__TAURI_INTERNALS__.invoke('other_report', { value });
