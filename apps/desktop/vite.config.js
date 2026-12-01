import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
// `vitest/config` is vite's defineConfig plus the `test` block.
import { defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { devCsp, devServerCsp, hmrSources } from '../../scripts/lib/dev-csp.mjs';
import { devServerPorts } from '../../scripts/lib/dev-ports.mjs';
import { woff2Only } from '../../scripts/lib/woff2-only.mjs';

const host = process.env.TAURI_DEV_HOST;
// MONOLITH_DEV_PORT moves Vite (and HMR to the next port) for a second app beside the
// user's (scripts/dev.mjs). Unset, nothing changes: 1420, with HMR on the same
// port (on 1421 only with TAURI_DEV_HOST).
const ports = devServerPorts(process.env.MONOLITH_DEV_PORT);
const { port, hmrPort, isolated } = ports;
// The page's CSP in dev: the shipped policy plus the HMR socket (scripts/lib/dev-csp.mjs).
const tauriConf = JSON.parse(readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
// Tauri merges tauri.macos.conf.json over it on macOS, where the app's own protocols are
// `<scheme>://localhost` instead of Windows' `http://<scheme>.localhost`.
const macConf =
  process.platform === 'darwin'
    ? JSON.parse(readFileSync(new URL('./src-tauri/tauri.macos.conf.json', import.meta.url), 'utf8'))
    : null;
const policy = devServerCsp(
  macConf?.app?.security?.csp ?? tauriConf.app.security.csp,
  hmrSources(ports, host),
);

// https://vite.dev/config/
export default defineConfig(() => ({
  // KaTeX's fonts as woff2 alone: the webview never loads their woff and ttf copies.
  plugins: [devCsp(policy), woff2Only(), tailwindcss(), sveltekit()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port,
    strictPort: true,
    host: host || '127.0.0.1',
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: hmrPort,
        }
      : isolated
        ? // Its own socket, bound to loopback like the server (the dev CSP allows it).
          { host: '127.0.0.1', port: hmrPort }
        : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ['**/src-tauri/**'],
    },
    // The browser pane's chunks are read at the start: their first use would otherwise find new
    // dependencies, and the reload after it would close the page the user just opened.
    warmup: {
      clientFiles: [
        './src/lib/components/browser/BrowserTabView.svelte',
        './src/lib/components/settings/browser/BrowserPage.svelte',
        './src/lib/components/settings/browser/ProfilesPage.svelte',
      ],
    },
  },

  build: {
    // A font is always a file: the CSP's `font-src` has no `data:`, and Vite would inline
    // KaTeX's smallest font (checked by scripts/dev-csp.test.mjs).
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf|eot)$/i.test(file) ? false : undefined),
  },

  // Two kinds of tests: most render to a string or touch no component; `*.dom.test.ts` mount
  // components in a DOM, with Svelte's client build (the `browser` condition).
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts'],
          exclude: ['src/**/*.dom.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        resolve: { conditions: ['browser'] },
        test: { name: 'dom', include: ['src/**/*.dom.test.ts'], environment: 'happy-dom' },
      },
    ],
  },
}));
