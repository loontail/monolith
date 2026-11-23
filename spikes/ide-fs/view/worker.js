// Classic and module worker in one file (no import/export). Reports what this worker's
// CSP allows: wasm, fetch to its own origin, eval, and an IPC POST with a given key.
const WASM = [0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11];
const violations = [];
self.addEventListener('securitypolicyviolation', (e) => violations.push(`${e.effectiveDirective} ${e.blockedURI}`));
self.onmessage = async (e) => {
  const { cmd, key, from, base } = e.data;
  const r = { internals: typeof self.__TAURI_INTERNALS__, ipcGlobal: typeof self.ipc, origin: self.location.origin };
  try {
    const m = await WebAssembly.instantiate(new Uint8Array(WASM));
    r.wasm = m.instance.exports.add(2, 3) === 5 ? 'ok' : 'bad';
  } catch (err) { r.wasm = `blocked: ${err.name}`; }
  try { r.fetchSelf = await fetch(`${base}/tiny.wasm`).then((x) => `status ${x.status}`); } catch (err) { r.fetchSelf = `blocked: ${err.name}`; }
  try { r.eval = (0, eval)('1+1') === 2 ? 'allowed' : '?'; } catch (err) { r.eval = `blocked: ${err.name}`; }
  if (cmd === 'ipc') {
    r.ipc = await fetch('http://ipc.localhost/spike_ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Tauri-Callback': '1', 'Tauri-Error': '2', 'Tauri-Invoke-Key': key || 'none' },
      body: JSON.stringify({ from }),
    }).then(async (x) => `status ${x.status} tauri-response=${x.headers.get('Tauri-Response')} body=${(await x.text()).slice(0, 60)}`, (err) => `blocked: ${err.name}`);
    // A core plugin command the main window's capability (core:default) allows.
    r.ipcPlugin = await fetch('http://ipc.localhost/plugin%3Aapp%7Cversion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Tauri-Callback': '1', 'Tauri-Error': '2', 'Tauri-Invoke-Key': key || 'none' },
      body: '{}',
    }).then(async (x) => `status ${x.status} tauri-response=${x.headers.get('Tauri-Response')} body=${(await x.text()).slice(0, 60)}`, (err) => `blocked: ${err.name}`);
  }
  await new Promise((res) => setTimeout(res, 50));
  r.violations = violations.slice();
  self.postMessage(r);
};
