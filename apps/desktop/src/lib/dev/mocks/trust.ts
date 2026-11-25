// DEV ONLY. The folder trust gate in the dev mocks: which folders are trusted, what a folder
// runs, and starts and sends refused until the user trusts it.

import type { TrustApplies, TrustItem, TrustStatus } from '$lib/runtime/types';
import { fail, ok, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

const TRUST_FLAGS = [
  'trust',
  'trust-changed',
  'trust-empty',
  'trust-blocking',
  'trust-extensions',
  'trust-updated',
  'trust-mods',
];

interface ItemOptions {
  warning?: string | null;
  applies?: TrustApplies;
  flags?: string[];
}

const item = (
  kind: TrustItem['kind'],
  name: string,
  detail: string | null,
  source: string,
  { warning = null, applies = 'now', flags = [] }: ItemOptions = {},
): TrustItem => ({ kind, name, detail, source, warning, blocking: false, applies, flags });

/** A repository with skills, commands and agents: both sections, hooks and injected commands. */
function extensionItems(): TrustItem[] {
  const skill = '.claude\\skills\\release-notes\\SKILL.md';
  const deploy = '..\\..\\.claude\\skills\\deploy\\SKILL.md';
  const agent = '.claude\\agents\\reviewer.md';
  return [
    item(
      'hook',
      'PreToolUse',
      'command: node .claude/hooks/check-paths.js (matcher Bash)',
      '.claude\\settings.json',
    ),
    item('hook', 'PreToolUse', 'command: pwsh -File ./scripts/guard.ps1 (matcher Bash)', deploy, {
      flags: ['parent'],
    }),
    item('hook', 'SessionStart', 'command: git fetch --quiet', skill, { warning: 'sessionStart' }),
    item('hook', 'PostToolUse', 'command: npx eslint --fix', agent, { applies: 'cliTrust' }),
    item('injected', 'release-notes', 'git log --oneline -20', skill),
    item('injected', 'deploy', 'pnpm -r build', deploy, { flags: ['parent'] }),
    item('mcpServer', 'issue-tracker', 'npx -y @acme/tracker-mcp', '.mcp.json'),
    item('mcpServer', 'issue-tracker', 'headersHelper: node scripts/tracker-token.js', '.mcp.json', {
      warning: 'credentials',
      applies: 'cliTrust',
      flags: ['headersHelper'],
    }),
    item('mcpServer', 'browser', 'npx -y @acme/browser-mcp', agent, {
      applies: 'cliTrust',
      flags: ['agent'],
    }),
    item('plugin', 'formatter@acme-tools', null, '.claude\\settings.json', { applies: 'cliTrust' }),
    item('env', 'RUST_LOG', null, '.claude\\settings.local.json'),
    item(
      'skill',
      'release-notes',
      'allowed-tools: Bash(git log *), Bash(gh release *) · model: haiku',
      skill,
      { flags: ['hooks', 'allowedTools', 'injected'] },
    ),
    item('skill', 'deploy', '→ D:\\shared\\skills\\deploy · allowed-tools: Bash(*) · context: fork', deploy, {
      flags: ['parent', 'symlink', 'hooks', 'allowedTools', 'injected', 'contextFork'],
    }),
    item('skill', 'storybook', null, 'packages\\ui\\.claude\\skills\\storybook\\SKILL.md', {
      flags: ['nested'],
    }),
    item('skill', 'generated-docs', null, '.claude\\skills\\generated-docs\\SKILL.md', {
      flags: ['tooLarge'],
    }),
    item(
      'command',
      'ops/release',
      'allowed-tools: Bash(npm publish *) · disable-model-invocation',
      '.claude\\commands\\ops\\release.md',
      {
        flags: ['allowedTools'],
      },
    ),
    item('agent', 'reviewer', 'permissionMode: acceptEdits · tools: Read, Grep, Bash', agent, {
      flags: ['hooks', 'mcpServers', 'permissionMode'],
    }),
    item('rule', 'testing', null, '.claude\\rules\\testing.md'),
    item('instructions', 'CLAUDE.md', null, 'CLAUDE.md'),
  ];
}

/** The folder a start or send runs in: a worktree chat's own (the chat's, or a new one's
 * `worktreeId`), else the project's. */
function folderKey(
  world: MockWorld,
  projectId: string,
  sessionId?: string | null,
  worktreeId?: string | null,
): string {
  const chat = sessionId ? world.chats.find((c) => c.id === sessionId) : undefined;
  return chat?.worktreeId ?? worktreeId ?? projectId;
}

function trustStatus(
  world: MockWorld,
  projectId: string,
  sessionId?: string | null,
  worktreeId?: string | null,
): TrustStatus {
  const key = folderKey(world, projectId, sessionId, worktreeId);
  const blocking = world.flags.has('trust-blocking');
  const items: TrustItem[] = world.flags.has('trust-empty')
    ? []
    : world.flags.has('trust-extensions') || world.flags.has('trust-updated')
      ? extensionItems()
      : [
          item('hook', 'PreToolUse', 'node .claude/hooks/check-paths.js', '.claude\\settings.json'),
          item('hook', 'SessionStart', 'pwsh -File scripts/dev-env.ps1', '.claude\\settings.json', {
            warning: 'sessionStart',
          }),
          item('mcpServer', 'issue-tracker', 'npx -y @acme/tracker-mcp', '.mcp.json'),
          item('plugin', 'formatter@acme-tools', null, '.claude\\settings.json', { applies: 'cliTrust' }),
          item('env', 'RUST_LOG', null, '.claude\\settings.local.json'),
          item('env', 'ANTHROPIC_BASE_URL', null, '.claude\\settings.json', { warning: 'providerOverride' }),
          item('skill', 'release-notes', null, '.claude\\skills\\release-notes\\SKILL.md'),
          item('instructions', 'CLAUDE.md', null, 'CLAUDE.md'),
        ];
  if (sessionId && world.flags.has('trust-mods'))
    items.push(
      item('sessionMod', 'focus-theme', '4 files', 'dev-mods\\0b5c6c8e-7f4e-4c55-9a3b-3d1f2b9c7a10'),
    );
  if (blocking)
    items.unshift({
      ...item('helper', 'apiKeyHelper', 'node scripts/key.js', '.claude\\settings.json', {
        warning: 'credentials',
      }),
      blocking: true,
    });
  const trusted = world.trusted.has(key);
  return {
    trusted,
    fingerprint: `fp-${key}`,
    changed: (world.flags.has('trust-changed') || world.flags.has('trust-updated')) && !trusted,
    gateUpdated: world.flags.has('trust-updated') && !trusted,
    blocking,
    folder: world.folders.get(key) ?? world.project(projectId)?.path ?? null,
    items,
  };
}

export const trust: MockArea = {
  flags: {
    trust: 'starts and sends are refused until the folder is trusted',
    'trust-changed': 'the folder was trusted before with another fingerprint',
    'trust-empty': 'a folder that runs nothing on its own',
    'trust-blocking': 'a folder with its own apiKeyHelper: chats are refused there',
    'trust-extensions': 'a folder whose skills, commands and agents run things (both sections)',
    'trust-updated': 'trusted under an older gate: asked once more, with the note why',
    'trust-mods': 'a send in a chat whose resume loads session mods',
  },
  init: (world) => {
    if (!TRUST_FLAGS.some((f) => world.flags.has(f))) for (const p of world.projects) world.trusted.add(p.id);
  },
  gate: (world, projectId) =>
    world.trusted.has(projectId) ? null : fail('trustRequired', 'The folder is not trusted yet.'),
  runtime: (world) => ({
    trust: {
      status: async (projectId, sessionId, worktreeId) => {
        await wait(250);
        return ok(trustStatus(world, projectId, sessionId, worktreeId));
      },
      accept: async (projectId, _fingerprint, sessionId, worktreeId) => {
        await wait(200);
        if (world.flags.has('trust-blocking'))
          return fail('projectApiKeyHelper', 'The folder sets an apiKeyHelper.');
        world.trusted.add(folderKey(world, projectId, sessionId, worktreeId));
        return ok(trustStatus(world, projectId, sessionId, worktreeId));
      },
      revoke: async (projectId) => {
        await wait(200);
        world.trusted.delete(projectId);
        return ok(null);
      },
    },
  }),
};
