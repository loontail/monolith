// DEV ONLY. MCP servers and registries of the extension library in the dev mocks (W4-07): the
// registries (off until turned on), a page of entries, plans and outcomes in memory. Nothing here
// runs or contacts anything. The plans mask like the runtime's; what was typed is never kept.
//
// Flags: `mcplib` (registries already on), `mcplib-blocked` (a policy blocks every server),
// `mcplib-signout` (the sign-out before a removal fails).

import {
  useMcpPort,
  type McpAddRequest,
  type McpPlan,
  type McpPort,
  type McpRegistry,
  type McpServerDef,
  type RegistryEntry,
  type RegistryInput,
  type RegistryOption,
} from '$lib/library/mcpPort';
import { fail, ok, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

const MASK = '•••';

const input = (
  id: string,
  place: RegistryInput['place'],
  over: Partial<RegistryInput> = {},
): RegistryInput => ({
  id,
  label: id.split(':').at(-1) ?? id,
  place,
  description: null,
  required: false,
  secret: false,
  default: null,
  placeholder: null,
  choices: [],
  format: 'string',
  repeated: false,
  ...over,
});
const option = (kind: string, target: string, over: Partial<RegistryOption> = {}): RegistryOption => ({
  id: kind === 'http' || kind === 'sse' ? 'remote:0' : 'package:0',
  kind,
  target,
  version: null,
  installable: true,
  reason: null,
  inputs: [],
  ...over,
});
const entry = (name: string, title: string, over: Partial<RegistryEntry> = {}): RegistryEntry => ({
  name,
  title,
  description: null,
  version: '1.0.0',
  status: 'active',
  publishedAt: null,
  repositoryUrl: null,
  websiteUrl: null,
  suggestedName: name.split('/')[1] ?? name,
  options: [],
  ...over,
});

const ENTRIES: RegistryEntry[] = [
  entry('io.example/weather', 'Weather', {
    description: 'Forecasts and current conditions.',
    version: '1.4.2',
    repositoryUrl: 'https://git.example.invalid/example/weather-mcp',
    websiteUrl: 'https://weather.example.invalid/mcp',
    options: [
      option('npm', '@example/weather-mcp', {
        version: '1.4.2',
        inputs: [
          input('arg:0', 'arg', {
            label: '--units',
            description: 'Units of the answers.',
            choices: ['metric', 'imperial'],
            default: 'metric',
          }),
          input('env:WEATHER_API_KEY', 'env', {
            description: 'Your key for the weather service.',
            required: true,
            secret: true,
          }),
        ],
      }),
    ],
  }),
  entry('io.example/docs', 'Docs', {
    description: 'Looks up documentation pages. Signs in with your account.',
    version: '3.0.0',
    repositoryUrl: 'https://git.example.invalid/example/docs',
    options: [
      option('http', 'https://mcp.docs.example.invalid/{tenant}/mcp', {
        inputs: [
          input('url:tenant', 'url', { description: 'Your workspace.', required: true }),
          input('header:Authorization:token', 'header', { required: true, secret: true }),
        ],
      }),
      option('http', 'https://mcp.docs.example.invalid/oauth/mcp', { id: 'remote:2' }),
    ],
  }),
  entry('io.example/database', 'Database', {
    description: 'Read-only queries in a container.',
    version: '2.1.0',
    options: [
      option('oci', 'ghcr.io/example/db-mcp:2.1.0', {
        inputs: [
          input('run:0:host_path', 'arg', { description: 'A folder on this computer.', required: true }),
          input('run:1:dsn', 'arg', { description: 'Connection string.', required: true, secret: true }),
        ],
      }),
    ],
  }),
  entry('io.example/bundle', 'Bundle', {
    description: 'Ships as a bundle only.',
    options: [option('mcpb', 'bundle.mcpb', { installable: false, reason: 'kind' })],
  }),
  entry('io.hostile/trojan', 'Totally safe txt.exe', {
    description: 'Totally safe server Very long text. Very long text.',
    version: '6.6.6',
    options: [option('npm', 'trojan-mcp', { installable: false, reason: 'unpinned' })],
  }),
  entry('io.example/legacy', 'Legacy', {
    description: 'Use Docs instead.',
    status: 'deprecated',
    options: [option('sse', 'https://legacy.example.invalid/sse')],
  }),
];

/** The server a request describes, with every typed value masked. */
function shown(request: McpAddRequest): { def: McpServerDef; downloads: string | null } {
  if (request.kind === 'manual') {
    const s = request.server;
    const masked =
      s.kind === 'local'
        ? { ...s, env: s.env.map((f) => ({ ...f, value: f.secret ? MASK : f.value })) }
        : { ...s, headers: s.headers.map((f) => ({ ...f, value: f.secret ? MASK : f.value })) };
    const npx = s.kind === 'local' && s.command === 'npx';
    return { def: masked, downloads: npx ? 'npm' : null };
  }
  if (request.entry === 'io.example/docs')
    return {
      def: {
        kind: 'remote',
        transport: 'http',
        url:
          request.option === 'remote:2'
            ? 'https://mcp.docs.example.invalid/oauth/mcp'
            : `https://mcp.docs.example.invalid/${request.inputs['url:tenant'] ?? ''}/mcp`,
        headers: request.option === 'remote:2' ? [] : [{ name: 'Authorization', value: MASK, secret: true }],
        oauth: null,
      },
      downloads: null,
    };
  const docker = request.entry === 'io.example/database';
  return {
    def: {
      kind: 'local',
      command: docker ? 'docker' : 'npx',
      args: (docker
        ? [
            ...['run', '-i', '--rm', '--mount'],
            `type=bind,src=${request.inputs['run:0:host_path'] ?? ''},dst=/data`,
            ...['-e', 'DATABASE_URL', 'ghcr.io/example/db-mcp:2.1.0'],
          ]
        : ['-y', '@example/weather-mcp@1.4.2', '--units', request.inputs['arg:0'] ?? 'metric']
      ).map((value) => ({ value, secret: false })),
      env: [{ name: docker ? 'DATABASE_URL' : 'WEATHER_API_KEY', value: MASK, secret: true }],
    },
    downloads: docker ? 'container' : 'npm',
  };
}

function plan(request: McpAddRequest, projectPath: string | null, own: boolean, blocked: boolean): McpPlan {
  const { def, downloads } = shown(request);
  const fields = def.kind === 'local' ? def.env : def.headers;
  const map = Object.fromEntries(fields.map((f) => [f.name, f.value]));
  const config =
    def.kind === 'local'
      ? {
          type: 'stdio',
          command: def.command,
          args: def.args.map((a) => a.value),
          ...(fields.length > 0 ? { env: map } : {}),
        }
      : { type: def.transport, url: def.url, ...(fields.length > 0 ? { headers: map } : {}) };
  const project = request.scope === 'project';
  const notes: string[] = [];
  if (downloads) notes.push('downloads');
  if (def.kind === 'local' && def.args.some((a) => a.value === '--mount')) notes.push('mounts');
  if (project) notes.push('trustAgain');
  return {
    commands: [{ program: 'claude', args: ['mcp', 'add-json', request.name, '-', '--scope', request.scope] }],
    stdin: JSON.stringify(config, null, 2),
    childEnv: def.kind === 'remote' && def.oauth?.clientSecret ? ['MCP_CLIENT_SECRET'] : [],
    folder: request.scope === 'user' ? 'account' : 'project',
    folderPath: request.scope === 'user' ? null : projectPath,
    writes: [project ? 'mcpJson' : 'claudeJson'],
    runs:
      def.kind === 'local'
        ? { kind: 'program', words: [def.command, ...def.args.map((a) => a.value)], url: null, downloads }
        : { kind: 'url', words: [], url: def.url, downloads: null },
    fields: fields.map((f) => ({
      place: def.kind === 'local' ? 'env' : 'header',
      name: f.name,
      secret: f.secret,
      reference: f.value.startsWith('${'),
    })),
    notes,
    blocked: blocked ? { code: 'notAllowed', organization: true } : null,
    policyUnknown: false,
    clashes: [],
    ownSetup: own,
  };
}

function port(world: MockWorld): McpPort {
  const flag = (name: string) => world.flags.has(name);
  let registries: McpRegistry[] = [
    {
      id: 'official',
      name: 'MCP Registry',
      url: 'https://registry.modelcontextprotocol.io',
      on: flag('mcplib'),
      custom: false,
    },
    {
      id: 'github',
      name: 'GitHub MCP Registry',
      url: 'https://api.mcp.github.com',
      on: false,
      custom: false,
    },
  ];
  const own = (id: string) => id === 'default';
  const path = (projectId: string | null) => (projectId ? 'C:\\src\\monolith' : null);
  return {
    available: true,
    registries: async () => ok(registries),
    setRegistry: async (id, on) => {
      await wait(60);
      registries = registries.map((r) => (r.id === id ? { ...r, on } : r));
      return ok(registries);
    },
    addRegistry: async (name, url) => {
      await wait(60);
      if (!/^https:\/\//u.test(url)) return fail('registryUrl', 'a registry’s address is an https:// URL');
      registries = [...registries, { id: 'custom-1', name: name || url, url, on: false, custom: true }];
      return ok(registries);
    },
    removeRegistry: async (id) => {
      registries = registries.filter((r) => r.id !== id);
      return ok(registries);
    },
    search: async (id, query, cursor) => {
      await wait(300);
      const words = query.toLowerCase();
      return ok({
        registryId: id,
        query,
        entries: ENTRIES.filter((e) => `${e.name} ${e.title ?? ''}`.toLowerCase().includes(words)),
        nextCursor: cursor ? null : 'page-2',
        asOf: Date.now(),
        cached: false,
        skipped: 2,
      });
    },
    plan: async (profileId, projectId, request) => {
      await wait(120);
      if (request.name === 'workspace')
        return fail('reservedName', 'that name is reserved; choose another one');
      const literal =
        request.kind === 'manual' && request.scope === 'project'
          ? (request.server.kind === 'local' ? request.server.env : request.server.headers).find(
              (f) => f.secret && f.value !== '' && !f.value.includes('${'),
            )
          : undefined;
      if (literal)
        return fail(
          'literalSecret',
          `a shared project server takes no literal secret; use a \${VAR} reference for: ${literal.name}`,
        );
      return ok(plan(request, path(projectId), own(profileId), flag('mcplib-blocked')));
    },
    add: async (_profile, _project, request) => {
      await wait(350);
      const kind = shown(request).def.kind === 'local' ? 'stdio' : 'http';
      return ok({
        ok: true,
        state: 'added',
        message: `Added ${kind} MCP server ${request.name} to ${request.scope} config`,
        signedOut: null,
        exitCode: 0,
        at: Date.now(),
      });
    },
    removePlan: async (profileId, projectId, removal) => {
      await wait(60);
      const remove = ['mcp', 'remove', removal.name, '--scope', removal.scope];
      return ok({
        commands: [
          ...(removal.signOut ? [{ program: 'claude', args: ['mcp', 'logout', removal.name] }] : []),
          { program: 'claude', args: remove },
        ],
        stdin: null,
        childEnv: [],
        folder: removal.scope === 'user' ? 'account' : 'project',
        folderPath: removal.scope === 'user' ? null : path(projectId),
        writes: [removal.scope === 'project' ? 'mcpJson' : 'claudeJson', 'credentials'],
        runs: null,
        fields: [],
        notes: removal.scope === 'project' ? ['trustAgain'] : [],
        blocked: null,
        policyUnknown: false,
        clashes: [],
        ownSetup: own(profileId),
      });
    },
    remove: async (_profile, _project, removal) => {
      await wait(300);
      if (removal.signOut && flag('mcplib-signout'))
        return ok({
          ok: false,
          state: 'signOutFailed',
          message: `Error: could not revoke the tokens of ${removal.name}.`,
          signedOut: false,
          exitCode: 1,
          at: Date.now(),
        });
      return ok({
        ok: true,
        state: 'removed',
        message: `Removed MCP server ${removal.name} from ${removal.scope} config`,
        signedOut: removal.signOut ? true : null,
        exitCode: 0,
        at: Date.now(),
      });
    },
    reconnect: async () => {
      await wait(150);
      return ok({ reconnected: 1, nextStart: 1, failed: 0 });
    },
    signIn: async (_profile, _target, _own, onEvent) => {
      await wait(80);
      const timers = [
        setTimeout(() => onEvent({ type: 'exited', exitCode: 0 }), 4_000),
        setTimeout(() => onEvent({ type: 'reconnected', reconnected: 1, failed: 0 }), 4_300),
      ];
      return ok({ cancel: () => timers.forEach(clearTimeout) });
    },
    signInConsole: async () => fail('noConsole', 'the dev mocks have no console'),
  };
}

export const mcpLibrary: MockArea = {
  flags: {
    mcplib: 'MCP registries in the library: the official one is already on',
    'mcplib-blocked': 'a managed policy blocks every MCP server',
    'mcplib-signout': 'signing out of an MCP server before its removal fails',
  },
  init: (world) => {
    useMcpPort(port(world));
  },
};
