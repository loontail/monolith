// License gate for production npm dependencies (docs/brief.md 12.4, 12.7).
//
// Runs `pnpm -r licenses list --prod --json` over every workspace project and checks each
// reported package against the license allow list of deny.toml (the same policy as
// `cargo deny check`). SPDX expressions are compared case-insensitively, with AND, OR,
// WITH and parentheses evaluated; anything that is not allowed, unknown or unparsable
// fails. Because pnpm 12 lists only the current project unless -r is given (B2 STK-74),
// every external direct production dependency of every workspace project must appear in
// the report, so a report that silently covers nothing fails.
//
// Usage: node scripts/check-npm-licenses.mjs [--pnpm <path to pnpm.cmd or pnpm.exe>]
// Exit code 0 when every package is allowed, 1 otherwise.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------------------
// SPDX expressions

const OPERATORS = new Set(['and', 'or', 'with']);
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9.+:-]*$/;

function tokenize(text) {
  return text
    .replace(/[()]/g, ' $& ')
    .split(/\s+/)
    .filter((token) => token !== '');
}

/**
 * Parses an SPDX license expression into a tree of
 * { type: 'license', id, exception? } | { type: 'and' | 'or', left, right }.
 * Operators are matched case-insensitively; WITH binds tighter than AND, AND tighter than OR.
 * Throws on anything that is not a well-formed expression.
 */
export function parseSpdx(text) {
  if (typeof text !== 'string' || text.trim() === '') throw new Error('empty license expression');
  const tokens = tokenize(text);
  let pos = 0;
  const peek = () => (pos < tokens.length ? tokens[pos] : null);
  const isOp = (token, op) => token !== null && token.toLowerCase() === op;

  function parseOr() {
    let left = parseAnd();
    while (isOp(peek(), 'or')) {
      pos++;
      left = { type: 'or', left, right: parseAnd() };
    }
    return left;
  }
  function parseAnd() {
    let left = parseWith();
    while (isOp(peek(), 'and')) {
      pos++;
      left = { type: 'and', left, right: parseWith() };
    }
    return left;
  }
  function parseWith() {
    const token = peek();
    if (token === '(') {
      pos++;
      const inner = parseOr();
      if (peek() !== ')') throw new Error(`missing ")" in "${text}"`);
      pos++;
      if (isOp(peek(), 'with')) throw new Error(`WITH must follow a license id in "${text}"`);
      return inner;
    }
    const id = parseId('license id');
    if (isOp(peek(), 'with')) {
      pos++;
      return { type: 'license', id, exception: parseId('exception id') };
    }
    return { type: 'license', id };
  }
  function parseId(what) {
    const token = peek();
    if (token === null || token === '(' || token === ')' || OPERATORS.has(token.toLowerCase()) || !ID_RE.test(token)) {
      throw new Error(`expected a ${what} at "${token ?? 'end'}" in "${text}"`);
    }
    pos++;
    return token;
  }

  const tree = parseOr();
  if (pos !== tokens.length) throw new Error(`unexpected "${tokens[pos]}" in "${text}"`);
  return tree;
}

function normalizeEntry(entry) {
  return entry.trim().split(/\s+/).join(' ').toLowerCase();
}

/** Builds the case-insensitive lookup set for an allow list such as deny.toml's. */
export function createAllowSet(allowList) {
  return new Set(allowList.map(normalizeEntry));
}

function isTreeAllowed(node, allowSet) {
  switch (node.type) {
    case 'or':
      return isTreeAllowed(node.left, allowSet) || isTreeAllowed(node.right, allowSet);
    case 'and':
      return isTreeAllowed(node.left, allowSet) && isTreeAllowed(node.right, allowSet);
    case 'license': {
      // "X+" means "X or any later version", so X itself may be chosen.
      const id = node.id.endsWith('+') ? node.id.slice(0, -1) : node.id;
      const key = node.exception ? `${id} with ${node.exception}` : id;
      return allowSet.has(key.toLowerCase());
    }
    default:
      return false;
  }
}

/**
 * Evaluates a license expression against the allow set.
 * Returns { allowed: boolean, error?: string }; a parse error is never allowed.
 */
export function evaluateLicense(expression, allowSet) {
  try {
    return { allowed: isTreeAllowed(parseSpdx(expression), allowSet) };
  } catch (error) {
    return { allowed: false, error: error.message };
  }
}

// ---------------------------------------------------------------------------------------
// deny.toml

function stripTomlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

/** Reads the `allow` array of the [licenses] table from deny.toml text. */
export function readDenyAllowList(tomlText) {
  const lines = tomlText.split(/\r?\n/).map(stripTomlComment);
  const start = lines.findIndex((line) => /^\s*\[licenses\]\s*$/.test(line));
  if (start < 0) throw new Error('deny.toml has no [licenses] table');
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*\[/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const section = lines.slice(start + 1, end).join('\n');
  const match = /^\s*allow\s*=\s*\[([^\]]*)\]/m.exec(section);
  if (!match) throw new Error('deny.toml [licenses] has no allow array');
  const entries = [...match[1].matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);
  if (entries.length === 0) throw new Error('deny.toml [licenses] allow is empty');
  return entries;
}

