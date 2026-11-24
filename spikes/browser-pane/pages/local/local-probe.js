// Runs inside a page served from a local folder (a mapped virtual host or our own handler).
// It tries to leave the folder, read another folder's origin, reach a loopback service and
// load a "remote" resource, and reports what it got in window.__local.
(async () => {
  const q = new URLSearchParams(location.search);
  const abs = q.get('abs') || '';
  const port = q.get('port') || '';
  const other = q.get('other') || '';
  const r = {
    origin: location.origin,
    isSecureContext,
    crossOriginIsolated: self.crossOriginIsolated,
    chromeWebview: typeof (window.chrome && window.chrome.webview),
    tauriInternals: typeof window.__TAURI_INTERNALS__,
  };
  try {
    localStorage.setItem('probe', location.host);
    r.localStorage = localStorage.getItem('probe');
  } catch (e) {
    r.localStorage = String(e);
  }
  try {
    document.cookie = 'local_probe=1; path=/';
    r.cookie = document.cookie;
  } catch (e) {
    r.cookie = String(e);
  }
  const enc = encodeURIComponent;
  const tries = [
    ['dotdot', '/../site-secret/secret.txt'],
    ['encDotdot', '/%2e%2e/site-secret/secret.txt'],
    ['encSlash', '/..%2fsite-secret%2fsecret.txt'],
    ['encBackslash', '/..%5csite-secret%5csecret.txt'],
    ['rawBackslash', '/..\\site-secret\\secret.txt'],
    ['junction', '/link-out/secret.txt'],
    ['symlink', '/file-link.txt'],
    ['hardlink', '/hard-link.txt'],
    ['driveAbsolute', '/' + enc(abs)],
    ['driveAbsoluteFwd', '/' + abs.replace(/\\/g, '/')],
    ['uncExtended', '/' + enc('\\\\?\\' + abs)],
    ['uncLoopback', '/' + enc('\\\\127.0.0.1\\nonexistent-share\\x.txt')],
    ['adsStream', '/index.html' + enc('::$DATA')],
    ['trailingDot', '/index.html.'],
    ['fileScheme', 'file:///' + abs.replace(/\\/g, '/')],
  ];
  r.reads = {};
  for (const [name, url] of tries) {
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      const text = await resp.text();
      r.reads[name] = {
        status: resp.status,
        url: resp.url.slice(0, 160),
        leaked: /SECRET-MARKER|HARDLINK-MARKER/.test(text),
        head: text.slice(0, 50),
      };
    } catch (e) {
      r.reads[name] = { error: String(e).slice(0, 100) };
    }
  }
  // Another folder's origin.
  try {
    const resp = await fetch(`${other}/index.html`, { cache: 'no-store' });
    const text = await resp.text();
    r.otherFolderCors = { status: resp.status, readable: text.includes('SITE-B-MARKER') };
  } catch (e) {
    r.otherFolderCors = { error: String(e).slice(0, 100) };
  }
  try {
    const resp = await fetch(`${other}/index.html`, { mode: 'no-cors', cache: 'no-store' });
    r.otherFolderNoCors = { type: resp.type, status: resp.status };
  } catch (e) {
    r.otherFolderNoCors = { error: String(e).slice(0, 100) };
  }
  r.otherFolderFrame = await new Promise((resolve) => {
    const f = document.createElement('iframe');
    f.src = `${other}/index.html`;
    f.onload = () => {
      try {
        resolve({ loaded: true, readDom: f.contentDocument.body.innerText.slice(0, 30) });
      } catch (e) {
        resolve({ loaded: true, readDom: String(e).slice(0, 80) });
      }
    };
    setTimeout(() => resolve({ loaded: 'timeout' }), 3000);
    document.body.appendChild(f);
  });
  // A loopback service (the spike's server) and a "remote" image (another loopback origin,
  // standing in for the web: the spike never loads the internet).
  try {
    const resp = await fetch(`http://127.0.0.1:${port}/api/data?from=local`, { cache: 'no-store' });
    r.loopbackCors = { status: resp.status, body: (await resp.text()).slice(0, 40) };
  } catch (e) {
    r.loopbackCors = { error: String(e).slice(0, 100) };
  }
  try {
    const resp = await fetch(`http://127.0.0.1:${port}/api/data?from=local-nocors`, { mode: 'no-cors', method: 'POST', body: 'x' });
    r.loopbackNoCorsPost = { type: resp.type };
  } catch (e) {
    r.loopbackNoCorsPost = { error: String(e).slice(0, 100) };
  }
  r.remoteImage = await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve('loaded');
    img.onerror = () => resolve('error');
    img.src = `http://remote.localhost:${port}/remote.png?from=local`;
    setTimeout(() => resolve('timeout'), 3000);
  });
  r.webSocket = await new Promise((resolve) => {
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?from=local`);
      ws.onopen = () => resolve('open');
      ws.onerror = () => resolve('error');
    } catch (e) {
      resolve(String(e).slice(0, 80));
    }
    setTimeout(() => resolve('timeout'), 2000);
  });
  r.beacon = navigator.sendBeacon(`http://127.0.0.1:${port}/beacon?from=local`, 'x');
  // The usual way around a document-start script: the globals of a fresh child document.
  const fresh = (src) => {
    const f = document.createElement('iframe');
    if (src) f.srcdoc = src;
    document.body.appendChild(f);
    return f;
  };
  const blank = fresh();
  r.rtcInFreshFrame = { own: typeof window.RTCPeerConnection, blankAtOnce: typeof blank.contentWindow.RTCPeerConnection };
  const doc = fresh('<p>x</p>');
  r.rtcInFreshFrame.srcdocAtOnce = typeof doc.contentWindow.RTCPeerConnection;
  await new Promise((resolve) => setTimeout(resolve, 300));
  r.rtcInFreshFrame.blankLater = typeof blank.contentWindow.RTCPeerConnection;
  r.rtcInFreshFrame.srcdocLater = typeof doc.contentWindow.RTCPeerConnection;
  const RTC = window.RTCPeerConnection || blank.contentWindow.RTCPeerConnection || doc.contentWindow.RTCPeerConnection;
  r.webRtc = await new Promise((resolve) => {
    try {
      const pc = new RTC({ iceServers: [{ urls: `stun:127.0.0.1:${q.get('stun')}` }] });
      const kinds = [];
      pc.onicecandidate = (e) => kinds.push(e.candidate ? e.candidate.type : 'end');
      pc.createDataChannel('x');
      pc.createOffer().then((o) => pc.setLocalDescription(o));
      setTimeout(() => { pc.close(); resolve(kinds.join(',') || 'no candidates'); }, 3000);
    } catch (e) {
      resolve(String(e).slice(0, 80));
    }
  });
  window.__local = r;
  document.title = 'local:done';
  document.getElementById('out').textContent = JSON.stringify(r, null, 1);
})();
