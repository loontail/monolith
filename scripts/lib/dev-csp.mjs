// The dev server's Content-Security-Policy. `tauri dev` loads the page from the Vite
// server, and on desktop Tauri adds no CSP there (neither `csp` nor `devCsp`), so the user's
// daily app, a dev build, had no page policy. Vite sends it instead: the `csp` of
// tauri.conf.json, plus the HMR websocket, plus the hashes of the inline scripts in the page
// it serves (SvelteKit's start script). Tauri adds the same hashes to the embedded page at
// build time. Nothing else is added; inline styles are in the shipped policy already.
//
// Not `server.headers`: SvelteKit's dev page does not send those, and the hashes depend on
// the page.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const CSP_HEADER = 'Content-Security-Policy';

/**
 * The page policy the app ships on `platform` (`process.platform`): `app.security.csp` of
 * tauri.conf.json, or on macOS of tauri.macos.conf.json, which Tauri merges over it there (the
 * app's protocols are `<scheme>://localhost` on macOS instead of `http://<scheme>.localhost`).
 * @param {string} tauriDir apps/desktop/src-tauri
 * @param {string} platform
 * @returns {string}
 */
export function shippedCsp(tauriDir, platform) {
  const read = (/** @type {string} */ name) => JSON.parse(readFileSync(join(tauriDir, name), 'utf8'));
  const mac = platform === 'darwin' ? read('tauri.macos.conf.json')?.app?.security?.csp : undefined;
  return mac ?? read('tauri.conf.json').app.security.csp;
}

/**
 * The websocket sources the HMR client uses. `ports` is `devServerPorts()`'s answer; `host`
 * is TAURI_DEV_HOST. This mirrors `server.hmr` in apps/desktop/vite.config.js.
 * @param {{ port: number, hmrPort: number, isolated: boolean }} ports
 * @param {string} [host]
 * @returns {string[]}
 */
export function hmrSources({ port, hmrPort, isolated }, host) {
  if (host) return [`ws://${host}:${hmrPort}`];
  if (isolated) return [`ws://127.0.0.1:${hmrPort}`];
  // Vite tries the page's host name first, then the server's address.
  return [`ws://localhost:${port}`, `ws://127.0.0.1:${port}`];
}

/**
 * The shipped policy with the HMR sources in `connect-src`, and nothing else changed.
 * @param {string} csp `app.security.csp` of tauri.conf.json
 * @param {string[]} hmr
 * @returns {string}
 */
export function devServerCsp(csp, hmr) {
  const connect = /(^|;\s*)connect-src [^;]*/;
  if (!connect.test(csp)) throw new Error('the csp of tauri.conf.json has no connect-src');
  return csp.replace(connect, (directive) => [directive.trimEnd(), ...hmr].join(' '));
}

/**
 * `policy` with a hash source for each inline script of `html`, as Tauri does for the
 * embedded page.
 * @param {string} policy
 * @param {string} html
 * @returns {string}
 */
export function withScriptHashes(policy, html) {
  const hashes = new Set();
  for (const [, attributes, text] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\ssrc\s*=/i.test(attributes) || text.trim() === '') continue;
    // The parser turns CRLF and CR into LF before the browser hashes the text.
    const parsed = text.replace(/\r\n?/g, '\n');
    hashes.add(`'sha256-${createHash('sha256').update(parsed, 'utf8').digest('base64')}'`);
  }
  if (hashes.size === 0) return policy;
  return policy.replace(/(^|;\s*)script-src [^;]*/, (directive) => [directive.trimEnd(), ...hashes].join(' '));
}

/**
 * Connect middleware: `policy` on every response (modules, workers, assets, errors), with the
 * script hashes on HTML pages. A response that is not marked as HTML before it is written
 * keeps the plain policy, which allows no inline script.
 * @param {string} policy
 * @returns {(req: any, res: any, next: () => void) => void}
 */
export function devCspMiddleware(policy) {
  return (req, res, next) => {
    // A page is always sent whole: after a 304 the browser would keep the policy stored with
    // its copy (none, for a copy from before this header), or take one without its hashes.
    if (String(req.headers.accept ?? '').includes('text/html')) {
      delete req.headers['if-none-match'];
      delete req.headers['if-modified-since'];
    }
    res.setHeader(CSP_HEADER, policy);

    // A page's head and body wait until the whole page, and so its hashes, are known.
    const { writeHead, write, end } = res;
    const isPage = () =>
      !res.headersSent && /^text\/html\b/i.test(String(res.getHeader('content-type') ?? ''));
    /** @type {Buffer[]} */
    const body = [];
    /** @type {any[] | null} */
    let head = null;
    const keep = (/** @type {any} */ chunk) => {
      // Text is UTF-8 here: neither SvelteKit nor Vite writes a page in another encoding.
      if (typeof chunk === 'string' || chunk instanceof Uint8Array) body.push(Buffer.from(chunk));
    };
    res.writeHead = (/** @type {any[]} */ ...args) => {
      if (!isPage()) return writeHead.apply(res, args);
      head = args;
      return res;
    };
    res.write = (/** @type {any[]} */ ...args) => {
      if (!isPage()) return write.apply(res, args);
      keep(args[0]);
      const done = args.find((arg) => typeof arg === 'function');
      if (done) process.nextTick(done);
      return true;
    };
    res.end = (/** @type {any[]} */ ...args) => {
      const page = isPage();
      Object.assign(res, { writeHead, write, end });
      if (!page) return res.end(...args);
      keep(args[0]);
      const html = Buffer.concat(body);
      res.setHeader(CSP_HEADER, withScriptHashes(policy, html.toString('utf8')));
      if (head) res.writeHead(...head);
      return res.end(html, args.find((arg) => typeof arg === 'function'));
    };
    next();
  };
}

/**
 * The Vite plugin. It goes first in the list, so that its middleware runs before SvelteKit's.
 * @param {string} policy
 */
export function devCsp(policy) {
  return {
    name: 'monolith:dev-csp',
    apply: /** @type {const} */ ('serve'),
    enforce: /** @type {const} */ ('pre'),
    configureServer(/** @type {{ middlewares: { use: (fn: any) => unknown } }} */ server) {
      server.middlewares.use(devCspMiddleware(policy));
    },
  };
}
