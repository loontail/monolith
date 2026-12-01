// The spawn environment of every real `claude` (and the dev app) started during development,
// and the guard of a dev session's --settings: the rules of docs/constraints.md Appendix B for
// the development scripts. Pure functions over plain data; the base environment comes from
// user-env.mjs, processes from dev-process.mjs, the CLI itself from dev-claude.mjs.
//
// The lists below have twins in crates/monolith-adapter-claude (env.rs, plugin.rs, detect.rs);
// docs/code-map.md "Change together" names them.

import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

// Hard version gate for every claude Monolith launches. Raised from 2.1.327 to 2.1.330
// (known defects fixed in 2.1.328-2.1.330 that the chats depend on).
export const GATE_VERSION = '2.1.330';

// Appendix B.2: removed from the base environment (names compared case-insensitively).
export const REMOVE_PREFIXES = ['CLAUDE_', 'ANTHROPIC_', 'OTEL_', 'VSCODE_', 'TERM_PROGRAM', 'CCR_'];
export const REMOVE_NAMES = [
  'CLAUDECODE', 'AI_AGENT', 'ENABLE_IDE_INTEGRATION', 'TERMINAL_EMULATOR', 'WT_SESSION', 'WT_PROFILE_ID',
  // Beta tracing and trace-context variables that export or link
  // telemetry outside Monolith's control; CCR_* hosting variables (above) carry identity.
  'ENABLE_BETA_TRACING_DETAILED', 'BETA_TRACING_ENDPOINT', 'ENABLE_ENHANCED_TELEMETRY_BETA', 'TRACEPARENT', 'TRACESTATE',
];
// Kept from the user's own environment (the app's env.rs KEEP_FROM_BASE): the choice to keep no
// transcripts, where Git Bash is, and a corporate proxy's mTLS files.
export const KEEP_FROM_BASE = [
  'CLAUDE_CODE_SKIP_PROMPT_HISTORY', 'CLAUDE_CODE_GIT_BASH_PATH',
  'CLAUDE_CODE_CLIENT_CERT', 'CLAUDE_CODE_CLIENT_KEY', 'CLAUDE_CODE_CLIENT_KEY_PASSPHRASE',
];

// Appendix B.4: must never be present in a child environment. DISABLE_AUTOUPDATER is
// the only one B.2's prefixes do not already strip, so it is stripped explicitly
// instead of aborting the run.
export const NEVER_SET = [
  'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_AGENT_SDK_VERSION', 'ANTHROPIC_CUSTOM_HEADERS',
  'CLAUDE_CODE_ATTRIBUTION_HEADER', 'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST',
  'CLAUDE_CODE_FORCE_SESSION_PERSISTENCE', 'DISABLE_AUTOUPDATER',
];
export const STRIP_FROM_BASE = ['DISABLE_AUTOUPDATER'];
// Dev hand-over variables that only clean-env.mjs sets, after its own checks (--harness, or
// a MONOLITH_DEV_CLAUDE_EXE=<fake-claude> or MONOLITH_DEV_GIT_TOOLS=<folder> assignment);
// never taken from the user's environment.
export const CLEAN_ENV_ONLY_NAMES = [
  'MONOLITH_DEV_CLAUDE_EXE', 'MONOLITH_DEV_CLAUDE_SETTINGS', 'MONOLITH_DEV_SCRATCH_ROOT', 'MONOLITH_DEV_GIT_TOOLS',
];
// fake-claude's knobs (crates/fake-claude): clean-env.mjs passes FAKE_CLAUDE_<NAME>=value
// assignments only next to a checked MONOLITH_DEV_CLAUDE_EXE=<fake-claude>; every name with
// this prefix is stripped from the user's environment, so only those assignments reach a child.
export const FAKE_CLAUDE_KNOB_PREFIX = 'FAKE_CLAUDE_';

