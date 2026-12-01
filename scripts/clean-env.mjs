#!/usr/bin/env node
// Runs a command with the Monolith spawn environment (docs/constraints.md Appendix B).
//
// The child environment starts from the user's default environment, never from this shell: a
// Claude Code or VS Code terminal exports markers that must not reach a child `claude`. On
// Windows that is the default environment block (what a fresh Explorer-launched process gets),
// on macOS and Linux the environment of the user's login shell (scripts/lib/user-env.mjs).
// Vendor, IDE and terminal markers, credential/provider variables and DISABLE_AUTOUPDATER are
// removed; TERM, COLORTERM, TERM_PROGRAM=Monolith, TERM_PROGRAM_VERSION and a dev profile's
// CLAUDE_CONFIG_DIR and CLAUDE_CODE_TMPDIR are added. Without --profile-id the throwaway, never
// signed-in profile "sandbox" is used, so a claude started indirectly (by a tool or wrapper)
// never reaches the default ~/.claude.
//
// The child gets exactly that environment and its arguments as given; this shell's own
// environment and location are not changed. Relative paths resolve against the caller's
// current folder.
//
// A real `claude` additionally requires --profile-id, a real claude (claude.exe on Windows) at
// or above the version gate (shims and launchers are refused; --allow-below-gate only for
// --version and --help) and a working directory under <dev root>/scratch without junctions,
// symbolic links or .claude settings files. The dev root is %LOCALAPPDATA%\Monolith-dev on
// Windows and ~/Library/Application Support/Monolith-dev on macOS. Subcommands are allowlisted
// (auth status, agents --json, plugin validate/details/test/list, mcp list/get, doctor, purge,
// logs, stop, kill, rm); sign-in, install/update, remote-control and other hosting or cloud
// subcommands are refused. For a session the profile must be signed in with authMethod
// claude.ai in its own config folder, --bare is refused (hard constraint 7), and an inline
// --settings guard pins cleanupPeriodDays and blanks provider variables (Appendix B.5); a
// --settings you pass is merged into it after the same checks.
//
// --harness is for a program that itself starts claude (a spike harness). It needs
// --profile-id, performs the same gate, sign-in and guard steps, and hands the results to the
// program as MONOLITH_DEV_CLAUDE_EXE, MONOLITH_DEV_CLAUDE_SETTINGS (inline JSON for --settings)
// and MONOLITH_DEV_SCRATCH_ROOT (claude's cwd must stay under it). Any other non-claude command
// with --profile-id is refused. These three names are never taken from the user's environment.
//
// MONOLITH_DEV_CLAUDE_EXE=<path> before the command (not on the Appendix B.3 allowlist) makes a
// debug build of the dev app run its sessions with fake-claude instead of the installed CLI.
// The path resolves against the caller's folder and must be the workspace-built fake-claude: a
// regular file named fake-claude (fake-claude.exe on Windows) directly in <repo>/target/debug
// or <repo>/target/release (or CARGO_TARGET_DIR/debug|release), without symbolic links or
// junctions, hard-linked only inside that target folder and smaller than a real claude;
// anything else (a real claude install, a launcher) is refused. The child gets the full path.
// It cannot be combined with --harness, --profile-id or a claude command.
//
// FAKE_CLAUDE_<NAME>=value assignments (fake-claude's knobs, crates/fake-claude) are accepted
// only together with such a checked MONOLITH_DEV_CLAUDE_EXE, so they reach only the dev app
// with the workspace-built fake-claude (its debug build passes them on to fake-claude); without
// it they are refused. FAKE_CLAUDE_* names in the user's environment are never passed on.
//
// MONOLITH_DEV_GIT_TOOLS=<folder> makes a debug build of the dev app take the programs beside
// git (Git Credential Manager, gh, glab, SSH, GPG) from the workspace-built stand-ins
// (crates/fake-git-tools) in <repo>/target/debug or <repo>/target/release and from nowhere
// else, and keep the user's git settings out (its global ones are <MONOLITH_HOME>/dev-gitconfig).
// Without it a debug build never starts the real Git Credential Manager. It cannot be combined
// with --harness, --profile-id or a claude command.
//
// Usage (options first; NAME=VALUE pairs right before the command add allowlisted variables,
// Appendix B.3, or the checked MONOLITH_DEV_CLAUDE_EXE, FAKE_CLAUDE_* knobs and
// MONOLITH_DEV_GIT_TOOLS):
//
//   node scripts/clean-env.mjs [--profile-id <id>] [--harness] [--working-directory <dir>]
//       [--allow-below-gate] [--show-environment] [--] [NAME=VALUE ...] <command> [<args>...]
//
// On Windows, arguments for .cmd/.bat targets must not contain cmd.exe metacharacters.
//
// Examples:
//   node scripts/clean-env.mjs --profile-id spike-a -- claude --version
//   node scripts/clean-env.mjs --profile-id spike-a --working-directory <dev root>/scratch/MONOLITH-CANARY-1 -- claude -p "Reply with MONOLITH-CANARY-1" --model haiku --max-turns 2 --max-budget-usd 0.25
//   node scripts/clean-env.mjs -- pnpm dev
//   node scripts/clean-env.mjs -- MONOLITH_DEV_CLAUDE_EXE=target/debug/fake-claude pnpm dev
//   node scripts/clean-env.mjs -- MONOLITH_DEV_CLAUDE_EXE=target/debug/fake-claude FAKE_CLAUDE_EXTENSIONS=rich FAKE_CLAUDE_MCP=mixed pnpm dev
//   node scripts/clean-env.mjs -- MONOLITH_DEV_CLAUDE_EXE=target/debug/fake-claude MONOLITH_DEV_GIT_TOOLS=target/debug pnpm dev

