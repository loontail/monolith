#!/usr/bin/env node
// The Monolith quality gate. CI runs this same script on Windows and macOS.
//
// Runs these steps in order, prints one PASS/FAIL/SKIP/WARN line per step with its time and a
// summary at the end. A failing step does not stop the run; the exit code is 1 when any step
// failed, 2 on a usage error.
//
//   fmt              cargo fmt --all --check
//   clippy           cargo clippy --workspace --all-targets -- -D warnings
//   cross-clippy     node scripts/cross-clippy.mjs: the same clippy for the other desktop OS
//                    (x86_64-pc-windows-msvc from macOS or Linux, aarch64-apple-darwin from
//                    Windows), type check only
//   cargo-test       builds the viewer pages (pnpm -C apps/desktop/src-viewers build), then
//                    cargo test --workspace, so the desktop tests check this source's pages
//   deny             cargo deny check (deny.toml: licenses, advisories, bans, sources)
//   lint             pnpm -C apps/desktop lint
//   svelte-check     pnpm -C apps/desktop check
//   js-test          pnpm -C apps/desktop test
//   script-test      node --test scripts/*.test.mjs (the gate's own helpers)
//   npm-licenses     node scripts/check-npm-licenses.mjs: pnpm -r licenses list --prod --json
//                    for every workspace project against deny.toml's allow list
//   gitleaks         gitleaks git --redact --no-banner over the whole history (.gitleaks.toml)
//   scan-sensitive   node scripts/scan-sensitive.mjs over the tracked files
//   cli-drift        node scripts/cli-strings.mjs --check: reads the installed claude's
//                    embedded JavaScript (never runs it); WARN when no fixtures/claude/<version>
//                    folder exists for its version, FAIL when that folder's cli-strings.json
//                    differs from the binary, SKIP without a binary
//   plugin-validate  claude plugin validate --strict --json on plugins/claude-bridge, only when
//                    that template exists and an at-gate Claude CLI is found with the clean
//                    environment and the sandbox profile; otherwise SKIP. Never starts a session.
//
// A pnpm step whose package script does not exist fails. A missing tool fails its step
// (gitleaks included). The advisory database is always fetched; offline, the deny step fails.
// The PATH of the user's own environment (Windows: the registry's; macOS and Linux: the login
// shell's) is appended first, so tools installed after this shell started are found; entries
// this process already has keep precedence. Tools are taken from PATH only, never from the
// current folder.
//
// Usage: node scripts/check.mjs [--only <steps>] [--skip <steps>] [--fast] [--list]
//
// <steps> is a comma- or space-separated list of step names. --fast skips cargo-test, deny,
// js-test and script-test. --list prints the steps and exits.

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { claudeInvocationKind, parseJsonOutput, SANDBOX_PROFILE_ID, childEnvironment } from './lib/dev-env.mjs';
import { selectClaudeExecutable } from './lib/dev-claude.mjs';
import { assertScratchWorkingDirectory, devProfilePaths, initializeDevProfile, repoRoot, scratchRoot } from './lib/dev-paths.mjs';
import { appendPath, runCaptured, runEchoed, which } from './lib/dev-process.mjs';
import { userDefaultEnvironment } from './lib/user-env.mjs';

const USAGE = 'Usage: node scripts/check.mjs [--only <steps>] [--skip <steps>] [--fast] [--list]';

/** The steps in order: name, whether --fast keeps it, and the command it stands for. */
export const STEPS = [
  { name: 'fmt', inFast: true, command: 'cargo fmt --all --check' },
  { name: 'clippy', inFast: true, command: 'cargo clippy --workspace --all-targets -- -D warnings' },
  { name: 'cross-clippy', inFast: true, command: 'node scripts/cross-clippy.mjs' },
  { name: 'cargo-test', inFast: false, command: 'pnpm -C apps/desktop/src-viewers build; cargo test --workspace' },
  { name: 'deny', inFast: false, command: 'cargo deny check' },
  { name: 'lint', inFast: true, command: 'pnpm -C apps/desktop lint' },
  { name: 'svelte-check', inFast: true, command: 'pnpm -C apps/desktop check' },
  { name: 'js-test', inFast: false, command: 'pnpm -C apps/desktop test' },
  { name: 'script-test', inFast: false, command: 'node --test scripts/*.test.mjs' },
  { name: 'npm-licenses', inFast: true, command: 'node scripts/check-npm-licenses.mjs' },
  { name: 'gitleaks', inFast: true, command: 'gitleaks git --redact --no-banner --config .gitleaks.toml .' },
  { name: 'scan-sensitive', inFast: true, command: 'node scripts/scan-sensitive.mjs' },
  { name: 'cli-drift', inFast: true, command: 'node scripts/cli-strings.mjs --check' },
  { name: 'plugin-validate', inFast: true, command: 'claude plugin validate plugins/claude-bridge --strict --json' },
];
const NAMES = STEPS.map((s) => s.name);

