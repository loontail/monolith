#!/usr/bin/env node
// What the installed Claude Code binary names, read from its embedded JavaScript without
// running it: the Agent SDK schema's message types and their subtypes, the control requests and
// responses, the failure codes (startup failures, terminal reasons, control error codes, the
// assistant's API errors) and the keys of `auth status --json`. Written to
// fixtures/claude/<version>/cli-strings.json; the adapter's test
// (crates/monolith-adapter-claude/tests/cli_strings.rs) compares it with what the mapper and
// the session know, so a new subtype shows up right after a CLI update.
//
// Usage: node scripts/cli-strings.mjs [--exe <claude binary>] [--check] [--version-only]
//   --check         compare with the fixture of the binary's version instead of writing it;
//                   exit 1 when it differs, 3 when no fixture folder exists for that version
//   --version-only  print the binary's version and exit
// Without --exe: the native installer's binary, %USERPROFILE%\.local\bin\claude.exe on Windows
// and ~/.local/bin/claude on macOS and Linux (a link to its versions/ folder). The Windows PE
// and the macOS Mach-O carry the same bundle as text. Never starts the binary.
//
// The schemas are minified zod: `u({type:x("system"),subtype:x("init"),…})` (`x` a literal,
// `U([...])` an enum); the names of the helpers differ between versions, so only the shapes
// of the calls are matched.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isMainModule } from './lib/main-module.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ID = '[A-Za-z_$][\\w$]*';

/** The index after the bracket that closes the one at `open` (strings and templates skipped). */
export function closing(text, open, limit = 400_000) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const stack = [];
  const end = Math.min(text.length, open + limit);
  for (let i = open; i < end; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < end && text[i] !== c; i++) if (text[i] === '\\') i++;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === ')' || c === ']' || c === '}') {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i + 1;
    }
  }
  return -1;
}

/** The keys of an object literal's top level (`{a:1,b:{c:2}}` → a, b). */
export function topLevelKeys(body) {
  const keys = [];
  let depth = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < body.length && body[i] !== c; i++) if (body[i] === '\\') i++;
      continue;
    }
    if (c === '{' || c === '(' || c === '[') depth++;
    else if (c === '}' || c === ')' || c === ']') depth--;
    else if (depth === 1 && (body[i - 1] === '{' || body[i - 1] === ',')) {
      const m = new RegExp(`^(${ID}):`).exec(body.slice(i, i + 80));
      if (m) keys.push(m[1]);
    }
  }
  return keys;
}

const escape = (id) => id.replace(/[$]/gu, '\\$');

/**
 * The strings of the array literal at `at` (`["a",...b]`); a spread is the array its name
 * holds. Null when it holds anything else.
 */
function arrayAt(text, at, depth) {
  const end = closing(text, at, 50_000);
  if (end < 0) return null;
  const out = [];
  for (const item of text.slice(at + 1, end - 1).split(',')) {
    const s = item.trim();
    const literal = /^"([^"\\]*)"$/u.exec(s);
    const spread = new RegExp(`^\\.\\.\\.(${ID})$`).exec(s);
    if (literal) out.push(literal[1]);
    else if (spread) out.push(...(identAt(text, at, spread[1], depth + 1) ?? []));
    else if (s) return null;
  }
  return out;
}

/** The words of an enum expression at `at`: `[...]`, `U([...])`, `U(name)`, `name()` or `name`. */
function exprAt(text, at, depth = 0) {
  if (depth > 6) return null;
  const head = text.slice(at, at + 120);
  if (head.startsWith('[')) return arrayAt(text, at, depth);
  const literal = new RegExp(`^${ID}\\("([^"\\\\]*)"\\)`).exec(head);
  if (literal) return [literal[1]];
  const call = new RegExp(`^${ID}\\(`).exec(head);
  if (call && head[call[0].length] === '[') return arrayAt(text, at + call[0].length, depth);
  const name = new RegExp(`^${ID}\\((${ID})\\)`).exec(head) ?? new RegExp(`^(${ID})\\(?`).exec(head);
  return name ? identAt(text, at, name[1], depth + 1) : null;
}

/**
 * The words a name holds: its nearest enum-like definition before `at` (else after it):
 * `name=[...]`, `name=p(()=>U(...))`, `function name(){return U(...)}`.
 */
function identAt(text, at, id, depth) {
  const def = new RegExp(
    `(?<![\\w$])${escape(id)}=(?=\\[|${ID}\\(\\(\\)=>${ID}\\()|function ${escape(id)}\\(\\)\\{return (?=${ID}\\()`,
    'gu',
  );
  let best = null;
  for (const d of text.matchAll(def)) {
    if (d.index > at && best !== null) break;
    best = d.index + d[0].length;
    if (d.index > at) break;
  }
  if (best === null) return null;
  const rhs = text.slice(best, best + 120);
  const lazy = new RegExp(`^${ID}\\(\\(\\)=>`).exec(rhs);
  return exprAt(text, best + (lazy ? lazy[0].length : 0), depth);
}

/** The words of the enum of `name:` in an object literal at `at` with `body`. */
function enumOf(text, schema, name) {
  if (!schema) return null;
  const i = schema.body.indexOf(`${name}:`);
  return i < 0 ? null : exprAt(text, schema.at + i + name.length + 1);
}

const sorted = (s) => [...new Set(s)].sort();

