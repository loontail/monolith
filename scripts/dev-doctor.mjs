#!/usr/bin/env node
// Checks the Monolith development environment.
//
// Prints one line per item with OK / MISSING / WARN / FAIL:
//   - toolchain: rustc (>= 1.93, the host this OS builds on: x86_64-pc-windows-msvc,
//     *-apple-darwin, *-unknown-linux-gnu), cargo, the native build tools (MSVC Build Tools on
//     Windows, the Xcode Command Line Tools on macOS), Node (LTS), pnpm, git, gitleaks,
//     cargo-deny, and on Windows the WebView2 Runtime;
//   - Claude Code: every install found (PATH order, the npm package, the native install) with
//     its version; exactly one install at or above the version gate expected;
//   - dev profiles (default spike-a and spike-b): signed in with authMethod claude.ai in their
//     own config folder (read through `claude auth status` with the clean spawn environment;
//     nothing else from its output is printed).
// No model calls are made. Exit code 1 when a required item is missing.
//
// Usage: node scripts/dev-doctor.mjs [<profile id> ...]

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { childEnvironment, compareVersions, GATE_VERSION, SANDBOX_PROFILE_ID } from './lib/dev-env.mjs';
import { assertDevProfileSignedIn, claudeInstallCandidates, claudeVersion, isClaudeLauncher } from './lib/dev-claude.mjs';
import { devProfilePaths, initializeDevProfile, scratchRoot } from './lib/dev-paths.mjs';
import { spawnPlan, which } from './lib/dev-process.mjs';
import { userDefaultEnvironment } from './lib/user-env.mjs';
import { regQueryValues } from './lib/windows.mjs';

let failed = false;
const colours = process.stdout.isTTY && !process.env.NO_COLOR;
const COLOUR = { OK: '32', WARN: '33' };

function report(state, item, detail = '') {
  const line = `${state.padEnd(8)} ${item.padEnd(22)} ${detail}`;
  console.log(colours ? `\x1b[${COLOUR[state] ?? '31'}m${line}\x1b[0m` : line);
  if (state === 'MISSING' || state === 'FAIL') failed = true;
}

/** The first line a tool prints for `args`, or null when it is not on PATH. */
function toolOutput(name, args) {
  const exe = which(name);
  if (!exe) return null;
  const plan = spawnPlan(exe, args);
  const r = spawnSync(plan.file, plan.args, { ...plan.options, encoding: 'utf8', windowsHide: true });
  return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
}

const firstLine = (text) => (text ? text.split(/\r?\n/)[0] : text);

/** The host triple rustc must have on this OS. */
const HOST = {
  win32: { test: (h) => h === 'x86_64-pc-windows-msvc', name: 'x86_64-pc-windows-msvc', install: 'install rustup (stable, MSVC host)' },
  darwin: { test: (h) => h.endsWith('-apple-darwin'), name: '*-apple-darwin', install: 'install rustup' },
  linux: { test: (h) => h.endsWith('-unknown-linux-gnu'), name: '*-unknown-linux-gnu', install: 'install rustup' },
}[process.platform];

