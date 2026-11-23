import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
// `vitest/config` is vite's defineConfig plus the `test` block.
import { defineConfig } from 'vitest/config';
// @ts-expect-error type error without @types/node package
import process from 'node:process';
import { devServerPorts } from '../../scripts/lib/dev-ports.mjs';

const host = process.env.TAURI_DEV_HOST;
// DARDANUS_DEV_PORT moves Vite (and HMR to the next port) for a second app beside the
// user's (scripts/dev.mjs, roadmap 2.1). Unset, nothing changes: 1420, with HMR on the same
// port (on 1421 only with TAURI_DEV_HOST).
const { port, hmrPort, isolated } = devServerPorts(process.env.DARDANUS_DEV_PORT);

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [tailwindcss(), sveltekit()],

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
        ? // Its own socket, bound to loopback like the server (the devCsp override allows it).
          { host: '127.0.0.1', port: hmrPort }
        : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ['**/src-tauri/**'],
    },
  },

  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
}));
