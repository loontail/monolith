#!/usr/bin/env node
// Puts Monolith's native helpers next to the app's executable: the relay everywhere, and on
// Windows the bundled ConPTY.
//
// Monolith gives git's SSH the relay (monolith-relay) as SSH_ASKPASS for an operation the user
// started (the Prompt dialog), and on Windows starts every terminal in the bundled ConPTY
// (conpty.dll with x64/ and arm64/ OpenConsole.exe). They sit next to the app's executable,
// built for the same machine.
//
// 0. The target is TAURI_ENV_TARGET_TRIPLE (set by the Tauri CLI) or the rustc host
//    (rustc --print host-tuple). Supported: x86_64-pc-windows-msvc, aarch64-pc-windows-msvc,
//    aarch64-apple-darwin, x86_64-apple-darwin, x86_64-unknown-linux-gnu and
//    aarch64-unknown-linux-gnu; anything else fails.
// 1. Windows targets: scripts/fetch-conpty.mjs's check verifies the pinned ConPTY package files
//    in the cache (pinned SHA-256, on every run) and downloads them first when the cache is
//    empty or lacks a file. Nothing unverified is ever copied.
// 2. cargo builds monolith-relay (debug, or release with --release). For a Windows arm64
//    bundle, or a bundle for a target other than the host, it builds with --target <triple>
//    (output in <target>/<triple>/<profile>/); the Rust target must be installed.
// 3. Windows: the verified ConPTY files for the host's machine (the win-x64 or the win-arm64
//    conpty.dll as conpty.dll, plus both OpenConsole.exe builds) are copied to
//    <target>/<profile>/, the folder of monolith.exe for `pnpm dev` and `cargo run` (the relay
//    is built there already, on every OS). Without --bundle the target must be the host.
// 4. With --bundle (the installer build): the relay is staged as
//    apps/desktop/src-tauri/binaries/monolith-relay-<target triple>[.exe] (bundle.externalBin:
//    Tauri looks for the name with the target triple and puts it next to the executable without
//    it), and for Windows the ConPTY files for the target's machine under
//    apps/desktop/src-tauri/native/ (bundle.resources); see tauri.bundle.conf.json.
//
// Fail closed: every copied ConPTY file is hashed again against its pin
// (scripts/lib/conpty-pins.json), the staged relay must be byte-identical to the one cargo
// built, and the machine of the copied conpty.dll and the staged relay (PE, Mach-O or ELF
// header) must be the one they are for. A file that fails is deleted and the script stops.
//
// Offline with an empty cache (or, on an arm64 host, a cache without the win-arm64 conpty.dll)
// the ConPTY step is skipped with a warning (Monolith then falls back to the inbox ConPTY and
// says so), except with --bundle, where it fails. A verification failure always fails.
//
// Usage: node scripts/prepare-native.mjs [--release] [--bundle]
// The cache root is MONOLITH_CONPTY_CACHE or <dev root>/cache/conpty; the target folder is
// CARGO_TARGET_DIR or <repo>/target.

import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { conptyPin, fetchConpty, sha256 } from './lib/conpty.mjs';
import { devRoot, repoRoot } from './lib/dev-paths.mjs';
import { which } from './lib/dev-process.mjs';

/**
 * Supported targets: the executable format and machine of their binaries, and for Windows the
 * cache path of their conpty.dll (both OpenConsole.exe builds ship for either). `crossFolder`:
 * a bundle always builds with --target.
 */
export const TARGETS = {
  'x86_64-pc-windows-msvc': { os: 'windows', arch: 'x64', format: 'pe', machine: 0x8664, conptyDll: 'conpty.dll' },
  'aarch64-pc-windows-msvc': { os: 'windows', arch: 'arm64', format: 'pe', machine: 0xaa64, conptyDll: 'win-arm64/conpty.dll', crossFolder: true },
  'aarch64-apple-darwin': { os: 'macos', arch: 'arm64', format: 'macho', machine: 0x0100000c },
  'x86_64-apple-darwin': { os: 'macos', arch: 'x64', format: 'macho', machine: 0x01000007 },
  'x86_64-unknown-linux-gnu': { os: 'linux', arch: 'x64', format: 'elf', machine: 0x3e },
  'aarch64-unknown-linux-gnu': { os: 'linux', arch: 'arm64', format: 'elf', machine: 0xb7 },
};

