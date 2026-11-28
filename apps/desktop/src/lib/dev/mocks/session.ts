// DEV ONLY. A chat's CLI process in the dev mocks: what it reports when it starts (the init
// sequence, its tools and commands) and the refusals of a start or send.

import type { Value } from '$lib/ipc/client';
import type { CommandError } from '$lib/runtime/types';
import { MOCK_MODELS, resolved } from './composer';
import { fail, ok, wait, type MockArea } from './registry';
import { Script } from './script';
import { PROJECTS } from './sidebar';
import { MOCK_CLI_VERSION, type MockSession } from './world';

const REFUSALS: Readonly<Record<string, [string, string, CommandError['kind']]>> = {
  'refusal-cli': [
    'noInstallation',
    'No claude.exe was found (checked PATH and the default install folders).',
    'unavailable',
  ],
  'refusal-gate': ['belowGate', 'claude.exe 2.1.200 is below the required 2.1.330.', 'refused'],
  'refusal-identity': [
    'identityMismatch',
    'auth status reports configDirectory C:\\Users\\<user>\\.claude, not this profile’s folder.',
    'refused',
  ],
  'refusal-bridge': [
    'bridgeUnavailable',
    'The loopback bridge did not start (port bind failed).',
    'unavailable',
  ],
  'refusal-signin': ['notSignedIn', 'The profile Work has no sign-in yet.', 'refused'],
  'refusal-cap': [
    'profileCap',
    'this account already runs as many chats as it may at once; 2 of them can be stopped to make room',
    'refused',
  ],
  'refusal-busy': ['profileBusy', 'the profile ab12cd34 runs 4 sessions (the limit)', 'refused'],
  'refusal-identity-changed': [
    'chatIdentityChanged',
    'this chat started under a different sign-in of this account; it stays readable but cannot continue under the current one',
    'refused',
  ],
};

const SLASH = [
  'compact',
  'review',
  'init',
  'context',
  'cost',
  'memory',
  'pr-comments',
  'security-review',
  'todos',
];

const TOOLS = ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Glob', 'Task', 'TodoWrite', 'WebFetch', 'Workflow'];

/** The MCP servers a started CLI reports, by name and state. */
export type InitServers = { name: string; status: string }[];

const SERVERS: InitServers = [{ name: 'issue-tracker', status: 'connected' }];

/** What a started CLI reports first (the init event, adapter `stream/init.rs`). */
function initPayload(
  id: string,
  cwd: string,
  servers: InitServers,
  model = 'claude-opus-5-5',
  permissionMode = 'default',
): Record<string, Value> {
  return {
    vendorSessionId: `vendor-${id}`,
    main: true,
    source: 'init',
    model,
    permissionMode,
    cwd,
    tools: TOOLS,
    slashCommands: SLASH,
    mcpServers: servers,
    plugins: [],
    apiKeySource: 'none',
    claudeCodeVersion: MOCK_CLI_VERSION,
    capabilities: ['interrupt_cancel_queued_v1', 'msg_lifecycle_v1'],
    outputStyle: 'default',
    effort: null,
    loadedPlugins: [],
    pluginErrors: [],
    skills: [],
    agents: ['general-purpose', 'Explore', 'Plan'],
    terminalSlashCommands: [],
    fastModeState: 'off',
  };
}

/**
 * The richer list the CLI reports for the `/` menu (`commandsChanged`), with the origin the
 * runtime adds: all Claude Code's own here.
 */
const COMMANDS: Value = (
  [
    {
      name: 'compact',
      description: 'Clear the conversation but keep a summary in context',
      argumentHint: '[instructions]',
    },
    { name: 'review', description: 'Review a pull request', argumentHint: '' },
    { name: 'init', description: 'Write a CLAUDE.md for this folder', argumentHint: '' },
    { name: 'context', description: 'Show what fills the context window', argumentHint: '' },
    { name: 'cost', description: 'Show the cost of this conversation', argumentHint: '' },
    { name: 'memory', description: 'Edit the memory files', argumentHint: '' },
    { name: 'pr-comments', description: 'Show the comments of a pull request', argumentHint: '' },
    {
      name: 'security-review',
      description: 'Review the pending changes for security issues',
      argumentHint: '',
    },
    { name: 'todos', description: 'Show the todo list', argumentHint: '' },
  ] as Record<string, Value>[]
).map((c) => ({ ...c, builtin: true, origin: 'builtin' }));

export function initScript(
  id: string,
  catalog = true,
  cwd = PROJECTS[0]?.path ?? '',
  servers: InitServers = SERVERS,
): Script {
  const s = new Script(`${id}-init`)
    .add('processStarted', { pid: 4242 }, 0)
    .add('commandsChanged', { commands: COMMANDS }, 100);
  if (catalog) s.add('modelsChanged', { models: MOCK_MODELS as unknown as Value }, 10);
  return s
    .add(
      'settingsReported',
      {
        effort: 'medium',
        ultracode: false,
        ultracodeAvailable: true,
        sources: ['account', 'project', 'local'],
      },
      40,
    )
    .add('vendorSessionStarted', initPayload(id, cwd, servers), 200);
}

/** What a CLI that starts now reports, live (a send that starts or resumes the chat). */
export function initLive(s: MockSession): void {
  s.emit('commandsChanged', { commands: COMMANDS });
  if (!s.world.flags.has('no-catalog')) s.emit('modelsChanged', { models: MOCK_MODELS as unknown as Value });
  s.emit('settingsReported', {
    effort: s.options.effort ?? 'medium',
    ultracode: s.options.ultracode === true,
    ultracodeAvailable: true,
    sources: ['account', 'chat'],
  });
  s.emit(
    'vendorSessionStarted',
    initPayload(
      s.chat.id,
      s.world.project(s.chat.projectId)?.path ?? 'C:\\src',
      SERVERS,
      resolved(s.options.model),
      s.options.permissionMode ?? 'default',
    ),
  );
}

export const session: MockArea = {
  flags: {
    'refusal-cli': 'starts and sends are refused: no claude.exe',
    'refusal-gate': 'starts and sends are refused: the CLI is below the gate',
    'refusal-identity': 'starts and sends are refused: the sign-in does not match',
    'refusal-bridge': 'starts and sends are refused: the bridge did not start',
    'refusal-signin': 'starts and sends are refused: the account is not signed in',
    'refusal-cap':
      'starts and sends are refused at the profile cap; two idle chats of the same account can be stopped (then it goes on)',
    'refusal-busy': 'starts and sends are refused at the profile cap; no chat of the account is idle',
    'refusal-identity-changed':
      'sends are refused: the chat started under a different sign-in of its account',
  },
  gate: (world) => {
    const refusal = Object.keys(REFUSALS).find((f) => world.flags.has(f));
    if (!refusal) return null;
    const [code, message, kind] = REFUSALS[refusal] as [string, string, CommandError['kind']];
    return fail(code, message, kind);
  },
  runtime: (world) => ({
    sessions: {
      // The cap refusal's list: the other idle chats of the first chat's account (Work).
      idleChats: async (profileId) => {
        await wait(150);
        const idle = world.chats
          .filter((c) => c.profileId === profileId && c.status.state !== 'working')
          .slice(1, 3)
          .map((c) => ({ sessionId: c.id, title: c.title }));
        return ok(idle);
      },
      // "Stop idle chats": they end, and the cap no longer refuses (the retry goes through).
      stopIdle: async (_profileId, sessionIds) => {
        await wait(600);
        world.flags.delete('refusal-cap');
        return ok({ stopped: sessionIds, skipped: [] });
      },
    },
  }),
};
