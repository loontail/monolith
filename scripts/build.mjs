#!/usr/bin/env node
// `pnpm build`: the release bundle of this OS, `tauri build` with its bundle config:
// tauri.bundle.conf.json on Windows (the NSIS installer, the bundled ConPTY) and
// tauri.bundle.macos.conf.json on macOS (the app and a dmg, ad-hoc signed, no ConPTY). Tauri
// merges it over tauri.conf.json and, on macOS, tauri.macos.conf.json. Other arguments go to
// `tauri build` unchanged.
//
//   pnpm build [<tauri build arguments>]

import { spawn } from 'node:child_process';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { bundleConfig } from './lib/bundle-config.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** pnpm itself: the one running this script when there is one (its JS entry or its exe). */
function pnpmCommand(args) {
  const exec = process.env.npm_execpath;
  if (exec && /\.[cm]?js$/i.test(extname(exec))) return { file: process.execPath, args: [exec, ...args] };
  if (exec && /^pnpm(\.exe)?$/i.test(exec.split(/[\\/]/).pop() ?? '')) return { file: exec, args };
  return { file: 'pnpm', args, shell: true };
}

let config;
try {
  config = bundleConfig(process.platform);
} catch (e) {
  console.error(`build: ${e.message}`);
  process.exit(2);
}
const command = pnpmCommand(['-C', 'apps/desktop', 'tauri', 'build', '--config', config, ...process.argv.slice(2)]);
const child = spawn(command.file, command.args, { cwd: root, stdio: 'inherit', shell: command.shell ?? false });
process.on('SIGINT', () => {});
child.on('error', (e) => {
  console.error(`build: cannot start pnpm: ${e.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
