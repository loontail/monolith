// Tests for the dev page's CSP (scripts/lib/dev-csp.mjs): the policy, the middleware,
// and the real dev server of apps/desktop on a free port, which fails when the header is
// missing or weaker than the shipped policy. And for what the shipped policy asks of a build:
// no font as `data:`. Run: node --test scripts/
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpServer, request } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { devCspMiddleware, devServerCsp, hmrSources, shippedCsp, withScriptHashes } from './lib/dev-csp.mjs';
import { devServerPorts } from './lib/dev-ports.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const desktop = join(root, 'apps', 'desktop');
const shipped = shippedCsp(join(desktop, 'src-tauri'), process.platform);

/** @param {string} policy */
const directives = (policy) =>
  Object.fromEntries(
    policy.split(';').map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name, sources];
    }),
  );
const sha = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

/** GET or HEAD of `path` on 127.0.0.1 (fetch would add and hide headers). */
function get(port, path, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const parts = [];
      res.on('data', (part) => parts.push(part));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          csp: res.headers['content-security-policy'],
          body: Buffer.concat(parts).toString('utf8'),
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

const listen = (server) =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

/** Vite as the desktop app has it. */
const loadVite = () => import(pathToFileURL(createRequire(join(desktop, 'package.json')).resolve('vite')).href);

describe('the dev policy', () => {
  test('HMR sources follow the dev port and the dev host', () => {
    assert.deepEqual(hmrSources(devServerPorts(undefined)), ['ws://localhost:1420', 'ws://127.0.0.1:1420']);
    assert.deepEqual(hmrSources(devServerPorts('1535')), ['ws://127.0.0.1:1536']);
    assert.deepEqual(hmrSources(devServerPorts(undefined), '10.0.0.2'), ['ws://10.0.0.2:1421']);
  });

  test('it is the shipped policy plus the HMR sources in connect-src', () => {
    for (const port of [undefined, '1535']) {
      const hmr = hmrSources(devServerPorts(port));
      const dev = directives(devServerCsp(shipped, hmr));
      const prod = directives(shipped);
      assert.deepEqual(Object.keys(dev), Object.keys(prod));
      for (const name of Object.keys(prod))
        assert.deepEqual(dev[name], name === 'connect-src' ? [...prod[name], ...hmr] : prod[name], name);
    }
    assert.throws(() => devServerCsp("default-src 'self'", ['ws://127.0.0.1:1']), /connect-src/);
  });

  test('the shipped policy stays strict where the dev page relies on it', () => {
    const prod = directives(shipped);
    assert.deepEqual(prod['script-src'], ["'self'"]);
    assert.deepEqual(prod['connect-src'], ['ipc:', 'http://ipc.localhost']);
    const view = process.platform === 'darwin' ? 'monolith-view://localhost' : 'http://monolith-view.localhost';
    assert.deepEqual(prod['frame-src'], [view]);
    for (const name of ['object-src', 'base-uri', 'form-action']) assert.deepEqual(prod[name], ["'none'"], name);
    // Tauri never sends a devCsp on desktop; a second policy could only drift from this one.
    for (const name of ['tauri.conf.json', 'tauri.macos.conf.json']) {
      const conf = JSON.parse(readFileSync(join(desktop, 'src-tauri', name), 'utf8'));
      assert.equal(conf.app.security.devCsp, undefined, name);
    }
  });

  test('inline scripts get their hash, as the browser parses them; others get nothing', () => {
    const policy = "script-src 'self'; connect-src ipc:";
    assert.equal(withScriptHashes(policy, '<p>no script</p>'), policy);
    assert.equal(withScriptHashes(policy, '<script src="/a.js"></script><script> </script>'), policy);
    const html = '<script>\r\n  a();\r\n</script><SCRIPT type="module">b()</SCRIPT >';
    assert.equal(
      withScriptHashes(policy, html),
      `script-src 'self' ${sha('\n  a();\n')} ${sha('b()')}; connect-src ipc:`,
    );
  });
});

describe('the middleware', () => {
  const policy = "script-src 'self'";
  let seen;
  const respond = {
    '/module.js': (res) => {
      res.setHeader('content-type', 'text/javascript');
      res.end('export {}');
    },
    // SvelteKit's way: headers, writeHead(status), chunks that may split a tag.
    '/page': (res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.writeHead(203);
      res.write(Buffer.from('<scr'));
      res.write('ipt>go()</script>');
      res.end();
    },
    '/page-at-once': (res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end('<script>go()</script>', () => (seen = 'ended'));
    },
    '/late-type': (res) => {
      res.writeHead(500, { 'Content-Type': 'text/html' });
      res.write('<script>');
      res.end('go()</script>');
    },
    '/not-modified': (res, req) => {
      res.statusCode = req.headers['if-none-match'] ? 304 : 200;
      res.end();
    },
  };
  const server = createHttpServer((req, res) =>
    devCspMiddleware(policy)(req, res, () => respond[req.url](res, req)),
  );
  let port;
  before(async () => {
    port = await listen(server);
  });
  after(() => server.close());

  test('every response has the policy; a page also its hashes, and its body is unchanged', async () => {
    const module = await get(port, '/module.js');
    assert.equal(module.csp, policy);
    assert.equal(module.body, 'export {}');
    for (const path of ['/page', '/page-at-once']) {
      const page = await get(port, path);
      assert.equal(page.csp, `${policy} ${sha('go()')}`, path);
      assert.equal(page.body, '<script>go()</script>', path);
    }
    assert.equal((await get(port, '/page')).status, 203);
    assert.equal(seen, 'ended');
    assert.equal((await get(port, '/page', {}, 'HEAD')).csp?.startsWith(policy), true);
  });

  test('a response that is not marked as a page in time keeps the plain policy', async () => {
    const late = await get(port, '/late-type');
    assert.deepEqual([late.status, late.csp, late.body], [500, policy, '<script>go()</script>']);
  });

  test('a page is never answered with 304 (the stored copy may have no policy)', async () => {
    const tag = { 'if-none-match': '"x"' };
    assert.equal((await get(port, '/not-modified', { ...tag, accept: 'text/html,*/*' })).status, 200);
    // Modules keep their revalidation.
    const module = await get(port, '/not-modified', { ...tag, accept: '*/*' });
    assert.deepEqual([module.status, module.csp], [304, policy]);
  });
});

describe('the dev server of apps/desktop', () => {
  const cwd = process.cwd();
  const cacheDir = mkdtempSync(join(tmpdir(), 'monolith-dev-csp-'));
  let server;
  let port;
  let expected;
  before(async () => {
    // A free port for both, never the default one: the user's app may be running on it.
    const probe = createHttpServer();
    port = await listen(probe);
    await new Promise((resolve) => probe.close(resolve));
    process.env.MONOLITH_DEV_PORT = String(port);
    delete process.env.TAURI_DEV_HOST;
    expected = directives(devServerCsp(shipped, hmrSources(devServerPorts(String(port)))));

    // SvelteKit reads svelte.config.js from the working directory.
    process.chdir(desktop);
    const { createServer } = await loadVite();
    server = await createServer({
      configFile: join(desktop, 'vite.config.js'),
      logLevel: 'error',
      // Not the running app's dependency cache, socket or watcher.
      cacheDir,
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { ws: false, watch: null },
    });
    await server.listen();
  });
  after(async () => {
    await server?.close();
    process.chdir(cwd);
    rmSync(cacheDir, { recursive: true, force: true, maxRetries: 5 });
  });

  test('the app page has the dev policy, with a hash for each inline script', async () => {
    for (const path of ['/', '/?devMocks=1', '/no/such/route']) {
      const page = await get(port, path, { accept: 'text/html' });
      assert.match(String(page.headers['content-type']), /^text\/html/, path);
      assert.ok(page.csp, `${path}: no Content-Security-Policy header`);
      const policy = directives(page.csp);
      const scripts = [...page.body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, text]) => sha(text));
      assert.ok(scripts.length > 0, `${path}: SvelteKit's start script is in the page`);
      for (const [name, sources] of Object.entries(expected))
        assert.deepEqual(policy[name], name === 'script-src' ? [...sources, ...scripts] : sources, `${path}: ${name}`);
      assert.deepEqual(Object.keys(policy), Object.keys(expected), path);
    }
  });

  test('the page is sent whole although SvelteKit gives it an ETag', async () => {
    const first = await get(port, '/', { accept: 'text/html' });
    const again = await get(port, '/', { accept: 'text/html', 'if-none-match': String(first.headers.etag) });
    assert.equal(again.status, 200);
    assert.ok(again.csp?.includes("'sha256-"));
  });

  test('every chunk has the policy: the client, modules, a worker, styles, assets', async () => {
    const paths = {
      '/@vite/client': 200,
      '/src/routes/+layout.ts': 200,
      '/src/lib/workspace/json.worker.ts?worker_file&type=module': 200,
      '/src/app.css': 200,
      '/favicon.png': 200,
    };
    for (const [path, status] of Object.entries(paths)) {
      const r = await get(port, path, { accept: '*/*' });
      assert.equal(r.status, status, path);
      assert.deepEqual(directives(String(r.csp)), expected, path);
    }
  });
});