const say = (text) => console.log(`prepare-native: ${text}`);

export function targetOf(triple, what) {
  const target = TARGETS[triple];
  if (!target) throw new Error(`unsupported ${what} '${triple}'; supported: ${Object.keys(TARGETS).sort().join(', ')}`);
  return target;
}

/**
 * The executable format and machine of a binary's header: PE (the file header's Machine),
 * Mach-O (the 64-bit header's cputype) or ELF (e_machine). Throws for anything else.
 */
export function machineOf(head, path = 'the file') {
  if (head.length >= 0x40 && head.readUInt16LE(0) === 0x5a4d) {
    const pe = head.readUInt32LE(0x3c);
    if (pe + 6 > head.length) throw new Error(`${path} is not a PE file (bad e_lfanew)`);
    if (head.readUInt32LE(pe) !== 0x00004550) throw new Error(`${path} is not a PE file (no PE signature)`);
    return { format: 'pe', machine: head.readUInt16LE(pe + 4) };
  }
  if (head.length >= 8 && head.readUInt32LE(0) === 0xfeedfacf) return { format: 'macho', machine: head.readUInt32LE(4) };
  if (head.length >= 20 && head.readUInt32BE(0) === 0x7f454c46) {
    const little = head[5] === 1;
    return { format: 'elf', machine: little ? head.readUInt16LE(18) : head.readUInt16BE(18) };
  }
  throw new Error(`${path} is not a PE, 64-bit Mach-O or ELF executable`);
}

function readHead(path) {
  const fd = openSync(path, 'r');
  try {
    const head = Buffer.alloc(4096);
    return head.subarray(0, readSync(fd, head, 0, head.length, 0));
  } finally {
    closeSync(fd);
  }
}

/** Fail closed: a copy that failed a check is not left behind. */
function removeFailed(path, message) {
  rmSync(path, { force: true });
  throw new Error(message);
}

function assertMachine(path, target, triple) {
  let found;
  try {
    found = machineOf(readHead(path), path);
  } catch (e) {
    removeFailed(path, e.message);
  }
  if (found.format !== target.format || found.machine !== target.machine) {
    const hex = (n) => `0x${n.toString(16).toUpperCase()}`;
    removeFailed(path, `${path} is built for ${found.format} machine ${hex(found.machine)}, not ${triple} (${hex(target.machine)})`);
  }
}

/** The target's conpty.dll as conpty.dll and both OpenConsole.exe builds, each hashed again after the copy. */
function copyConptyFiles(from, to, target, triple) {
  const layout = [
    ['conpty.dll', target.conptyDll],
    ['x64/OpenConsole.exe', 'x64/OpenConsole.exe'],
    ['arm64/OpenConsole.exe', 'arm64/OpenConsole.exe'],
  ];
  for (const [name, source] of layout) {
    const pin = conptyPin(source);
    const dest = join(to, name);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(from, pin.path), dest);
    const hash = sha256(dest);
    if (hash !== pin.sha256) removeFailed(dest, `the copy ${dest} does not match the pinned SHA-256 of ${pin.path} (${hash})`);
  }
  assertMachine(join(to, 'conpty.dll'), target, triple);
}

