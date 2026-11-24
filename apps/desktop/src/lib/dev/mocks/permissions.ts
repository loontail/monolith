// DEV ONLY. The Permissions view in the dev mocks (W3-07; docs/design/permissions.md): what a
// chat's Claude Code answers to `list_permission_rules`, shaped as the runtime's projection
// (crates/monolith-adapter-claude/src/stream/permissions.rs). Read-only: the port has no
// write. Nothing here is real data; paths use placeholders.

import type { PermissionRule, PermissionRules, RuleBehavior, RuleEditability } from '$lib/runtime/types';
import { fail, ok, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

const rule = (
  behavior: RuleBehavior,
  source: string,
  text: string,
  editability: RuleEditability,
  extra: Partial<PermissionRule> = {},
): PermissionRule => ({
  behavior,
  source,
  rule: text,
  description: null,
  editability,
  notInEffect: false,
  ...extra,
});

const described = (prefix: string, emphasis: string | null, suffix: string | null = null) => ({
  description: { prefix, emphasis, suffix },
});

/** Monolith's own launch rules: its data folders and the other accounts are off limits. */
function launchRules(): PermissionRule[] {
  const data = '//c/Users/<user>/AppData/Local/Monolith-dev';
  return [
    rule('deny', 'flagSettings', `Read(${data}/db/**)`, 'readonly'),
    rule('deny', 'flagSettings', `Edit(${data}/db/**)`, 'readonly'),
    rule('deny', 'flagSettings', `Read(${data}/runtime/**)`, 'readonly'),
    rule('deny', 'cliArg', `Read(${data}/profiles/work/**)`, 'session'),
  ];
}

function richRules(managed: boolean): PermissionRule[] {
  const off = { notInEffect: managed };
  return [
    rule(
      'allow',
      'session',
      'Bash(cargo test:*)',
      'session',
      described('Any Bash command starting with ', 'cargo test'),
    ),
    rule('allow', 'session', 'Read(//c/Users/<user>/notes/**)', 'session'),
    rule('allow', 'localSettings', 'Bash(pnpm -C apps/desktop test:*)', 'persistent', {
      ...described('Any Bash command starting with ', 'pnpm -C apps/desktop test'),
      ...off,
    }),
    rule('allow', 'projectSettings', 'WebFetch(domain:docs.rs)', 'persistent', {
      ...described('Fetches from ', 'docs.rs'),
      ...off,
    }),
    rule('allow', 'userSettings', 'mcp__issue-tracker', 'persistent', {
      ...described('Every tool of the MCP server', 'issue-tracker'),
      ...off,
    }),
    rule(
      'allow',
      'command',
      'Bash(git status:*)',
      'readonly',
      described('Any Bash command starting with ', 'git status'),
    ),
    ...(managed
      ? [rule('allow', 'policySettings', 'WebFetch(domain:intranet.example.com)', 'readonly')]
      : []),
    rule('ask', 'projectSettings', 'Bash(git push:*)', 'persistent', {
      ...described('Any Bash command starting with ', 'git push'),
      ...off,
    }),
    rule('ask', 'userSettings', 'Bash(rm:*)', 'persistent', {
      ...described('Any Bash command starting with ', 'rm'),
      ...off,
    }),
    ...(managed ? [rule('ask', 'policySettings', 'Bash(curl:*)', 'readonly')] : []),
    rule('deny', 'policySettings', 'Read(./.env)', 'readonly', described('Reads of', './.env')),
    rule('deny', 'userSettings', 'Bash(git reset --hard:*)', 'persistent', off),
    ...launchRules(),
  ];
}

function rulesOf(world: MockWorld, sessionId: string): PermissionRules {
  const f = world.flags;
  const rich = f.has('perm-rules') || f.has('perm-managed') || f.has('perm-errors');
  const managed = f.has('perm-managed');
  const s = world.sessions.get(sessionId);
  const folders = (s?.options.addDirs ?? []).map((path) => ({ path, source: 'cliArg' }));
  return {
    rules: rich ? richRules(managed) : launchRules(),
    workspaceDirectories: rich
      ? [{ path: 'C:\\Users\\<user>\\notes', source: 'session' }, ...folders]
      : folders,
    originalCwd: f.has('perm-errors') ? null : 'C:\\src\\monolith',
    managedOnly: managed,
    errors: f.has('perm-errors')
      ? [
          {
            file: 'C:\\src\\monolith\\.claude\\settings.local.json',
            path: 'permissions.allow',
            message: 'Expected array, received string',
          },
          { file: null, path: '', message: 'Invalid JSON: Unexpected token } at position 212' },
        ]
      : [],
    withheld: f.has('perm-errors'),
    truncated: f.has('perm-errors'),
    readAt: Date.now(),
  };
}

export const permissions: MockArea = {
  flags: {
    'perm-rules': "the chats' Claude Code reports rules from every scope, session grants and described rules",
    'perm-managed':
      'like perm-rules, under a managed allowManagedPermissionRulesOnly (other rules not in effect)',
    'perm-errors': 'like perm-rules, with two skipped settings files and a withheld, cut-down answer',
    'perm-refuse': 'reading the rules fails (the CLI refuses list_permission_rules)',
  },
  runtime: (world) => ({
    permissions: {
      // D1: the view asks on open and on Refresh; a chat without a process asks nothing.
      rules: async (sessionId) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return ok(null);
        await wait(200);
        if (world.flags.has('perm-refuse'))
          return fail('controlRequestRefused', 'Claude Code refused the request: unsupported subtype');
        return ok(rulesOf(world, sessionId));
      },
    },
  }),
};
