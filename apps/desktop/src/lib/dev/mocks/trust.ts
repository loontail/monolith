// DEV ONLY. The folder trust gate in the dev mocks: which folders are trusted, what a folder
// runs, and starts and sends refused until the user trusts it.

import type { TrustItem, TrustStatus } from '$lib/runtime/types';
import { fail, ok, wait, type MockArea } from './registry';
import { PROJECTS } from './sidebar';
import type { MockWorld } from './world';

const TRUST_FLAGS = ['trust', 'trust-changed', 'trust-empty', 'trust-blocking'];

function trustStatus(world: MockWorld, projectId: string): TrustStatus {
  const blocking = world.flags.has('trust-blocking');
  const item = (
    kind: TrustItem['kind'],
    name: string,
    detail: string | null,
    source: string,
    warning: string | null = null,
  ): TrustItem => ({ kind, name, detail, source, warning, blocking: false });
  const items: TrustItem[] = world.flags.has('trust-empty')
    ? [item('instructions', 'CLAUDE.md', null, 'CLAUDE.md')]
    : [
        item('hook', 'PreToolUse', 'node .claude/hooks/check-paths.js', '.claude\\settings.json'),
        item(
          'hook',
          'SessionStart',
          'pwsh -File scripts/dev-env.ps1',
          '.claude\\settings.json',
          'sessionStart',
        ),
        item('mcpServer', 'issue-tracker', 'npx -y @acme/tracker-mcp', '.mcp.json'),
        item('plugin', 'formatter@acme-tools', null, '.claude\\settings.json'),
        item('env', 'RUST_LOG', null, '.claude\\settings.local.json'),
        item('env', 'ANTHROPIC_BASE_URL', null, '.claude\\settings.json', 'providerOverride'),
        item('skill', 'release-notes', null, '.claude\\skills'),
        item('instructions', 'CLAUDE.md', null, 'CLAUDE.md'),
      ];
  if (blocking)
    items.unshift({
      ...item('helper', 'apiKeyHelper', 'node scripts/key.js', '.claude\\settings.json', 'credentials'),
      blocking: true,
    });
  return {
    trusted: world.trusted.has(projectId),
    fingerprint: `fp-${projectId}`,
    changed: world.flags.has('trust-changed') && !world.trusted.has(projectId),
    blocking,
    folder: PROJECTS.find((p) => p.id === projectId)?.path ?? null,
    items,
  };
}

export const trust: MockArea = {
  flags: {
    trust: 'starts and sends are refused until the folder is trusted',
    'trust-changed': 'the folder was trusted before with another fingerprint',
    'trust-empty': 'a folder that runs nothing on its own',
    'trust-blocking': 'a folder with its own apiKeyHelper: chats are refused there',
  },
  init: (world) => {
    if (!TRUST_FLAGS.some((f) => world.flags.has(f))) for (const p of PROJECTS) world.trusted.add(p.id);
  },
  gate: (world, projectId) =>
    world.trusted.has(projectId) ? null : fail('trustRequired', 'The folder is not trusted yet.'),
  runtime: (world) => ({
    trust: {
      status: async (projectId) => {
        await wait(250);
        return ok(trustStatus(world, projectId));
      },
      accept: async (projectId) => {
        await wait(200);
        if (world.flags.has('trust-blocking'))
          return fail('projectApiKeyHelper', 'The folder sets an apiKeyHelper.');
        world.trusted.add(projectId);
        return ok(trustStatus(world, projectId));
      },
    },
  }),
};