// Markers a parent Claude Code session or IDE terminal exports (Appendix B.2); asserted absent.
export const PARENT_MARKERS = [
  'CLAUDECODE', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_CODE_ENABLE_TASKS', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING',
  'CLAUDE_PID', 'AI_AGENT', 'ENABLE_IDE_INTEGRATION', 'TERMINAL_EMULATOR', 'WT_SESSION', 'WT_PROFILE_ID',
];

// Appendix B.3: extra variables come from an allowlist of non-secret names only.
export const ASSIGN_ALLOW_NAMES = [
  'CLAUDE_CODE_GIT_BASH_PATH', 'CLAUDE_CODE_BS_AS_CTRL_BACKSPACE', 'CLAUDE_CODE_NO_FLICKER',
  'CLAUDE_CODE_DISABLE_TERMINAL_TITLE', 'CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS', 'CLAUDE_CODE_ENABLE_TELEMETRY',
  'OTEL_METRICS_EXPORTER', 'OTEL_LOGS_EXPORTER', 'OTEL_EXPORTER_OTLP_PROTOCOL', 'OTEL_EXPORTER_OTLP_ENDPOINT',
  'OTEL_METRIC_EXPORT_INTERVAL', 'OTEL_LOGS_EXPORT_INTERVAL', 'OTEL_METRICS_INCLUDE_ENTRYPOINT',
  'OTEL_LOG_MANAGED_SETTINGS', 'RUST_LOG', 'RUST_BACKTRACE', 'MONOLITH_HOME', 'MONOLITH_DEV_CDP',
  'MONOLITH_DEV_CAPTURE',
  // Dev-loop ports for a second app beside the user's (scripts/dev.mjs).
  'MONOLITH_DEV_PORT', 'MONOLITH_DEV_CDP_PORT',
  // Debug builds launch chats without the Elicitation hook when it is 0.
  'MONOLITH_DEV_ELICITATION_HOOK',
];

// Appendix B.5: provider variables blanked through the per-session --settings file.
export const PROVIDER_GUARD_NAMES = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
  // Provider switches and header injection beyond the Appendix B.5 list.
  'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_USE_MANTLE',
];

// Subcommands of claude 2.1.330 (`claude --help` plus documented daemon/remote-control).
export const CLAUDE_SUBCOMMANDS = [
  'agents', 'attach', 'auth', 'auto-mode', 'daemon', 'doctor', 'gateway', 'import', 'install', 'kill',
  'logs', 'mcp', 'plugin', 'plugins', 'purge', 'rc', 'remote-control', 'respawn', 'rm', 'setup-token',
  'stop', 'ultrareview', 'update', 'upgrade',
];

// Settings keys that run commands for credentials or force a login method; a caller's
// --settings must not bring them into a dev session (hard constraints 2 and 3).
export const FORBIDDEN_SETTINGS_KEYS = [
  'apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper',
  'forceLoginMethod', 'forceLoginOrgUUID',
  // Keys that auto-answer, skip or expire CLI dialogs or override
  // the user's usage-limit choice (hard constraint 4).
  'skipDangerousModePermissionPrompt', 'skipAutoPermissionPrompt', 'askUserQuestionTimeout',
  'dialogExpiry', 'autoContinueAtUsageLimit',
];
// Keys under "permissions" that a caller's --settings may not set.
export const FORBIDDEN_PERMISSION_KEYS = ['denyInsteadOfPrompting', 'allowDangerouslySkipPermissions'];

// A real claude is a large native binary; launchers and shims (bun, scoop, chocolatey, npm's
// JavaScript entry) are small files that start it as a grandchild.
export const MINIMUM_CLAUDE_BYTES = 20 * 1024 * 1024;

// Profile id used for CLAUDE_CONFIG_DIR when no --profile-id is given, so that a claude
// started indirectly (by a harness or a wrapper) never lands in the default ~/.claude.
export const SANDBOX_PROFILE_ID = 'sandbox';

/** Names Monolith itself sets: the only values --show-environment prints. */
export const VISIBLE_NAMES = [
  'TERM', 'COLORTERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_TMPDIR',
  'MONOLITH_DEV_CLAUDE_EXE', 'MONOLITH_DEV_GIT_TOOLS',
];

