#!/usr/bin/env node
// Storybook for the design system, with nothing sent anywhere: no telemetry, no crash reports, no
// check for a newer version. One program for Windows and macOS (no shell between).
//
//   node scripts/storybook.mjs dev [--port=<p>] [storybook's own options]
//     the dev server on 127.0.0.1:<p> (6106 by default), exactly there or not at all
//   node scripts/storybook.mjs build [storybook's own options]
//     the static build into storybook-static/
//
// `pnpm storybook -- --port=6230` and `pnpm build-storybook` run these.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(here, 'package.json'));

/** The port of the dev server when none is given: none of the app's (1420, 1421, 9222). */
export const DEFAULT_PORT = 6106;

const [mode, ...rest] = process.argv.slice(2).filter((a) => a !== '--');
if (mode !== 'dev' && mode !== 'build') {
  console.error('storybook: node scripts/storybook.mjs dev|build [--port=<p>] [options]');
  process.exit(2);
}

const port = rest.find((a) => a.startsWith('--port='))?.slice('--port='.length);
const own = rest.filter((a) => !a.startsWith('--port='));
const args =
  mode === 'dev'
    ? [
        'dev',
        '--port',
        String(port ?? DEFAULT_PORT),
        '--host',
        '127.0.0.1',
        '--exact-port',
        '--ci',
        '--no-version-updates',
        '--disable-telemetry',
        ...own,
      ]
    : ['build', '--output-dir', 'storybook-static', '--disable-telemetry', '--quiet', ...own];

const bin = join(dirname(require.resolve('storybook/package.json')), 'dist', 'bin', 'dispatcher.js');
const child = spawn(process.execPath, [bin, ...args], {
  cwd: here,
  stdio: 'inherit',
  env: {
    ...process.env,
    STORYBOOK_DISABLE_TELEMETRY: '1',
    STORYBOOK_ENABLE_CRASH_REPORTS: '0',
  },
});
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