import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertDevProfileId,
  assertNoProjectSettings,
  childEnvironment,
  claudeInvocationKind,
  devSettingsGuardJson,
  formatChildEnvironment,
  hasBareFlag,
  isClaudeCommand,
  providerVariableNotices,
  SANDBOX_PROFILE_ID,
  splitFakeClaudeKnobs,
  splitSettingsArgument,
} from './lib/dev-env.mjs';
import {
  assertDevProfileSignedIn,
  resolveDevFakeClaudeExe,
  resolveDevGitToolsFolder,
  selectClaudeExecutable,
} from './lib/dev-claude.mjs';
import { assertScratchWorkingDirectory, devProfilePaths, initializeDevProfile, scratchRoot } from './lib/dev-paths.mjs';
import { resolveCommandOnPath, runInteractive } from './lib/dev-process.mjs';
import { userDefaultEnvironment } from './lib/user-env.mjs';
import { isMainModule } from './lib/main-module.mjs';

const USAGE =
  'Usage: node scripts/clean-env.mjs [--profile-id <id>] [--harness] [--working-directory <dir>] [--allow-below-gate] [--show-environment] [--] [NAME=VALUE ...] <command> [<args>...]';

/** Options, assignments and the command of an argument list (exported for tests). */
export function parseArguments(argv) {
  const options = { profileId: null, workingDirectory: null, allowBelowGate: false, showEnvironment: false, harness: false, help: false };
  let i = 0;
  while (i < argv.length) {
    const a = argv[i];
    if (a === '--') {
      i += 1;
      break;
    }
    const eq = a.startsWith('--') ? a.indexOf('=') : -1;
    const flag = eq > 0 ? a.slice(0, eq) : a;
    if (flag === '--profile-id' || flag === '--working-directory') {
      let value;
      if (eq > 0) {
        value = a.slice(eq + 1);
        i += 1;
      } else {
        if (i + 1 >= argv.length) throw new Error(`${a} needs a value. ${USAGE}`);
        value = argv[i + 1];
        i += 2;
      }
      if (flag === '--profile-id') options.profileId = value;
      else options.workingDirectory = value;
      continue;
    }
    if (a === '--allow-below-gate') options.allowBelowGate = true;
    else if (a === '--show-environment') options.showEnvironment = true;
    else if (a === '--harness') options.harness = true;
    else if (a === '--help' || a === '-h') options.help = true;
    else if (a.startsWith('-')) throw new Error(`Unknown option '${a}'. Put the command after --. ${USAGE}`);
    else break;
    i += 1;
  }
  const assignments = [];
  let fakeClaude = null;
  let gitTools = null;
  for (; i < argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[i]); i++) {
    const eq = argv[i].indexOf('=');
    const name = argv[i].slice(0, eq).toUpperCase();
    if (name === 'MONOLITH_DEV_CLAUDE_EXE') {
      if (fakeClaude !== null) throw new Error('Pass MONOLITH_DEV_CLAUDE_EXE at most once.');
      fakeClaude = argv[i].slice(eq + 1);
    } else if (name === 'MONOLITH_DEV_GIT_TOOLS') {
      if (gitTools !== null) throw new Error('Pass MONOLITH_DEV_GIT_TOOLS at most once.');
      gitTools = argv[i].slice(eq + 1);
    } else {
      assignments.push(argv[i]);
    }
  }
  return { options, assignments, fakeClaude, gitTools, command: argv[i] ?? null, commandArgs: argv.slice(i + 1) };
}