/** The toolchain lines (exported for a run that starts no claude). */
export function toolchain() {
  const rustc = toolOutput('rustc', ['-vV']);
  if (rustc) {
    const version = /release: (\d+\.\d+\.\d+)/.exec(rustc)?.[1] ?? '0.0.0';
    const host = /host: (\S+)/.exec(rustc)?.[1] ?? '';
    if (compareVersions(version, '1.93.0') >= 0 && HOST?.test(host)) report('OK', 'rustc', `${version} (${host})`);
    else report('FAIL', 'rustc', `${version} (${host}); need >= 1.93 and host ${HOST?.name ?? 'a supported OS'}`);
  } else {
    report('MISSING', 'rustc', HOST?.install ?? 'install rustup');
  }
  const cargo = firstLine(toolOutput('cargo', ['--version']));
  report(cargo ? 'OK' : 'MISSING', 'cargo', cargo ?? '');
  if (process.platform === 'win32') {
    const vswhere = join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const vc = existsSync(vswhere)
      ? spawnSync(vswhere, ['-all', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], {
          encoding: 'utf8',
          windowsHide: true,
        }).stdout.trim()
      : '';
    if (vc) report('OK', 'MSVC Build Tools', 'VC x86/x64 tools present');
    else report('MISSING', 'MSVC Build Tools', 'install "Desktop development with C++"');
  } else if (process.platform === 'darwin') {
    const r = spawnSync('/usr/bin/xcode-select', ['-p'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim()) report('OK', 'Xcode CLT', r.stdout.trim());
    else report('MISSING', 'Xcode CLT', 'xcode-select --install');
  }
  const lts = process.release.lts;
  report(lts ? 'OK' : 'WARN', 'node', lts ? `${process.version} (LTS ${lts})` : `${process.version} is not an LTS release`);
  for (const [name, args] of [
    ['pnpm', ['--version']],
    ['git', ['--version']],
    ['gitleaks', ['version']],
  ]) {
    const v = firstLine(toolOutput(name, args));
    report(v ? 'OK' : 'MISSING', name, v ?? '');
  }
  const deny = which('cargo') && which('cargo-deny') ? firstLine(toolOutput('cargo', ['deny', '--version'])) : null;
  report(deny ? 'OK' : 'MISSING', 'cargo-deny', deny ?? 'cargo install --locked cargo-deny');
  if (process.platform === 'win32') {
    let webview = null;
    for (const key of [
      'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
      'HKCU\\Software\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    ]) {
      webview ??= regQueryValues(key).get('pv')?.value ?? null;
    }
    report(webview ? 'OK' : 'MISSING', 'WebView2 Runtime', webview ?? '');
  }
}

async function claude(profiles) {
  // Versions are read with the clean environment of the sandbox profile.
  const { env: base, warning } = await userDefaultEnvironment();
  if (warning) report('WARN', 'user environment', warning);
  const child = childEnvironment(base, { profile: devProfilePaths(SANDBOX_PROFILE_ID) });
  initializeDevProfile(child.profileId);
  const scratch = scratchRoot();
  mkdirSync(scratch, { recursive: true });
  const installs = claudeInstallCandidates(child.variables);
  const atGate = [];
  for (const path of installs) {
    if (isClaudeLauncher(path)) {
      report('WARN', 'claude install', `${path} (launcher or shim, not run)`);
      continue;
    }
    let version = null;
    try {
      version = claudeVersion(path, child.variables, scratch);
    } catch {
      version = null;
    }
    const ok = version && compareVersions(version, GATE_VERSION) >= 0;
    if (ok) atGate.push(path);
    report(ok ? 'OK' : 'WARN', 'claude install', `${path} (${version ?? 'unreadable'})`);
  }
  if (installs.length === 0) report('MISSING', 'claude', 'no claude found');
  else if (atGate.length === 0) report('FAIL', 'claude gate', `no install at or above ${GATE_VERSION}`);
  else if (installs.length > 1) report('WARN', 'claude installs', `${installs.length} installs found; keep one (U1)`);
  else report('OK', 'claude gate', `one install at or above ${GATE_VERSION}`);

  if (atGate.length === 0) return;
  for (const id of profiles) {
    try {
      const paths = devProfilePaths(id);
      if (!existsSync(paths.configDir)) {
        report('MISSING', `profile ${id}`, `not created; run node scripts/login-profile.mjs ${id}`);
        continue;
      }
      const env = childEnvironment(base, { profile: paths });
      assertDevProfileSignedIn({ exe: atGate[0], env: env.variables, paths, cwd: scratch });
      report('OK', `profile ${id}`, 'signed in (authMethod claude.ai, own config folder)');
    } catch (e) {
      report('FAIL', `profile ${id}`, e.message);
    }
  }
}

async function main(argv) {
  const profiles = argv.length > 0 ? argv : ['spike-a', 'spike-b'];
  toolchain();
  await claude(profiles);
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`dev-doctor: ${e.message}`);
      process.exitCode = 1;
    },
  );
}