describe('the built style sheets of apps/desktop', () => {
  const cwd = process.cwd();
  after(() => process.chdir(cwd));

  /** Every style sheet the app imports, bare or by path, and the design system's fonts. */
  const imports = () => {
    const src = join(desktop, 'src');
    const found = new Set();
    for (const file of readdirSync(src, { recursive: true })) {
      if (!/\.(ts|svelte)$/.test(file) || /\.test\.ts$/.test(file)) continue;
      const path = join(src, file);
      for (const [, spec] of readFileSync(path, 'utf8').matchAll(
        /^\s*import ['"]([^'"]+\.css|@fontsource[^'"]*|@monolith\/design-system\/fonts)['"]/gm,
      ))
        found.add(spec.startsWith('.') ? resolve(dirname(path), spec).replaceAll('\\', '/') : spec);
    }
    return [...found];
  };

  /** Builds them in memory with `limit` (not through SvelteKit, whose build writes files). */
  const build = async (limit) => {
    const vite = await loadVite();
    const tailwind = createRequire(join(desktop, 'package.json')).resolve('@tailwindcss/vite');
    const entry = join(desktop, 'style-sheets.virtual.js');
    const { output } = await vite.build({
      configFile: false,
      root: desktop,
      logLevel: 'error',
      plugins: [
        (await import(pathToFileURL(tailwind).href)).default(),
        {
          name: 'style-sheets',
          resolveId: (id) => (id === entry ? entry : null),
          load: (id) =>
            id === entry ? imports().map((spec) => `import ${JSON.stringify(spec)};`).join('\n') : null,
        },
      ],
      build: { write: false, assetsInlineLimit: limit, rolldownOptions: { input: entry } },
    });
    return {
      css: output
        .filter((file) => file.fileName.endsWith('.css'))
        .map((file) => String(file.source))
        .join('\n'),
      files: output.map((file) => file.fileName),
    };
  };
  /** The font families with a `data:` source: the CSP's font-src refuses them. */
  const inlined = (css) =>
    [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)]
      .filter(([, rule]) => /url\(\s*["']?data:/i.test(rule))
      .map(([, rule]) => /font-family:\s*["']?([^;"']+)/.exec(rule)?.[1]);

  test('no font is inlined: font-src has no data:', async () => {
    assert.ok(!directives(shipped)['font-src'].includes('data:'));
    process.chdir(desktop);
    const { loadConfigFromFile } = await loadVite();
    const env = { command: 'build', mode: 'production' };
    const { config } = await loadConfigFromFile(env, join(desktop, 'vite.config.js'));
    const { css, files } = await build(config.build?.assetsInlineLimit);
    assert.deepEqual(inlined(css), []);
    assert.ok(/@font-face/.test(css) && css.includes('KaTeX_Size3') && /Geist/.test(css));
    assert.ok(files.some((file) => /KaTeX_Size3-Regular.*\.woff2$/.test(file)), 'the font is a file');
    // Control: the check sees what Vite does by itself.
    assert.ok(inlined((await build(undefined)).css).includes('KaTeX_Size3'));
  });
});