function help() {
  const text = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const lines = text.split('\n').slice(1);
  const end = lines.findIndex((line) => !line.startsWith('//'));
  return lines
    .slice(0, end)
    .map((line) => line.replace(/^\/\/ ?/, ''))
    .join('\n');
}

const ensureDir = (dir) => {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
};

async function main(argv) {
  const { options, assignments, fakeClaude: fakeClaudeValue, gitTools: gitToolsValue, command, commandArgs: given } = parseArguments(argv);
  if (options.help) {
    console.log(help());
    return 0;
  }
  const { profileId, harness } = options;
  const callerDirectory = process.cwd();
  let fakeClaude = null;
  if (fakeClaudeValue !== null) {
    // Dev app with fake-claude only: the harness hands over the real CLI itself, and a real
    // claude or a dev profile has nothing to do with a fake run.
    if (harness) {
      throw new Error('MONOLITH_DEV_CLAUDE_EXE cannot be combined with --harness: the harness sets it to the real CLI after the gate and sign-in checks.');
    }
    if (profileId) throw new Error('MONOLITH_DEV_CLAUDE_EXE is for the dev app with fake-claude in the sandbox profile; drop --profile-id.');
    if (command && isClaudeCommand(command)) throw new Error('MONOLITH_DEV_CLAUDE_EXE is for the dev app (pnpm dev), not for claude.');
    fakeClaude = resolveDevFakeClaudeExe(fakeClaudeValue, callerDirectory);
  }
  let gitTools = null;
  if (gitToolsValue !== null) {
    if (harness || profileId || (command && isClaudeCommand(command))) {
      throw new Error('MONOLITH_DEV_GIT_TOOLS is for the dev app (pnpm dev) in the sandbox profile.');
    }
    gitTools = resolveDevGitToolsFolder(gitToolsValue, callerDirectory);
  }
  // FAKE_CLAUDE_* knobs only next to the checked fake-claude above (so never with --harness,
  // --profile-id or a claude command, which that check already refuses).
  const split = splitFakeClaudeKnobs(assignments, Boolean(fakeClaude));

  if (profileId) assertDevProfileId(profileId);
  const profile = devProfilePaths(profileId || SANDBOX_PROFILE_ID);
  const { env: base, warning } = await userDefaultEnvironment();
  if (warning) console.error(`WARNING: ${warning}.`);
  const child = childEnvironment(base, { profile, assignments: split.assignments });
  if (fakeClaude) child.variables.set('MONOLITH_DEV_CLAUDE_EXE', fakeClaude);
  if (gitTools) child.variables.set('MONOLITH_DEV_GIT_TOOLS', gitTools);
  for (const [name, value] of split.knobs) child.variables.set(name, value);
  for (const notice of providerVariableNotices(child.removed)) console.error(notice);

  if (options.showEnvironment) {
    for (const line of formatChildEnvironment(child)) console.log(line);
    if (!command) return 0;
  }
  if (!command) throw new Error(`No command given. ${USAGE}`);

  const fromCaller = (path) => resolve(callerDirectory, path);
  const isClaude = isClaudeCommand(command);
  if (isClaude && !profileId) throw new Error('A real claude needs a dev profile: add --profile-id <id> (never the default ~/.claude).');
  if (harness && (!profileId || isClaude)) throw new Error('--harness needs --profile-id and a program that starts claude itself (not claude).');
  if (profileId && !isClaude && !harness) {
    throw new Error(
      '--profile-id with a program other than claude needs --harness, so the claude it starts gets the gate, sign-in and guard checks. Without --profile-id the sandbox profile is used.',
    );
  }
  const paths = initializeDevProfile(child.profileId);
  const scratch = scratchRoot();

  let exe;
  let commandArgs = given;
  let cwd;
  if (isClaude) {
    const kind = claudeInvocationKind(commandArgs);
    if (kind === 'refused') {
      throw new Error(
        `Refusing 'claude ${commandArgs[0]}': sign-in, install/update, remote-control and other hosting or cloud subcommands are run by the user, or through a harness.`,
      );
    }
    if (options.allowBelowGate && kind !== 'info') {
      throw new Error('--allow-below-gate is only for --version and --help; sessions and subcommands need a CLI at or above the gate.');
    }
    cwd = options.workingDirectory ? fromCaller(options.workingDirectory) : join(scratch, 'MONOLITH-CANARY-0');
    assertScratchWorkingDirectory(cwd);
    ensureDir(cwd);
    const preferred = /[\\/]/.test(command) ? command : null;
    const selected = selectClaudeExecutable({
      env: child.variables,
      preferred,
      allowBelowGate: options.allowBelowGate,
      cwd,
      baseDirectory: callerDirectory,
    });
    exe = selected.path;
    if (kind === 'session') {
      if (hasBareFlag(commandArgs)) throw new Error('Refusing --bare: bare mode never uses the subscription login.');
      assertNoProjectSettings(cwd);
      const settings = splitSettingsArgument(commandArgs, callerDirectory);
      const guardJson = devSettingsGuardJson(settings.settings);
      assertDevProfileSignedIn({ exe, env: child.variables, paths, cwd });
      commandArgs = ['--settings', guardJson, ...settings.rest];
    }
  } else {
    exe = resolveCommandOnPath(command, child.variables, callerDirectory);
    cwd = options.workingDirectory ? fromCaller(options.workingDirectory) : callerDirectory;
    ensureDir(cwd);
    if (harness) {
      assertScratchWorkingDirectory(scratch);
      ensureDir(scratch);
      const selected = selectClaudeExecutable({ env: child.variables, cwd: scratch });
      assertDevProfileSignedIn({ exe: selected.path, env: child.variables, paths, cwd: scratch });
      child.variables.set('MONOLITH_DEV_CLAUDE_EXE', selected.path);
      child.variables.set('MONOLITH_DEV_CLAUDE_SETTINGS', devSettingsGuardJson(null));
      child.variables.set('MONOLITH_DEV_SCRATCH_ROOT', scratch);
    }
  }
  if (!statSync(cwd).isDirectory()) throw new Error(`${cwd} is not a folder.`);
  return runInteractive(exe, commandArgs, { env: child.variables, cwd });
}

if (isMainModule(import.meta)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`clean-env: ${e.message}`);
      process.exitCode = 1;
    },
  );
}