export class UsageError extends Error {}

/** The options of an argument list: { only, skip, fast, list, help }. */
export function parseArguments(argv) {
  const options = { only: [], skip: [], fast: false, list: false, help: false };
  for (let i = 0; i < argv.length; ) {
    const a = argv[i];
    if (a === '--') {
      i += 1;
      continue;
    }
    const eq = a.indexOf('=');
    const flag = a.startsWith('--') && eq > 0 ? a.slice(0, eq) : a;
    if (flag === '--only' || flag === '--skip') {
      const into = flag === '--only' ? options.only : options.skip;
      const words = [];
      if (eq > 0) {
        words.push(a.slice(eq + 1));
        i += 1;
      } else {
        for (i += 1; i < argv.length && !argv[i].startsWith('-'); i++) words.push(argv[i]);
      }
      let count = 0;
      for (const name of words.flatMap((w) => w.split(/[,\s]+/)).filter(Boolean)) {
        if (!NAMES.includes(name.toLowerCase())) throw new UsageError(`Unknown step '${name}'.`);
        into.push(name.toLowerCase());
        count += 1;
      }
      if (count === 0) throw new UsageError(`${flag} needs one or more step names.`);
      continue;
    }
    if (a === '--fast') options.fast = true;
    else if (a === '--list') options.list = true;
    else if (a === '--help' || a === '-h') options.help = true;
    else throw new UsageError(`Unknown argument '${a}'.`);
    i += 1;
  }
  return options;
}

/** The steps to run and the ones left out (with why), for `options`. */
export function selectSteps(options) {
  const selected = [];
  const notRun = [];
  for (const step of STEPS) {
    if (options.only.length > 0 && !options.only.includes(step.name)) continue;
    if (options.skip.includes(step.name)) notRun.push(`${step.name} (--skip)`);
    else if (options.fast && !step.inFast) notRun.push(`${step.name} (--fast)`);
    else selected.push(step);
  }
  return { selected, notRun };
}

export function listLines() {
  return STEPS.map((s) => `${s.name.padEnd(16)} ${s.command}${s.inFast ? '' : '  (skipped by --fast)'}`);
}

// --- output ------------------------------------------------------------------------------

const colours = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (text) => (colours ? `\x1b[${code}m${text}\x1b[0m` : text);
const cyan = paint('36');
const COLOUR = { PASS: paint('32'), SKIP: paint('33'), WARN: paint('33'), FAIL: paint('31') };
const seconds = (s) => `${s.toFixed(1).padStart(7)}s`;
const result = (status, detail = '') => ({ status, detail });

// --- steps -------------------------------------------------------------------------------

async function runTool(name, args, missing) {
  const exe = which(name);
  if (!exe) return result('FAIL', missing ?? `${name} was not found on PATH`);
  const r = await runEchoed(exe, args, { cwd: repoRoot });
  return r.status === 0 ? result('PASS') : result('FAIL', `${name} exited with ${r.status}`);
}

const runNode = (args) => runEchoed(process.execPath, args, { cwd: repoRoot });

function desktopScripts() {
  const manifest = JSON.parse(readFileSync(join(repoRoot, 'apps', 'desktop', 'package.json'), 'utf8'));
  return manifest.scripts ?? {};
}

function runDesktopScript(name) {
  if (!(name in desktopScripts())) return result('FAIL', `apps/desktop has no '${name}' script`);
  return runTool('pnpm', ['-C', 'apps/desktop', name]);
}

