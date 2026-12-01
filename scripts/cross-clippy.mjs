#!/usr/bin/env node
// Clippy for the other desktop OS: on macOS or Linux it checks x86_64-pc-windows-msvc, on
// Windows aarch64-apple-darwin, so a change made on one machine is known to compile on the
// other before it is pushed. Only clippy's type check runs: nothing is linked, so the C and
// resource compilers that build scripts call are stand-ins that write empty outputs
// (target/cross-stubs/), and no Windows SDK or Xcode is needed.
//
//   node scripts/cross-clippy.mjs [--target <triple>] [<cargo clippy arguments>]
//
// Without arguments: `--workspace --all-targets -- -D warnings`, the gate's own clippy.
// The target's standard library comes from rust-toolchain.toml's `targets`.

import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { crossEnv, crossTarget, stubSource } from './lib/cross-stubs.mjs';
import { spawnPlan, which } from './lib/dev-process.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

let args = process.argv.slice(2);
let target = crossTarget(process.platform);
const at = args.indexOf('--target');
if (at >= 0) {
  target = args[at + 1];
  args = [...args.slice(0, at), ...args.slice(at + 2)];
}
if (!target) {
  console.error('cross-clippy: pass --target <triple>');
  process.exit(2);
}
if (args.length === 0) args = ['--workspace', '--all-targets', '--', '-D', 'warnings'];

const stubs = join(root, 'target', 'cross-stubs');
mkdirSync(stubs, { recursive: true });
const windowsHost = process.platform === 'win32';
const tools = {};
for (const tool of ['cc', 'ar', 'rc']) {
  const script = join(stubs, `${tool}.mjs`);
  writeFileSync(script, stubSource(tool));
  if (windowsHost) {
    // cc-rs and embed-resource start a program, not a script: a .cmd hands it to node.
    const cmd = join(stubs, `${tool}.cmd`);
    writeFileSync(cmd, `@"${process.execPath}" "${script}" %*\r\n`);
    tools[tool] = cmd;
  } else {
    writeFileSync(join(stubs, tool), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
    chmodSync(join(stubs, tool), 0o755);
    tools[tool] = join(stubs, tool);
  }
}

const env = { ...process.env, ...crossEnv(target, tools, stubs) };
// By its full path: Windows would look for a bare name in the current folder first.
const cargo = which('cargo');
if (!cargo) {
  console.error('cross-clippy: cargo was not found on PATH');
  process.exit(1);
}
console.log(`cross-clippy: ${target}`);
const plan = spawnPlan(cargo, ['clippy', '--target', target, ...args]);
const run = spawnSync(plan.file, plan.args, { ...plan.options, cwd: root, env, stdio: 'inherit' });
if (run.error) {
  console.error(`cross-clippy: cannot start cargo: ${run.error.message}`);
  process.exit(1);
}
process.exit(run.status ?? 1);