function run(file, args) {
  const r = spawnSync(file, args, { cwd: repoRoot, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', windowsHide: true });
  if (r.error) throw new Error(`cannot run ${file}: ${r.error.message}`);
  return r;
}

async function main(argv) {
  const release = argv.includes('--release');
  const bundle = argv.includes('--bundle');
  const unknown = argv.filter((a) => a !== '--release' && a !== '--bundle');
  if (unknown.length > 0) throw new Error(`unknown argument ${unknown[0]}; usage: node scripts/prepare-native.mjs [--release] [--bundle]`);
  const profile = release ? 'release' : 'debug';
  const targetRoot = process.env.CARGO_TARGET_DIR ? resolve(process.env.CARGO_TARGET_DIR) : join(repoRoot, 'target');
  const outDir = join(targetRoot, profile);
  const tauriDir = join(repoRoot, 'apps', 'desktop', 'src-tauri');
  const rustc = which('rustc');
  const cargo = which('cargo');
  if (!rustc || !cargo) throw new Error('rustc and cargo must be on PATH');

  // 0. Host and target.
  const hostRun = run(rustc, ['--print', 'host-tuple']);
  const hostTriple = hostRun.stdout.trim();
  if (hostRun.status !== 0 || !hostTriple) throw new Error('rustc --print host-tuple failed');
  const host = targetOf(hostTriple, 'rustc host');
  const targetTriple = process.env.TAURI_ENV_TARGET_TRIPLE?.trim() || hostTriple;
  const target = targetOf(targetTriple, 'target');
  if (!bundle && targetTriple !== hostTriple) {
    throw new Error(
      `the target is ${targetTriple} (TAURI_ENV_TARGET_TRIPLE), but without --bundle the helpers go next to the host build (${hostTriple}) in ${outDir}`,
    );
  }
  say(`host ${hostTriple}, target ${targetTriple}`);

  // 1. Verified ConPTY files (Windows only).
  let conptyDir = null;
  if (target.os === 'windows') {
    const cacheRoot = process.env.MONOLITH_CONPTY_CACHE || join(devRoot(), 'cache', 'conpty');
    const fetched = await fetchConpty(cacheRoot);
    if (fetched.code === 0) {
      conptyDir = fetched.dir;
      say(`ConPTY verified in ${conptyDir}`);
    } else if (fetched.code === 2 && !bundle) {
      say('WARNING: the ConPTY package could not be downloaded (offline?); terminals will use the inbox ConPTY');
    } else {
      throw new Error(`the ConPTY files could not be verified (fetch-conpty exit code ${fetched.code})`);
    }
    if (bundle && !existsSync(join(conptyDir, target.conptyDll))) {
      throw new Error(`${target.conptyDll} for ${targetTriple} is not in the verified cache ${conptyDir} (offline?)`);
    }
  }

  // 2. The relay.
  const cargoArgs = ['build', '-p', 'monolith-relay'];
  if (release) cargoArgs.push('--release');
  let relayDir = outDir;
  if (bundle && (target.crossFolder || targetTriple !== hostTriple)) {
    const libDir = run(rustc, ['--print', 'target-libdir', '--target', targetTriple]);
    const lib = libDir.stdout.trim();
    if (libDir.status !== 0 || !lib || !existsSync(lib) || !statSync(lib).isDirectory()) {
      throw new Error(`the Rust target ${targetTriple} is not installed (rustup target add ${targetTriple})`);
    }
    cargoArgs.push('--target', targetTriple);
    relayDir = join(targetRoot, targetTriple, profile);
  }
  const built = spawnSync(cargo, cargoArgs, { cwd: repoRoot, stdio: 'inherit', windowsHide: true });
  if (built.status !== 0) throw new Error(`cargo ${cargoArgs.join(' ')} failed with exit code ${built.status}`);
  const relayName = target.os === 'windows' ? 'monolith-relay.exe' : 'monolith-relay';
  const relay = join(relayDir, relayName);
  if (!existsSync(relay)) throw new Error(`the relay was not built at ${relay}`);
  say(`relay built: ${relay}`);

  // 3. Next to monolith.exe (the host build).
  if (conptyDir && host.os === 'windows') {
    if (existsSync(join(conptyDir, host.conptyDll))) {
      copyConptyFiles(conptyDir, outDir, host, hostTriple);
      say(`ConPTY (${host.arch}) copied to ${outDir}`);
    } else {
      say(`WARNING: ${host.conptyDll} is not in the verified cache (offline?); terminals will use the inbox ConPTY`);
    }
  }

  // 4. Installer staging.
  if (bundle) {
    const binaries = join(tauriDir, 'binaries');
    mkdirSync(binaries, { recursive: true });
    const staged = join(binaries, `monolith-relay-${targetTriple}${target.os === 'windows' ? '.exe' : ''}`);
    copyFileSync(relay, staged);
    if (sha256(staged) !== sha256(relay) || statSync(staged).size !== statSync(relay).size) {
      removeFailed(staged, `the staged relay ${staged} differs from the built ${relay}`);
    }
    assertMachine(staged, target, targetTriple);
    if (target.os === 'windows') copyConptyFiles(conptyDir, join(tauriDir, 'native'), target, targetTriple);
    say(`staged the relay${target.os === 'windows' ? ' and the ConPTY files' : ''} for ${targetTriple} (${target.arch})`);
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`prepare-native: ${e.message}`);
      process.exitCode = 1;
    },
  );
}