async function cargoTest() {
  // build.rs embeds apps/desktop/src-viewers/dist and the desktop tests check what it holds.
  // Built first: a missing or stale dist/ would be tested as if it were this source.
  const pages = await runTool('pnpm', ['-C', 'apps/desktop/src-viewers', 'build']);
  if (pages.status !== 'PASS') return result('FAIL', `viewer pages: ${pages.detail}`);
  return runTool('cargo', ['test', '--workspace']);
}

async function deny() {
  if (!which('cargo-deny')) return result('FAIL', 'cargo-deny was not found on PATH (cargo install --locked cargo-deny; it needs rustc 1.95+)');
  const cargo = which('cargo');
  if (!cargo) return result('FAIL', 'cargo was not found on PATH');
  const r = await runEchoed(cargo, ['deny', 'check'], { cwd: repoRoot });
  if (r.status === 0) return result('PASS');
  if (r.lines.some((line) => /failed to fetch advisory database/.test(line))) {
    return result('FAIL', 'could not fetch the RustSec advisory database (offline or blocked?); the gate does not pass without it');
  }
  return result('FAIL', `cargo deny check exited with ${r.status}`);
}

async function crossClippy() {
  const r = await runNode([join(repoRoot, 'scripts', 'cross-clippy.mjs')]);
  return r.status === 0 ? result('PASS') : result('FAIL', `cross-clippy.mjs exited with ${r.status}`);
}

async function scriptTest() {
  const r = await runNode(['--test', 'scripts/*.test.mjs']);
  return r.status === 0 ? result('PASS') : result('FAIL', `node --test exited with ${r.status}`);
}

async function npmLicenses() {
  const pnpm = which('pnpm');
  if (!pnpm) return result('FAIL', 'pnpm was not found on PATH');
  const r = await runNode([join(repoRoot, 'scripts', 'check-npm-licenses.mjs'), '--pnpm', pnpm]);
  return r.status === 0 ? result('PASS') : result('FAIL', `check-npm-licenses.mjs exited with ${r.status}`);
}

function gitleaks() {
  // --config explicitly: a GITLEAKS_CONFIG variable would otherwise replace the repository's rules.
  const args = ['git', '--redact', '--no-banner', '--config', join(repoRoot, '.gitleaks.toml'), '.'];
  const install = process.platform === 'win32' ? 'winget install Gitleaks.Gitleaks' : 'brew install gitleaks';
  return runTool('gitleaks', args, `gitleaks is not installed; install it, e.g. ${install}`);
}

async function scanSensitive() {
  const r = await runNode([join(repoRoot, 'scripts', 'scan-sensitive.mjs')]);
  return r.status === 0 ? result('PASS') : result('FAIL', `scan-sensitive.mjs exited with ${r.status}`);
}

async function cliDrift() {
  // What the installed CLI names against the fixtures of its version (scripts/cli-strings.mjs).
  const r = await runNode([join(repoRoot, 'scripts', 'cli-strings.mjs'), '--check']);
  const said = r.lines.join(' ').trim();
  if (r.status === 0) return result('PASS', said);
  if (r.status === 2) return result('SKIP', said);
  if (r.status === 3) return result('WARN', `${said}; record its scenarios (scrub-fixtures scenarios)`);
  return result('FAIL', `${said}; run node scripts/cli-strings.mjs`);
}

