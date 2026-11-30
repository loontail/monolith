// The UI as a development build on a loopback port, for scripts/ui-snapshot.mjs --launch=build: the
// dev mocks are in it, its pages load at once, and no dev server reloads them in the middle of a
// scene. The page has no CSP there (Vite's dev server and the app have it).

import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, relative, sep } from 'node:path';

const TYPES = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

/** The file a request means: one inside `folder`, else the page (its routes are the client's). */
export function fileFor(folder, url) {
  const page = join(folder, 'index.html');
  let path;
  try {
    path = normalize(decodeURIComponent(new URL(url, 'http://localhost').pathname));
  } catch {
    return page;
  }
  const file = join(folder, path);
  const inside = relative(folder, file);
  if (inside === '' || inside.startsWith('..') || inside.split(sep).includes('..')) return page;
  return existsSync(file) && statSync(file).isFile() ? file : page;
}

/** Builds the UI into `folder`; throws with what the build said when it fails. */
export function buildUi(root, folder) {
  const built = spawnSync('pnpm -C apps/desktop exec vite build --mode development --logLevel warn', {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'development', MONOLITH_UI_BUILD: folder },
    encoding: 'utf8',
    shell: true,
  });
  if (built.status !== 0) throw new Error(`the UI did not build\n${built.stdout}${built.stderr}`);
}

/** Serves `folder` on a free loopback port. */
export function serve(folder) {
  const server = createServer((request, response) => {
    const file = fileFor(folder, request.url ?? '/');
    response.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    createReadStream(file).pipe(response);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}/`,
        close: () => {
          server.closeAllConnections();
          server.close();
        },
      }),
    );
  });
}
