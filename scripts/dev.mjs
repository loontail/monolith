#!/usr/bin/env node
// `pnpm dev`: the desktop app in development mode (`pnpm -C apps/desktop tauri dev`).
//
// Without DARDANUS_DEV_PORT it runs exactly that command (Vite on 1420). With
// DARDANUS_DEV_PORT=<port> (roadmap 2.1: a second app beside the user's) Vite listens on
// <port> with HMR on <port>+1 (apps/desktop/vite.config.js reads the same variable), and
// `tauri dev --config` points the devUrl and the dev CSP at them; the override file goes
// to target/dev-ports/. Other arguments are passed on to `tauri dev` unchanged.
//
//   pnpm dev [<tauri dev arguments>]
//   scripts\clean-env.ps1 -- DARDANUS_HOME=<root> DARDANUS_DEV_PORT=1441 pnpm dev

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devServerPorts, tauriDevOverride } from './lib/dev-ports.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** pnpm itself: the one running this script when there is one (its JS entry or its exe). */
function pnpmCommand(args) {
  const exec = process.env.npm_execpath;
  if (exec && /\.[cm]?js$/i.test(extname(exec))) return { file: process.execPath, args: [exec, ...args] };
  if (exec && /^pnpm(\.exe)?$/i.test(exec.split(/[\\/]/).pop() ?? '')) return { file: exec, args };
  return { file: 'pnpm', args, shell: true };
}

let ports;
try {
  ports = devServerPorts(process.env.DARDANUS_DEV_PORT);
} catch (e) {
  console.error(`dev: ${e.message}`);
  process.exit(2);
}

const tauriArgs = ['-C', 'apps/desktop', 'tauri', 'dev'];
if (ports.isolated) {
  const conf = JSON.parse(readFileSync(join(root, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const override = tauriDevOverride(ports.port, conf.app.security.devCsp);
  const dir = join(root, 'target', 'dev-ports');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `tauri.dev-port-${ports.port}.json`);
  writeFileSync(file, `${JSON.stringify(override, null, 2)}\n`);
  tauriArgs.push('--config', file);
  console.log(`dev: Vite on ${ports.port}, HMR on ${ports.hmrPort} (DARDANUS_DEV_PORT); devUrl ${override.build.devUrl}`);
}
const command = pnpmCommand([...tauriArgs, ...process.argv.slice(2)]);

const child = spawn(command.file, command.args, { cwd: root, stdio: 'inherit', shell: command.shell ?? false });
// Ctrl+C reaches the whole console: wait for tauri to wind down instead of leaving first.
process.on('SIGINT', () => {});
child.on('error', (e) => {
  console.error(`dev: cannot start pnpm: ${e.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