const upper = (name) => String(name).toUpperCase();
const containsIgnoreCase = (list, name) => list.some((item) => upper(item) === upper(name));

/**
 * Environment variables by name. Windows compares names case-insensitively (and keeps the
 * spelling a name was first set with); macOS and Linux compare them exactly.
 */
export class EnvMap {
  #map = new Map();
  #fold;

  /** @param {Iterable<[string, string]> | Record<string, string>} [entries] */
  constructor(entries = [], { caseInsensitive = process.platform === 'win32' } = {}) {
    this.#fold = caseInsensitive;
    const list = Symbol.iterator in Object(entries) ? entries : Object.entries(entries);
    for (const [name, value] of list) this.set(name, value);
  }

  get caseInsensitive() {
    return this.#fold;
  }

  #key(name) {
    return this.#fold ? upper(name) : String(name);
  }

  get(name) {
    return this.#map.get(this.#key(name))?.[1];
  }

  has(name) {
    return this.#map.has(this.#key(name));
  }

  set(name, value) {
    const key = this.#key(name);
    const known = this.#map.get(key);
    this.#map.set(key, [known ? known[0] : String(name), String(value)]);
    return this;
  }

  delete(name) {
    return this.#map.delete(this.#key(name));
  }

  get size() {
    return this.#map.size;
  }

  names() {
    return [...this.#map.values()].map(([name]) => name);
  }

  entries() {
    return [...this.#map.values()].map(([name, value]) => [name, value]);
  }

  clone() {
    return new EnvMap(this.entries(), { caseInsensitive: this.#fold });
  }

  /** A plain object for child_process (`env`). */
  toObject() {
    return Object.fromEntries(this.entries());
  }
}

/** Sorts names as the scripts print them: case-insensitively, then exactly. */
export const byName = (a, b) => {
  const x = upper(a);
  const y = upper(b);
  if (x !== y) return x < y ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
};

export function assertDevProfileId(id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(id)) {
    throw new Error(`Invalid dev profile id '${id}': use 1-32 lowercase letters, digits or dashes.`);
  }
}

export function isRemovedName(name) {
  const u = upper(name);
  if (KEEP_FROM_BASE.includes(u)) return false;
  if (REMOVE_PREFIXES.some((prefix) => u.startsWith(prefix))) return true;
  if (REMOVE_NAMES.includes(u)) return true;
  if (CLEAN_ENV_ONLY_NAMES.includes(u)) return true;
  if (u.startsWith(FAKE_CLAUDE_KNOB_PREFIX)) return true;
  return STRIP_FROM_BASE.includes(u);
}

export function isAssignmentAllowed(name) {
  return ASSIGN_ALLOW_NAMES.includes(upper(name));
}

/** FAKE_CLAUDE_<NAME>: letters, digits and underscores after the prefix (any case). */
export function isFakeClaudeKnobName(name) {
  return /^FAKE_CLAUDE_[A-Z0-9_]+$/i.test(name);
}

/** The example path of the workspace-built fake-claude, as this OS spells it. */
export function fakeClaudeExample(platform = process.platform) {
  return platform === 'win32' ? 'target\\debug\\fake-claude.exe' : 'target/debug/fake-claude';
}

/**
 * Splits NAME=VALUE assignments into `assignments` (everything else, still subject to the
 * Appendix B.3 allowlist in childEnvironment) and `knobs` (FAKE_CLAUDE_* names as given, with
 * their values, in order). Knobs drive fake-claude only, so they are refused unless
 * `fakeClaudeAccepted` says the same invocation carries a MONOLITH_DEV_CLAUDE_EXE that
 * resolveDevFakeClaudeExe accepted.
 * @returns {{ assignments: string[], knobs: Array<[string, string]> }}
 */
export function splitFakeClaudeKnobs(assignments = [], fakeClaudeAccepted = false) {
  const rest = [];
  const knobs = [];
  for (const assignment of assignments) {
    const eq = assignment.indexOf('=');
    const name = eq >= 1 ? assignment.slice(0, eq) : '';
    if (!isFakeClaudeKnobName(name)) {
      rest.push(assignment);
      continue;
    }
    if (!fakeClaudeAccepted) {
      throw new Error(
        `Refusing to set ${name}: FAKE_CLAUDE_* knobs are only for the dev app with the workspace-built fake-claude; ` +
          `pass them together with MONOLITH_DEV_CLAUDE_EXE=${fakeClaudeExample()} (cargo build -p fake-claude).`,
      );
    }
    if (knobs.some(([known]) => upper(known) === upper(name))) throw new Error(`Pass ${name} at most once.`);
    knobs.push([name, assignment.slice(eq + 1)]);
  }
  return { assignments: rest, knobs };
}

/** Throws when `vars` (an EnvMap) breaks Appendix B.2 or B.4. */
export function assertChildEnvironment(vars) {
  for (const name of [...NEVER_SET, ...PARENT_MARKERS]) {
    if (vars.names().some((n) => upper(n) === name)) throw new Error(`The child environment must not contain ${name}.`);
  }
  for (const name of vars.names()) {
    if (/^(ANTHROPIC_|VSCODE_|CLAUDE_CODE_OAUTH_|CLAUDE_CODE_USE_|CLAUDE_AGENT_SDK_)/i.test(name)) {
      throw new Error(`The child environment must not contain ${name}.`);
    }
  }
  if (vars.get('TERM_PROGRAM') !== 'Monolith') throw new Error('TERM_PROGRAM must be Monolith.');
}

/**
 * The child environment per Appendix B, from the user's default environment `base` (an
 * EnvMap; never this process's own environment). `profile` is a dev profile's paths
 * (dev-paths.mjs devProfilePaths). Returns `variables` (an EnvMap), `removed` (names dropped
 * from the base) and `profileId`.
 */
export function childEnvironment(base, { profile, assignments = [], termProgramVersion = '0.0.0-dev' }) {
  const variables = new EnvMap([], { caseInsensitive: base.caseInsensitive });
  const removed = [];
  for (const [name, value] of base.entries()) {
    if (isRemovedName(name)) removed.push(name);
    else variables.set(name, value);
  }
  variables.set('CLAUDE_CONFIG_DIR', profile.configDir);
  variables.set('CLAUDE_CODE_TMPDIR', profile.tmpDir);
  variables.set('TERM', 'xterm-256color');
  variables.set('COLORTERM', 'truecolor');
  variables.set('TERM_PROGRAM', 'Monolith');
  variables.set('TERM_PROGRAM_VERSION', termProgramVersion);
  for (const assignment of assignments) {
    const eq = assignment.indexOf('=');
    if (eq < 1) throw new Error(`Expected NAME=VALUE, got '${assignment}'.`);
    const name = assignment.slice(0, eq);
    if (!isAssignmentAllowed(name)) {
      throw new Error(
        `Refusing to set ${name}: only these non-secret names may be added (brief Appendix B.3): ${ASSIGN_ALLOW_NAMES.join(', ')}`,
      );
    }
    variables.set(name, assignment.slice(eq + 1));
  }
  assertChildEnvironment(variables);
  return { variables, removed, profileId: profile.id };
}

/** Warnings about what the user's environment held and sessions do not get (for stderr). */
export function providerVariableNotices(removed) {
  const notices = [];
  const provider = removed.filter((name) => /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_)/i.test(name));
  if (provider.length > 0) {
    notices.push(`WARNING: Your user environment defines ${provider.join(', ')}; Monolith does not pass these to sessions.`);
  }
  if (removed.some((name) => upper(name) === 'DISABLE_AUTOUPDATER')) {
    notices.push(
      'WARNING: Your user environment defines DISABLE_AUTOUPDATER; Monolith never sets it, so it is not passed on (brief A.12).',
    );
  }
  return notices;
}

/** The lines of --show-environment: every name, values only for the names Monolith sets. */
export function formatChildEnvironment(child) {
  const lines = [
    `Child environment: ${child.variables.size} variables, dev profile ${child.profileId} (values shown only for names Monolith sets)`,
  ];
  // Windows names hold the spelling the base had first (Term for TERM).
  const visible = (name) => (child.variables.caseInsensitive ? containsIgnoreCase(VISIBLE_NAMES, name) : VISIBLE_NAMES.includes(name));
  for (const name of child.variables.names().sort(byName)) {
    lines.push(visible(name) ? `  ${name}=${child.variables.get(name)}` : `  ${name}`);
  }
  const removed = child.removed.length > 0 ? [...child.removed].sort(byName).join(', ') : '(none)';
  lines.push(`Removed from the user environment: ${removed}`);
  return lines;
}

/** True when `name` (a bare name or a path) names claude, with or without an extension. */
export function isClaudeCommand(name) {
  const leaf = String(name).split(/[\\/]/).pop() ?? '';
  const dot = leaf.lastIndexOf('.');
  return upper(dot > 0 ? leaf.slice(0, dot) : leaf) === 'CLAUDE';
}

/**
 * 'info' (--version, or [subcommand ...] --help), 'subcommand' (an allowlisted read-only or
 * dev-profile maintenance subcommand), 'refused' (sign-in, install, update, session-hosting or
 * cloud subcommands: those run only by the user or through a harness), or 'session'.
 */
export function claudeInvocationKind(args) {
  const a = [...args];
  if (a.length === 1 && ['--version', '-v'].includes(a[0])) return 'info';
  if (a.length >= 1 && ['--help', '-h'].includes(a[a.length - 1])) {
    if (a.slice(0, -1).every((word) => /^[a-z][a-z-]*$/.test(word))) return 'info';
  }
  if (a.length >= 1 && CLAUDE_SUBCOMMANDS.includes(a[0])) {
    const second = a[1] ?? '';
    switch (a[0]) {
      case 'auth':
        if (second === 'status') return 'subcommand';
        break;
      case 'agents':
        if (a.includes('--json')) return 'subcommand';
        break;
      case 'plugin':
      case 'plugins':
        if (['validate', 'details', 'test', 'list'].includes(second)) return 'subcommand';
        break;
      case 'mcp':
        if (['list', 'get'].includes(second)) return 'subcommand';
        break;
      case 'doctor':
      case 'purge':
      case 'logs':
      case 'stop':
      case 'kill':
      case 'rm':
        return 'subcommand';
    }
    return 'refused';
  }
  return 'session';
}

export function hasBareFlag(args) {
  return args.some((a) => a === '--bare' || a.startsWith('--bare='));
}

/** Text without a leading UTF-8 byte order mark. */
const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/**
 * Removes one --settings <value> / --settings=<value> from the claude arguments. Returns
 * `rest` (the remaining arguments) and `settings` (JSON text, or null). A value that is not
 * inline JSON is a file, relative to `baseDirectory`.
 */
export function splitSettingsArgument(args, baseDirectory) {
  const rest = [];
  let settings = null;
  for (let i = 0; i < args.length; ) {
    let value;
    if (args[i] === '--settings') {
      if (i + 1 >= args.length) throw new Error('--settings needs a value.');
      value = args[i + 1];
      i += 2;
    } else if (args[i].startsWith('--settings=')) {
      value = args[i].slice('--settings='.length);
      i += 1;
    } else {
      rest.push(args[i]);
      i += 1;
      continue;
    }
    if (settings !== null) throw new Error('Pass --settings at most once.');
    if (value.trimStart().startsWith('{')) settings = value;
    else settings = stripBom(readFileSync(isAbsolute(value) ? value : join(baseDirectory, value), 'utf8'));
  }
  return { rest, settings };
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Appendix B.5 for dev sessions: inline --settings JSON that pins retention and blanks
 * provider variables, merged over any --settings the caller passed. Inline (not a file)
 * because background sessions re-read --settings when the supervisor restarts them. The
 * caller's env block passes the same allowlist as NAME=VALUE (Appendix B.3) and
 * credential/login keys are refused, so --settings cannot reintroduce what the environment
 * rules remove. It holds no secrets.
 */
export function devSettingsGuardJson(userSettingsJson) {
  let settings = {};
  if (userSettingsJson) {
    settings = JSON.parse(userSettingsJson);
    if (!isObject(settings)) throw new Error('Settings JSON must be an object.');
  }
  for (const key of Object.keys(settings)) {
    if (containsIgnoreCase(FORBIDDEN_SETTINGS_KEYS, key)) {
      throw new Error(`Refusing --settings with '${key}' (credential, login or dialog-answering key).`);
    }
  }
  for (const pk of Object.keys(settings).filter((key) => upper(key) === 'PERMISSIONS')) {
    const perms = settings[pk];
    if (!isObject(perms)) continue;
    for (const key of Object.keys(perms)) {
      if (containsIgnoreCase(FORBIDDEN_PERMISSION_KEYS, key)) throw new Error(`Refusing --settings with permissions.${key}.`);
      if (upper(key) === 'DEFAULTMODE' && upper(perms[key]) === 'BYPASSPERMISSIONS') {
        throw new Error('Refusing --settings with permissions.defaultMode bypassPermissions.');
      }
    }
  }
  const envKeys = Object.keys(settings).filter((key) => upper(key) === 'ENV');
  if (envKeys.length > 1) throw new Error('Refusing --settings with more than one env block.');
  const guarded = {};
  if (envKeys.length === 1) {
    const userEnv = settings[envKeys[0]];
    if (!isObject(userEnv)) throw new Error('The env block in --settings must be an object.');
    for (const name of Object.keys(userEnv)) {
      if (!isAssignmentAllowed(name)) {
        throw new Error(
          `Refusing --settings env name ${name}: only these may be added (brief Appendix B.3): ${ASSIGN_ALLOW_NAMES.join(', ')}`,
        );
      }
      if (containsIgnoreCase(Object.keys(guarded), name)) throw new Error(`Refusing --settings: env name ${name} appears twice.`);
      guarded[name] = userEnv[name];
    }
    delete settings[envKeys[0]];
  }
  for (const name of PROVIDER_GUARD_NAMES) guarded[name] = '';
  settings.env = guarded;
  settings.cleanupPeriodDays = 3650;
  const json = JSON.stringify(settings);
  if (json.length > 30000) throw new Error('The merged --settings JSON is too long for a command line; keep caller settings small.');
  return json;
}

/**
 * Scratch folders must not carry their own Claude Code settings: they could switch billing or
 * endpoints around the guard (Appendix B.5).
 */
export function assertNoProjectSettings(workingDirectory) {
  for (const name of ['settings.json', 'settings.local.json']) {
    if (existsSync(join(workingDirectory, '.claude', name))) {
      throw new Error(`Refusing to run claude in '${workingDirectory}': it contains ${join('.claude', name)}.`);
    }
  }
}

/** [major, minor, patch] of the first x.y.z in `text`, or null. */
export function parseVersion(text) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(text));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Negative, zero or positive as version `a` is below, at or above `b` (x.y.z strings). */
export function compareVersions(a, b) {
  const x = parseVersion(a) ?? [0, 0, 0];
  const y = parseVersion(b) ?? [0, 0, 0];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * Parses CLI JSON output that may be preceded by other lines: starts at the first line that
 * begins with '{' or '['. Returns null when nothing parses.
 */
export function parseJsonOutput(text) {
  if (!text) return null;
  const lines = String(text).split(/\r?\n/);
  const first = lines.findIndex((line) => /^\s*[{[]/.test(line));
  if (first < 0) return null;
  try {
    return JSON.parse(lines.slice(first).join('\n'));
  } catch {
    return null;
  }
}
