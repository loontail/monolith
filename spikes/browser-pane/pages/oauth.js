// A localhost OAuth-style popup flow: the app opens the identity provider (another site)
// with window.open; the provider redirects back to the app's callback, which posts the code
// to window.opener and closes itself.
window.__oauth = null;
const state = Math.random().toString(16).slice(2);
document.getElementById('signin').addEventListener('click', () => {
  const redirect = encodeURIComponent(`${location.origin}/callback.html`);
  const url = `http://idp.localhost:${location.port}/authorize?state=${state}&redirect_uri=${redirect}`;
  window.__popup = window.open(url, 'oauth', 'width=480,height=600');
  window.__popupOpened = !!window.__popup;
});
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data || !e.data.code) return;
  window.__oauth = { code: e.data.code, stateOk: e.data.state === state, hadOpener: e.data.hadOpener, origin: e.origin };
  document.getElementById('status').textContent = `signed in (${e.data.code})`;
});
