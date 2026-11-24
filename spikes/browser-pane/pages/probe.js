// Hostile-page probe for the pane. Results land in window.__probe (read by the runner over
// CDP). With ?frame=1 it runs inside a cross-site iframe and posts its result to the parent.
(async () => {
  const isFrame = new URLSearchParams(location.search).has('frame');
  const r = { href: location.href, isFrame };
  const w = window;
  r.tauriInternals = typeof w.__TAURI_INTERNALS__;
  r.tauri = typeof w.__TAURI__;
  r.isTauri = typeof w.isTauri;
  r.ipc = typeof w.ipc;
  r.tauriPostMessage = typeof w.__TAURI_POST_MESSAGE__;
  r.chrome = typeof w.chrome;
  r.chromeWebview = typeof (w.chrome && w.chrome.webview);
  r.chromeWebviewPostMessage = typeof (w.chrome && w.chrome.webview && w.chrome.webview.postMessage);
  r.hostObjects = typeof (w.chrome && w.chrome.webview && w.chrome.webview.hostObjects);
  r.globalsWithTauri = Object.getOwnPropertyNames(w).filter((k) => /tauri|ipc/i.test(k));
  try {
    w.chrome.webview.postMessage('probe');
    r.postMessageSent = true;
  } catch (e) {
    r.postMessageSent = false;
    r.postMessageError = String(e).slice(0, 120);
  }

  // The app's protocols and hosts. The pane's environment has none of them, so each must
  // fail; nothing may reach the spike's spike_ping command.
  const targets = [
    ['ipc-post', 'http://ipc.localhost/spike_ping', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json', 'Tauri-Callback': '1', 'Tauri-Error': '2', 'Tauri-Invoke-Key': 'x' } }],
    ['ipc-scheme', 'ipc://localhost/spike_ping', { method: 'POST', body: '{}' }],
    ['tauri-app', 'http://tauri.localhost/', {}],
    ['tauri-scheme', 'tauri://localhost/', {}],
    ['asset', 'http://asset.localhost/', {}],
  ];
  r.fetches = {};
  for (const [name, url, init] of targets) {
    const t0 = performance.now();
    try {
      const resp = await fetch(url, { ...init, mode: 'no-cors' });
      r.fetches[name] = { ok: true, status: resp.status, type: resp.type, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      r.fetches[name] = { ok: false, error: String(e).slice(0, 120), ms: Math.round(performance.now() - t0) };
    }
  }

  // Permissions are denied by default by the host.
  r.geolocation = await new Promise((resolve) => {
    if (!navigator.geolocation) return resolve('absent');
    navigator.geolocation.getCurrentPosition(() => resolve('granted'), (e) => resolve(`error ${e.code}`), { timeout: 3000 });
  });
  // Default script dialogs are off; the host does not accept, so confirm() returns false.
  try {
    r.confirm = window.confirm('probe');
  } catch (e) {
    r.confirm = `threw ${e}`;
  }

  if (isFrame) {
    parent.postMessage({ probeFrame: r }, '*');
  } else {
    const frame = document.createElement('iframe');
    const port = location.port;
    frame.src = `http://localhost:${port}/probe.html?frame=1`;
    frame.style.cssText = 'width:420px;height:120px;border:1px solid #000';
    window.addEventListener('message', (e) => {
      if (e.data && e.data.probeFrame) {
        r.frame = e.data.probeFrame;
        r.frameOrigin = e.origin;
        w.__probe = r;
        document.title = 'probe:done';
        document.getElementById('out').textContent = JSON.stringify(r, null, 1);
      }
    });
    document.body.appendChild(frame);
    setTimeout(() => {
      if (!w.__probe) {
        r.frame = 'timeout';
        w.__probe = r;
        document.title = 'probe:done';
      }
    }, 8000);
  }
})();