// ---------------------------------------------------------------------------------------
// pnpm report

/**
 * Checks a parsed `pnpm licenses list --json` report.
 * expectedPackages: names of the external direct production dependencies of all projects.
 * Returns { checked, problems: string[] }.
 */
export function checkReport(report, allowSet, expectedPackages = []) {
  const problems = [];
  const seen = new Set();
  let checked = 0;
  if (report === null || typeof report !== 'object' || Array.isArray(report)) {
    return { checked, problems: ['the pnpm report is not a JSON object'] };
  }
  for (const [group, packages] of Object.entries(report)) {
    if (!Array.isArray(packages)) {
      problems.push(`the pnpm report group "${group}" is not a list`);
      continue;
    }
    for (const pkg of packages) {
      const name = typeof pkg?.name === 'string' ? pkg.name : '(unnamed package)';
      const versions = Array.isArray(pkg?.versions) ? pkg.versions.join(', ') : '?';
      const license = typeof pkg?.license === 'string' && pkg.license.trim() !== '' ? pkg.license : group;
      seen.add(name);
      checked++;
      const result = evaluateLicense(license, allowSet);
      if (!result.allowed) {
        const why = result.error ? `unparsable license expression: ${result.error}` : 'not on the allow list';
        problems.push(`${name}@${versions}: license "${license}" (${why})`);
      }
    }
  }
  for (const name of expectedPackages) {
    if (!seen.has(name)) problems.push(`${name}: production dependency missing from the pnpm license report`);
  }
  return { checked, problems };
}

const LOCAL_SPEC_RE = /^(workspace|link|file|portal):/;

/** External direct production dependencies (dependencies + optionalDependencies). */
export function directProductionDependencies(manifest) {
  const names = new Set();
  for (const field of ['dependencies', 'optionalDependencies']) {
    const deps = manifest?.[field];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, spec] of Object.entries(deps)) {
      if (typeof spec === 'string' && LOCAL_SPEC_RE.test(spec)) continue;
      names.add(name);
    }
  }
  return [...names];
}

// ---------------------------------------------------------------------------------------
// main

export function runPnpm(pnpm, args) {
  const options = { cwd: repoRoot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true };
  let result;
  if (process.platform === 'win32' && !/\.exe$/i.test(pnpm)) {
    // A pnpm.cmd shim can only be started through cmd.exe. The arguments are fixed
    // strings, so the command line is built here (Node 24 deprecates args with shell).
    const command = [/[\\/\s]/.test(pnpm) ? `"${pnpm}"` : pnpm, ...args].join(' ');
    result = spawnSync(command, { ...options, shell: true });
  } else {
    result = spawnSync(pnpm, args, options);
  }
  if (result.error) throw new Error(`cannot run pnpm (${pnpm}): ${result.error.message}`);
  if (result.status !== 0) {
    const stderr = (result.stderr || '').trim();
    throw new Error(`pnpm ${args.join(' ')} exited with ${result.status}${stderr ? `: ${stderr}` : ''}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`pnpm ${args.join(' ')} did not print JSON: ${result.stdout.slice(0, 200)}`);
  }
}

function main(argv) {
  let pnpm = 'pnpm';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--pnpm' && i + 1 < argv.length) {
      pnpm = argv[++i];
    } else {
      console.error('Usage: node scripts/check-npm-licenses.mjs [--pnpm <path>]');
      return 1;
    }
  }

  const allowList = readDenyAllowList(readFileSync(join(repoRoot, 'deny.toml'), 'utf8'));
  const allowSet = createAllowSet(allowList);

  const projects = runPnpm(pnpm, ['-r', 'ls', '--json', '--depth', '-1']);
  if (!Array.isArray(projects) || projects.length === 0) {
    console.error('npm licenses: pnpm listed no workspace projects.');
    return 1;
  }
  const expected = new Set();
  for (const project of projects) {
    const manifest = JSON.parse(readFileSync(join(project.path, 'package.json'), 'utf8'));
    for (const name of directProductionDependencies(manifest)) expected.add(name);
  }

  const report = runPnpm(pnpm, ['-r', 'licenses', 'list', '--prod', '--json']);
  const { checked, problems } = checkReport(report, allowSet, [...expected]);
  for (const problem of problems) console.error(`npm licenses: ${problem}`);
  if (problems.length > 0) {
    console.error(`npm licenses: ${problems.length} problem(s); allowed: ${allowList.join(', ')}.`);
    return 1;
  }
  console.log(
    `npm licenses: OK (${checked} production package(s) across ${projects.length} workspace project(s), ` +
      `${expected.size} direct).`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`npm licenses: ${error.message}`);
    process.exitCode = 1;
  }
}