/** The binary's JavaScript: from its version line on (the bundle, with the SDK's schemas). */
export function source(text) {
  const at = text.search(/\/\/ Version: \d+\.\d+\.\d+/u);
  return at < 0 ? text : text.slice(at, at + 150_000_000);
}

/** Everything the module docs list, from the binary's text. */
export function extract(whole) {
  const text = source(whole);
  const version = /\/\/ Version: (\d+\.\d+\.\d+)/u.exec(text)?.[1] ?? null;
  const messages = new Map();
  const schemas = new Map();
  for (const m of text.matchAll(new RegExp(`\\{type:${ID}\\("([a-z_]+)"\\)`, 'gu'))) {
    const end = closing(text, m.index);
    if (end < 0) continue;
    const body = text.slice(m.index, end);
    // A message of the SDK's stream: it names its session.
    if (!body.includes('session_id:')) continue;
    const type = m[1];
    const head = new RegExp(`^\\{type:${ID}\\("[a-z_]+"\\),subtype:`).exec(body);
    const subs = head ? (exprAt(text, m.index + head[0].length) ?? []) : [];
    const list = messages.get(type) ?? new Set();
    for (const sub of subs) list.add(sub);
    messages.set(type, list);
    schemas.set(subs.length === 1 ? `${type}/${subs[0]}` : subs.length ? `${type}/*${m.index}` : type, {
      at: m.index,
      body,
    });
  }
  const requests = new Set();
  const responses = new Set();
  let errorResponse = null;
  for (const m of text.matchAll(new RegExp(`\\{subtype:${ID}\\("([a-z_]+)"\\)[,}]`, 'gu'))) {
    const end = closing(text, m.index);
    if (end < 0) continue;
    const body = text.slice(m.index, end);
    const keys = topLevelKeys(body);
    if (keys.includes('request_id')) {
      responses.add(m[1]);
      if (m[1] === 'error') errorResponse = { at: m.index, body };
    } else requests.add(m[1]);
  }
  // Requests the CLI serves outside the schema name themselves in their checks'
  // words (`generate_session_title: description must be a string`).
  for (const m of text.matchAll(/"([a-z][a-z_]+): [A-Za-z_]+ must be /gu)) requests.add(m[1]);
  const field = (schema, name) => enumOf(text, schema, name);
  const results = [...schemas.entries()].filter(([k]) => k.startsWith('result/')).map(([, s]) => s);
  const fromResults = (name) => sorted(results.flatMap((s) => field(s, name) ?? []));
  const auth = new RegExp(`(${ID})=\\{loggedIn:`).exec(text);
  let authStatusKeys = [];
  if (auth) {
    const open = auth.index + auth[1].length + 1;
    const end = closing(text, open);
    const added = text.slice(end, end + 3000).matchAll(new RegExp(`[;,{)\\s]${escape(auth[1])}\\.(${ID})=(?!=)`, 'gu'));
    authStatusKeys = sorted([...topLevelKeys(text.slice(open, end)), ...[...added].map((a) => a[1])]);
  }
  return {
    version,
    messageTypes: Object.fromEntries([...messages].sort().map(([t, s]) => [t, sorted(s)])),
    controlRequests: sorted(requests),
    controlResponses: sorted(responses),
    failureCodes: {
      resultSubtypes: sorted(messages.get('result') ?? []),
      startupFailureReasons: fromResults('startup_failure_reason'),
      terminalReasons: fromResults('terminal_reason'),
      controlErrorCodes: sorted(field(errorResponse, 'error_code') ?? []),
      assistantErrors: sorted(field(schemas.get('assistant'), 'error') ?? []),
    },
    authStatusKeys,
  };
}

/** The native installer's binary on `platform`: `.local/bin/claude` (`claude.exe` on Windows). */
export function defaultExe(platform = process.platform, home = homedir()) {
  return join(home, '.local', 'bin', platform === 'win32' ? 'claude.exe' : 'claude');
}

/** The installed binary: `--exe`, else the native installer's. */
function exePath(args) {
  const i = args.indexOf('--exe');
  return i >= 0 ? args[i + 1] : defaultExe();
}

function main(args) {
  const exe = exePath(args);
  if (!exe || !existsSync(exe)) {
    console.error(`cli-strings: no Claude Code binary at ${exe}`);
    return 2;
  }
  const text = readFileSync(exe).toString('latin1');
  const found = extract(text);
  if (!found.version) {
    console.error('cli-strings: the binary names no version (// Version: x.y.z)');
    return 2;
  }
  if (args.includes('--version-only')) {
    console.log(found.version);
    return 0;
  }
  const dir = join(ROOT, 'fixtures', 'claude', found.version);
  const file = join(dir, 'cli-strings.json');
  const json = `${JSON.stringify(found, null, 2)}\n`;
  if (args.includes('--check')) {
    if (!existsSync(dir)) {
      console.log(`cli-strings: Claude Code ${found.version} has no fixtures/claude/${found.version} yet`);
      return 3;
    }
    const same = existsSync(file) && readFileSync(file, 'utf8') === json;
    console.log(same ? `cli-strings: ${found.version} as recorded` : `cli-strings: ${file} differs from the binary`);
    return same ? 0 : 1;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, json);
  console.log(`cli-strings: wrote ${file}`);
  return 0;
}

if (isMainModule(import.meta)) process.exit(main(process.argv.slice(2)));