async function pluginValidate() {
  // Validates the bridge template with an at-gate CLI. Runs only the `plugin validate`
  // subcommand (never a session) with the docs/constraints.md Appendix B environment, the
  // never-signed-in sandbox profile and a cwd under the dev scratch folder.
  const plugin = join(repoRoot, 'plugins', 'claude-bridge');
  if (!existsSync(plugin)) return result('SKIP', 'no bridge plugin template at plugins/claude-bridge yet');
  const args = ['plugin', 'validate', plugin, '--strict', '--json'];
  if (claudeInvocationKind(args) !== 'subcommand') throw new Error('claude plugin validate is not classified as a read-only subcommand.');
  const { env: base } = await userDefaultEnvironment();
  const child = childEnvironment(base, { profile: devProfilePaths(SANDBOX_PROFILE_ID) });
  initializeDevProfile(child.profileId);
  const cwd = join(scratchRoot(), 'check-plugin-validate');
  assertScratchWorkingDirectory(cwd);
  mkdirSync(cwd, { recursive: true });
  let selected;
  try {
    selected = selectClaudeExecutable({ env: child.variables, cwd });
  } catch (e) {
    return result('SKIP', `no at-gate Claude CLI: ${e.message}`);
  }
  const r = runCaptured(selected.path, args, { env: child.variables, cwd });
  if (r.stdout) console.log(r.stdout.trimEnd());
  if (r.stderr) console.log(r.stderr.trimEnd());
  if (r.status !== 0) return result('FAIL', `claude ${selected.version} plugin validate exited with ${r.status}`);
  const report = parseJsonOutput(r.stdout);
  if (report?.success !== true) return result('FAIL', `claude ${selected.version} plugin validate did not report success`);
  return result('PASS', `claude ${selected.version}`);
}

const RUN = {
  fmt: () => runTool('cargo', ['fmt', '--all', '--check']),
  clippy: () => runTool('cargo', ['clippy', '--workspace', '--all-targets', '--', '-D', 'warnings']),
  'cross-clippy': crossClippy,
  'cargo-test': cargoTest,
  deny,
  lint: () => runDesktopScript('lint'),
  'svelte-check': () => runDesktopScript('check'),
  'js-test': () => runDesktopScript('test'),
  'script-test': scriptTest,
  'npm-licenses': npmLicenses,
  gitleaks,
  'scan-sensitive': scanSensitive,
  'cli-drift': cliDrift,
  'plugin-validate': pluginValidate,
};

/** Appends the PATH of the user's own environment to this process's (see the header). */
async function updatePathFromUserEnvironment() {
  try {
    const { env } = await userDefaultEnvironment();
    const extra = env.get('PATH');
    if (extra) process.env.PATH = appendPath(process.env.PATH, extra);
  } catch (e) {
    console.error(`check: the PATH of your environment was not read: ${e.message}`);
  }
}

async function main(argv) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    console.error(e.message);
    console.error(USAGE);
    console.error(`Steps: ${NAMES.join(', ')}`);
    return 2;
  }
  if (options.help) {
    const text = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
    console.log(
      text
        .slice(0, text.findIndex((line) => !line.startsWith('//')))
        .map((line) => line.replace(/^\/\/ ?/, ''))
        .join('\n'),
    );
    return 0;
  }
  if (options.list) {
    for (const line of listLines()) console.log(line);
    return 0;
  }
  await updatePathFromUserEnvironment();
  const { selected, notRun } = selectSteps(options);
  const results = [];
  const started = performance.now();
  for (const [index, step] of selected.entries()) {
    console.log('');
    console.log(cyan(`==> [${index + 1}/${selected.length}] ${step.name}: ${step.command}`));
    const at = performance.now();
    let outcome;
    try {
      outcome = await RUN[step.name]();
    } catch (e) {
      outcome = result('FAIL', `error: ${e.message}`);
    }
    const entry = { name: step.name, ...outcome, seconds: (performance.now() - at) / 1000 };
    results.push(entry);
    console.log(COLOUR[entry.status](line(entry)));
  }
  const count = (status) => results.filter((r) => r.status === status).length;
  console.log('');
  console.log(cyan('==> Summary'));
  for (const entry of results) console.log(line(entry));
  if (notRun.length > 0) console.log(`Not run: ${notRun.join(', ')}`);
  const failed = count('FAIL');
  const verdict = `check: ${failed > 0 ? 'FAILED' : 'PASSED'} (${count('PASS')} passed, ${failed} failed, ${count('SKIP')} skipped, ${count('WARN')} warned) in ${seconds((performance.now() - started) / 1000).trim()}`;
  console.log(failed > 0 ? COLOUR.FAIL(verdict) : COLOUR.PASS(verdict));
  return failed > 0 ? 1 : 0;
}

function line(entry) {
  const text = `${entry.status}  ${entry.name.padEnd(16)}${seconds(entry.seconds)}`;
  return entry.detail ? `${text}  ${entry.detail}` : text;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`check: ${e.message}`);
      process.exitCode = 1;
    },
  );
}
