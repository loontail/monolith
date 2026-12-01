#!/usr/bin/env node
// Signs a Monolith dev profile in to Claude Code. Run it yourself, in your own terminal window.
//
// Creates <dev root>/profiles/<id>/ (a folder only you can open; claude/ and tmp/), writes the
// profile's settings.json (cleanupPeriodDays 3650) when it is missing, builds the clean spawn
// environment (docs/constraints.md Appendix B) with CLAUDE_CONFIG_DIR=.../profiles/<id>/claude
// and CLAUDE_CODE_TMPDIR=.../profiles/<id>/tmp, and starts the real claude (at or above the
// version gate) in a scratch folder so you can sign in with Claude Code's own flow. Afterwards
// it shows `claude auth status` for the profile. The dev root is %LOCALAPPDATA%\Monolith-dev on
// Windows and ~/Library/Application Support/Monolith-dev on macOS.
//
// Nothing is recorded or parsed: the sign-in happens entirely inside Claude Code in this
// window. The script needs an interactive terminal, refuses to run inside a Claude Code session
// and asks you to type the profile id before it starts. These checks stop accidental runs from
// an agent's or harness's shell; they are no barrier against a same-user process that
// deliberately hosts a pseudo terminal. The rule that counts is the agent rule: agents never
// run this script or /login.
//
// Usage: node scripts/login-profile.mjs <id> [--claude <path to claude>]
// Example: node scripts/login-profile.mjs spike-a

import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

import { assertDevProfileId, childEnvironment, providerVariableNotices, SANDBOX_PROFILE_ID } from './lib/dev-env.mjs';
import { selectClaudeExecutable } from './lib/dev-claude.mjs';
import { assertScratchWorkingDirectory, initializeDevProfile, scratchRoot } from './lib/dev-paths.mjs';
import { runInteractive } from './lib/dev-process.mjs';
import { userDefaultEnvironment } from './lib/user-env.mjs';

const USAGE = 'Usage: node scripts/login-profile.mjs <id> [--claude <path to claude>]';

async function main(argv) {
  let profileId = null;
  let claude = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--claude') {
      if (i + 1 >= argv.length) throw new Error(`--claude needs a path. ${USAGE}`);
      claude = argv[++i];
    } else if (a === '--help' || a === '-h') {
      console.log(USAGE);
      return 0;
    } else if (a.startsWith('-')) {
      throw new Error(`Unknown option '${a}'. ${USAGE}`);
    } else if (profileId) {
      throw new Error(`Unexpected argument '${a}'. ${USAGE}`);
    } else {
      profileId = a;
    }
  }
  if (!profileId) throw new Error(`Missing profile id. ${USAGE}`);
  assertDevProfileId(profileId);
  if (profileId === SANDBOX_PROFILE_ID) throw new Error(`'${profileId}' is reserved for indirect runs; pick another id.`);

  // Sign-in needs a human at an interactive terminal. These checks catch accidental runs from
  // an agent's shell; they are not a security boundary.
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run this script yourself in an interactive terminal window.');
  if (process.env.CLAUDECODE || process.env.CLAUDE_CODE_CHILD_SESSION) {
    throw new Error('This shell belongs to a Claude Code session. Open your own terminal window and run the script there.');
  }

  const paths = initializeDevProfile(profileId);
  const { env: base, warning } = await userDefaultEnvironment();
  if (warning) console.error(`WARNING: ${warning}.`);
  const child = childEnvironment(base, { profile: paths });
  for (const notice of providerVariableNotices(child.removed)) console.error(notice);

  const cwd = join(scratchRoot(), `login-${profileId}`);
  assertScratchWorkingDirectory(cwd);
  mkdirSync(cwd, { recursive: true });
  const selected = selectClaudeExecutable({ env: child.variables, preferred: claude, cwd, baseDirectory: process.cwd() });

  console.log('');
  console.log(`Monolith dev profile '${profileId}'`);
  console.log(`  CLAUDE_CONFIG_DIR = ${paths.configDir}`);
  console.log(`  claude            = ${selected.path} (${selected.version})`);
  console.log(`  working folder    = ${cwd}`);
  console.log('');
  console.log('Claude Code starts next. In it:');
  console.log('  1. Finish the first-run screens (theme, trust for this scratch folder).');
  console.log('  2. Sign in with your Claude account (subscription). If no sign-in screen appears, type /login.');
  console.log('  3. When Claude Code says you are signed in, type /exit.');
  console.log('');
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const typed = await prompt.question(`Type the profile id (${profileId}) to start, or anything else to cancel: `);
  prompt.close();
  if (typed !== profileId) {
    console.log('Cancelled.');
    return 1;
  }

  const claudeExit = await runInteractive(selected.path, [], { env: child.variables, cwd });
  console.log('');
  console.log('Sign-in status of this profile (expect authMethod claude.ai and this configDirectory):');
  await runInteractive(selected.path, ['auth', 'status'], { env: child.variables, cwd });
  console.log('');
  console.log(`Done (claude exited with ${claudeExit}). You can close this window.`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`login-profile: ${e.message}`);
      process.exitCode = 1;
    },
  );
}
