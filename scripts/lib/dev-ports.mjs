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
 * The `tauri dev --config` override for a chosen dev port: the devUrl. The dev page's CSP is
 * the Vite server's (dev-csp.mjs), which reads the same port.
 * @param {number} port
 * @returns {{ build: { devUrl: string } }}
 */
export function tauriDevOverride(port) {
  return { build: { devUrl: `http://localhost:${port}` } };
}
