// Dev-loop ports (docs/research/discovery-2026-11-22/roadmap.md 2.1). The user's daily app
// is a debug build on the default ports: Vite on 1420 and CDP on 9222. An agent that runs a
// second app beside it picks its own ports with DARDANUS_DEV_PORT (Vite, HMR on the next
// port, the Tauri devUrl) and DARDANUS_DEV_CDP_PORT (the webview's CDP, debug builds only).
// Unset, everything stays on the defaults. Shared by apps/desktop/vite.config.js,
// scripts/dev.mjs and scripts/ui-snapshot.mjs; no Node APIs here (the Vite config imports it).

export const DEFAULT_DEV_PORT = 1420;
export const DEFAULT_CDP_PORT = 9222;

/**
 * A TCP port from an environment value or option: a whole number from 1024 to `max`.
 * Undefined or empty gives null; anything else throws, naming `name`.
 * @param {string | undefined} value
 * @param {string} name
 * @param {number} [max]
 * @returns {number | null}
 */
export function portFrom(value, name, max = 65535) {
  if (value === undefined || value.trim() === '') return null;
  const text = value.trim();
  const port = /^\d{1,5}$/.test(text) ? Number(text) : NaN;
  if (!Number.isInteger(port) || port < 1024 || port > max)
    throw new Error(`${name}=${value} is not a port from 1024 to ${max}`);
  return port;
}

/**
 * The Vite dev server's ports. `isolated` is true when DARDANUS_DEV_PORT chose them; HMR
 * then has its own socket on the next port.
 * @param {string | undefined} value DARDANUS_DEV_PORT
 * @returns {{ port: number, hmrPort: number, isolated: boolean }}
 */
export function devServerPorts(value) {
  const chosen = portFrom(value, 'DARDANUS_DEV_PORT', 65534);
  const port = chosen ?? DEFAULT_DEV_PORT;
  return { port, hmrPort: port + 1, isolated: chosen !== null };
}

/**
 * The `tauri dev --config` override for a chosen dev port: the devUrl, and the dev CSP with
 * the default port's origins moved to it plus the HMR socket on the next port.
 * @param {number} port
 * @param {string} devCsp the devCsp of tauri.conf.json
 * @returns {{ build: { devUrl: string }, app: { security: { devCsp: string } } }}
 */
export function tauriDevOverride(port, devCsp) {
  const origins = /(localhost|127\.0\.0\.1):1420\b/g;
  if (!devCsp.match(origins)) throw new Error(`the devCsp names no origin on port ${DEFAULT_DEV_PORT}`);
  const hmr = `ws://localhost:${port + 1} ws://127.0.0.1:${port + 1}`;
  const csp = devCsp
    .replace(origins, (_, hostName) => `${hostName}:${port}`)
    .replace(/connect-src ([^;]*)/, (_, sources) => `connect-src ${sources} ${hmr}`);
  return { build: { devUrl: `http://localhost:${port}` }, app: { security: { devCsp: csp } } };
}
