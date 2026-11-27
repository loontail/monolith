// DEV ONLY. Settings, Tools (docs/design/redesign/context-tools.md 2.7, 2.8): each account's servers,
// skills, plugins and hooks kept in memory, switched, removed and added as the core does it; the plugin
// marketplaces, a registry's answer and the plans. With `ref` the rows are the approved picture's.
// Nothing here is real data; paths use placeholders.

import { useToolsPort } from '$lib/tools/port';
import type {
  CatalogEntry,
  LibraryAction,
  LibraryMarketplace,
  LibraryPreview,
  McpPlan,
  McpRegistry,
  RegistryEntry,
  ServerDraft,
  ToolRow,
  ToolsPort,
  ToolsView,
} from '$lib/tools/port';
import type { CommandError, FileProblem, ProfileId, Result, ShownFile } from '$lib/runtime/types';
import { ATLAS } from './reference';
import { fail, ok, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

const ACCOUNT_DIR = 'C:\\Users\\<user>\\AppData\\Local\\Monolith-dev\\profiles\\<id>\\claude';

interface Store {
  rows: ToolRow[];
  problems: FileProblem[];
  checkedAt: number | null;
  etag: number;
}

const projectOf = (world: MockWorld, id: string) => world.projects.find((p) => p.id === id) ?? null;

function row(
  world: MockWorld,
  over: Partial<ToolRow> & Pick<ToolRow, 'id' | 'group' | 'name'>,
  project?: string,
): ToolRow {
  const p = project ? projectOf(world, project) : null;
  return {
    scope: p
      ? { kind: 'project', projectId: p.id, label: p.name }
      : { kind: 'user', projectId: null, label: '' },
    on: true,
    switchable: true,
    locked: null,
    menu: ['edit', 'remove'],
    needsSignIn: false,
    server: null,
    pluginId: null,
    hook: null,
    parked: false,
    place: p ? `${p.path}\\.claude\\settings.local.json` : `${ACCOUNT_DIR}\\settings.json`,
    etag: '1',
    ...over,
  };
}

/** The picture's rows (`stools`), or the demo world's. */
function rowsOf(world: MockWorld): ToolRow[] {
  const first = world.flags.has('ref') ? ATLAS : (world.projects[0]?.id ?? '');
  return [
    row(
      world,
      { id: 'server:issue-tracker', group: 'server', name: 'issue-tracker', server: 'shared' },
      first,
    ),
    row(world, { id: 'server:browser', group: 'server', name: 'browser', server: 'account' }),
    row(world, { id: 'server:database', group: 'server', name: 'database', server: 'account' }),
    row(world, { id: 'skill:release-notes', group: 'skill', name: 'release-notes' }, first),
    row(world, { id: 'skill:pdf', group: 'skill', name: 'pdf' }),
    row(world, { id: 'skill:deploy', group: 'skill', name: 'deploy', on: false }, first),
    row(world, {
      id: 'plugin:issue-kit',
      group: 'plugin',
      name: 'issue-kit',
      pluginId: 'issue-kit@acme-tools',
      menu: ['options', 'update', 'remove'],
    }),
    row(
      world,
      {
        id: 'hook:format',
        group: 'hook',
        name: 'format.ps1',
        hook: { event: 'PostToolUse', matcher: 'Write|Edit', kind: 'command', editable: true },
      },
      first,
    ),
  ];
}

const CATALOG: CatalogEntry[] = [
  {
    pluginId: 'lint-kit@acme-tools',
    name: 'lint-kit',
    marketplace: 'acme-tools',
    description: 'Lints the files an agent changed before the turn ends.',
    version: '1.4.0',
    installCount: null,
    sourceKind: 'path',
    deprecated: false,
  },
  {
    pluginId: 'deploy-helper@acme-tools',
    name: 'deploy-helper',
    marketplace: 'acme-tools',
    description: 'Deploys a preview of the branch and links it in the chat. Runs a command to install.',
    version: '0.9.2',
    installCount: null,
    sourceKind: 'command',
    deprecated: false,
  },
  {
    pluginId: 'release-notes@acme-tools',
    name: 'release-notes',
    marketplace: 'acme-tools',
    description: 'Writes release notes from the merged pull requests.',
    version: '2.0.1',
    installCount: null,
    sourceKind: 'path',
    deprecated: false,
  },
];

const ACME: LibraryMarketplace = {
  name: 'acme-tools',
  source: 'github',
  location: 'acme/tools',
  gitRef: null,
  tier: 'thirdParty',
  autoUpdate: false,
  autoUpdateFrom: 'default',
};
const MARKETS: LibraryMarketplace[] = [ACME];

const REGISTRIES: McpRegistry[] = [
  {
    id: 'official',
    name: 'MCP Registry',
    url: 'https://registry.modelcontextprotocol.io',
    on: false,
    custom: false,
  },
  { id: 'github', name: 'GitHub MCP Registry', url: 'https://api.mcp.github.com', on: false, custom: false },
];

const ENTRIES: RegistryEntry[] = [
  {
    name: 'io.example/weather',
    title: 'Weather',
    description: 'Forecasts by city.',
    version: '1.2.0',
    status: 'active',
    publishedAt: null,
    repositoryUrl: null,
    websiteUrl: null,
    suggestedName: 'weather',
    options: [
      {
        id: 'package:0',
        kind: 'npm',
        target: '@example/weather-mcp',
        version: '1.2.0',
        installable: true,
        reason: null,
        inputs: [
          {
            id: 'env:WEATHER_KEY',
            label: 'WEATHER_KEY',
            place: 'env',
            description: null,
            required: true,
            secret: true,
            default: null,
            placeholder: null,
            choices: [],
            format: 'string',
            repeated: false,
          },
        ],
      },
    ],
  },
];

class MockTools {
  readonly #stores = new Map<ProfileId, Store>();
  registries = REGISTRIES.map((r) => ({ ...r }));
  markets = [...MARKETS];
  catalog = [...CATALOG];
  constructor(readonly world: MockWorld) {}

  store(profileId: ProfileId): Store {
    let s = this.#stores.get(profileId);
    if (!s) {
      const f = this.world.flags;
      s = {
        rows: f.has('tools-none') ? [] : rowsOf(this.world),
        problems: [],
        checkedAt: f.has('stools-unchecked') ? null : this.world.now,
        etag: 1,
      };
      if (f.has('stools-unchecked'))
        s.rows = s.rows.filter((r) => r.group !== 'server' || r.server === 'shared');
      if (f.has('stools-locked'))
        s.rows.push(
          row(this.world, {
            id: 'server:org-search',
            group: 'server',
            name: 'org-search',
            server: 'account',
            scope: { kind: 'managed', projectId: null, label: '' },
            on: false,
            locked: 'managed',
            menu: [],
            place: null,
          }),
          row(this.world, {
            id: 'skill:synced:brand',
            group: 'skill',
            name: 'brand',
            switchable: false,
            locked: 'synced',
            menu: ['accountSettings'],
            place: null,
          }),
        );
      if (f.has('stools-problem')) {
        const p = this.world.projects[0];
        if (p)
          s.problems.push({
            file: { kind: 'project', projectId: p.id },
            scope: { kind: 'project', projectId: p.id, label: p.name },
            place: `${p.path}\\.claude\\settings.json`,
            code: 'settingsInvalid',
            line: 12,
          });
      }
      this.#stores.set(profileId, s);
    }
    return s;
  }

  view(profileId: ProfileId): ToolsView {
    const s = this.store(profileId);
    const order = { server: 0, skill: 1, plugin: 2, hook: 3 };
    const rows = [...s.rows]
      .map((r) => ({ ...r, etag: String(s.etag) }))
      .sort(
        (a, b) =>
          order[a.group] - order[b.group] ||
          a.name.localeCompare(b.name) ||
          Number(a.scope.kind !== 'user') - Number(b.scope.kind !== 'user'),
      );
    return { rows, problems: s.problems, serversCheckedAt: s.checkedAt, truncated: false };
  }

  changed(profileId: ProfileId): ToolsView {
    this.store(profileId).etag += 1;
    return this.view(profileId);
  }
}

const preview = (action: LibraryAction, folderPath: string | null): LibraryPreview => {
  const args = ['plugin'];
  switch (action.kind) {
    case 'install':
    case 'update':
      args.push(action.kind, action.id, '--scope', action.scope, '--json');
      if (action.acceptSha256) args.push('--accept-command', action.acceptSha256);
      break;
    case 'uninstall':
      args.push('uninstall', action.id, '--scope', action.scope, '--json');
      break;
    case 'enable':
    case 'disable':
      args.push(action.kind, action.id, '--scope', action.scope, '--json');
      break;
    case 'marketplaceAdd':
      args.push('marketplace', 'add', action.source, '--scope', 'user', '--json');
      break;
    case 'marketplaceRemove':
      args.push('marketplace', 'remove', action.name, '--json');
      break;
    case 'marketplaceUpdate':
      args.push('marketplace', 'update', action.name, '--json');
      break;
  }
  const scoped = 'scope' in action ? action.scope : 'user';
  return {
    program: 'claude',
    args,
    folder: folderPath ? 'project' : 'account',
    folderPath,
    writes: [
      scoped === 'user' ? 'userSettings' : scoped === 'project' ? 'projectSettings' : 'localSettings',
      'pluginCache',
    ],
    ownSetup: false,
    policyLocked: false,
    network: action.kind === 'install' || action.kind === 'update' || action.kind.startsWith('marketplace'),
  };
};

function port(world: MockWorld): ToolsPort {
  const core = new MockTools(world);
  const handlers = new Set<(id: ProfileId) => void>();
  const f = world.flags;
  const ownSetup = (profileId: ProfileId, confirmed: boolean): Result<never> | null =>
    world.viewOf(profileId)?.profile.homeDir === null && !confirmed
      ? fail('ownSetup', 'confirm it first')
      : null;
  const folderOf = (projectId: string | null) =>
    projectId ? (projectOf(world, projectId)?.path ?? null) : null;
  const shown = (projectId: string | null, path: string): ShownFile => {
    const p = projectId ? projectOf(world, projectId) : null;
    return {
      root: {
        id: `mock-${p?.id ?? 'account'}`,
        kind: p ? 'project' : 'account',
        name: p?.name ?? 'skill',
        path: p?.path ?? `${ACCOUNT_DIR}\\skills`,
        readOnly: false,
        isFile: false,
        fileBase: '',
        thumbBase: '',
      },
      path,
    };
  };
  const find = (profileId: ProfileId, rowId: string) =>
    core.store(profileId).rows.find((r) => r.id === rowId) ?? null;
  const gone = (): Result<never> => fail('unknownRow', 'this row is not there any more');
  const planOf = (
    name: string,
    server: { kind: 'local' | 'remote'; command?: string; url?: string },
  ): McpPlan => ({
    commands: [{ program: 'claude', args: ['mcp', 'add-json', name, '-', '--scope', 'user'] }],
    stdin:
      server.kind === 'local'
        ? JSON.stringify({ command: server.command, args: [] })
        : JSON.stringify({ type: 'http', url: server.url }),
    childEnv: [],
    folder: 'account',
    folderPath: null,
    writes: ['claudeJson'],
    runs:
      server.kind === 'local'
        ? { kind: 'program', words: [server.command ?? ''], url: null, downloads: null }
        : { kind: 'url', words: [], url: server.url ?? '', downloads: null },
    fields: [],
    notes: [],
    blocked: null,
    policyUnknown: false,
    clashes: [],
    ownSetup: false,
  });
  return {
    available: true,
    open: async (profileId) => {
      if (f.has('stools-slow')) await new Promise(() => undefined);
      await wait(80);
      if (f.has('stools-refused')) return fail('', 'the database is locked', 'storage');
      return ok(core.view(profileId));
    },
    set: async (profileId, rowId, on, etag, confirmed) => {
      await wait(160);
      const refused = ownSetup(profileId, confirmed);
      if (refused) return refused;
      const r = find(profileId, rowId);
      if (!r) return gone();
      if (f.has('stools-set-fails')) return fail('settingsReadOnly', 'the file is marked read-only');
      if (etag !== null && etag !== String(core.store(profileId).etag))
        return fail('settingsChanged', 'changed');
      r.on = on;
      if (r.group === 'hook') r.parked = !on;
      return ok(core.changed(profileId));
    },
    remove: async (profileId, rowId, _etag, confirmed) => {
      await wait(160);
      const refused = ownSetup(profileId, confirmed);
      if (refused) return refused;
      const s = core.store(profileId);
      const before = s.rows.length;
      s.rows = s.rows.filter((r) => r.id !== rowId);
      return s.rows.length === before ? gone() : ok(core.changed(profileId));
    },
    hookRead: async (profileId, rowId) => {
      const r = find(profileId, rowId);
      if (!r?.hook) return gone();
      return ok({
        event: r.hook.event,
        matcher: r.hook.matcher,
        command: `pwsh -File ${r.name}`,
        projectId: r.scope.kind === 'user' ? null : r.scope.projectId,
      });
    },
    hookSave: async (profileId, rowId, _etag, draft, confirmed) => {
      await wait(120);
      const refused = ownSetup(profileId, confirmed);
      if (refused) return refused;
      const s = core.store(profileId);
      const name = draft.command.split(/\s+/u).pop()?.split(/[\\/]/u).pop() ?? draft.command;
      const next = row(
        world,
        {
          id: rowId ?? `hook:${Date.now()}`,
          group: 'hook',
          name,
          hook: { event: draft.event, matcher: draft.matcher, kind: 'command', editable: true },
        },
        draft.projectId ?? undefined,
      );
      s.rows = [...s.rows.filter((r) => r.id !== rowId), next];
      return ok(core.changed(profileId));
    },
    skillCreate: async (profileId, projectId, name, _description, confirmed) => {
      await wait(120);
      const refused = ownSetup(profileId, confirmed);
      if (refused) return refused;
      if (!/^[a-z0-9-]+$/u.test(name)) return fail('skillName', 'not a skill name');
      const s = core.store(profileId);
      if (s.rows.some((r) => r.group === 'skill' && r.name === name))
        return fail('skillExists', 'there is one');
      s.rows.push(row(world, { id: `skill:${name}`, group: 'skill', name }, projectId ?? undefined));
      const path = projectId ? `.claude/skills/${name}/SKILL.md` : 'SKILL.md';
      return ok({ file: shown(projectId, path), view: core.changed(profileId) });
    },
    skillImport: async () => {
      await wait(120);
      return ok(null);
    },
    openFile: async (profileId, rowId) => {
      const r = find(profileId, rowId);
      if (!r) return gone();
      const project = r.scope.kind === 'user' ? null : r.scope.projectId;
      if (r.group === 'hook' && !project) return ok(null);
      return ok(
        shown(
          project,
          r.group === 'skill' ? `.claude/skills/${r.name}/SKILL.md` : '.claude/settings.local.json',
        ),
      );
    },
    serverRead: async (profileId, rowId) => {
      const r = find(profileId, rowId);
      if (!r) return gone();
      const draft: ServerDraft = {
        name: r.name,
        transport: r.name === 'browser' ? 'http' : 'stdio',
        program: r.name === 'browser' ? null : 'npx',
        args: r.name === 'browser' ? null : ['-y', `@example/${r.name}-mcp`],
        argCount: r.name === 'browser' ? 0 : 2,
        origin: r.name === 'browser' ? 'https://browser.example.invalid' : null,
        envNames: r.name === 'database' ? ['DATABASE_URL'] : [],
        headerNames: r.name === 'browser' ? ['Authorization'] : [],
      };
      return ok(draft);
    },
    showFile: async (_profileId, file) => {
      if (!('projectId' in file)) return fail('notShown', 'the folder could not be opened', 'platform');
      return ok(
        shown(
          file.projectId,
          file.kind === 'local' ? '.claude/settings.local.json' : '.claude/settings.json',
        ),
      );
    },
    onChanged: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    lists: async () => {
      await wait(f.has('stools-plugins-slow') ? 60_000 : 300);
      if (f.has('stools-plugins-fail')) return fail('', 'Claude Code did not answer');
      return ok({
        asOf: Date.now(),
        installed: [],
        available: f.has('stools-no-markets') ? [] : core.catalog,
        marketplaces: f.has('stools-no-markets') ? [] : core.markets,
        problems: [],
      });
    },
    preview: async (_profileId, projectId, action) => ok(preview(action, folderOf(projectId))),
    run: async (profileId, projectId, action, _share, confirmed) => {
      await wait(400);
      const refused = ownSetup(profileId, confirmed);
      if (refused) return refused;
      const base = {
        ok: true,
        action: action.kind,
        outcome: 'ok',
        message: '',
        failureCode: null,
        pluginId: 'id' in action ? action.id : null,
        scope: 'scope' in action ? action.scope : null,
        marketplace: null,
        shownCommand: null,
        unsetOptionCount: null,
        alreadyInGoalState: false,
        keptData: null,
        savedKept: null,
        commandFailed: false,
        uninstalled: [],
        exitCode: 0,
        at: Date.now(),
      };
      const s = core.store(profileId);
      if (action.kind === 'install') {
        const entry = core.catalog.find((e) => e.pluginId === action.id);
        if (entry?.sourceKind === 'command' && action.acceptSha256 !== 'c'.repeat(64))
          return ok({
            ...base,
            ok: false,
            outcome: 'failed',
            failureCode: 'command_not_accepted',
            message: 'The marketplace-declared command was only displayed, not run.',
            shownCommand: {
              command: 'npx --yes @acme/deploy-helper-setup --install',
              sha256: 'c'.repeat(64),
              pluginId: action.id,
              marketplace: 'acme-tools',
              kind: 'command',
              matched: null,
              hiddenCharacters: false,
              truncated: false,
            },
          });
        s.rows.push(
          row(
            world,
            {
              id: `plugin:${action.id}:${action.scope}`,
              group: 'plugin',
              name: action.id.split('@')[0] ?? action.id,
              pluginId: action.id,
              menu: ['options', 'update', 'remove'],
            },
            projectId ?? undefined,
          ),
        );
        core.changed(profileId);
      } else if (action.kind === 'uninstall') {
        s.rows = s.rows.filter(
          (r) => r.pluginId !== action.id || r.scope.kind !== (action.scope === 'user' ? 'user' : 'project'),
        );
        core.changed(profileId);
      } else if (action.kind === 'update') return ok({ ...base, alreadyInGoalState: true });
      else if (action.kind === 'marketplaceAdd') {
        core.markets = [
          ...core.markets,
          { ...ACME, name: action.source.split('/').pop() ?? action.source, location: action.source },
        ];
      } else if (action.kind === 'marketplaceRemove') {
        core.markets = core.markets.filter((m) => m.name !== action.name);
        core.catalog = core.catalog.filter((e) => e.marketplace !== action.name);
      }
      return ok(base);
    },
    options: async (_profileId, _projectId, id) => {
      await wait(200);
      return ok({
        pluginId: id,
        options: [
          {
            key: 'tracker_url',
            title: 'Tracker address',
            description: 'Where the issues are.',
            kind: 'string',
            sensitive: false,
            required: true,
            configured: true,
            value: 'https://issues.example.invalid',
            choices: [],
          },
          {
            key: 'api_token',
            title: 'API token',
            description: null,
            kind: 'string',
            sensitive: true,
            required: true,
            configured: true,
            value: null,
            choices: [],
          },
        ],
      });
    },
    saveOptions: async () => {
      await wait(200);
      return ok({ ok: true, saved: ['api_token'], unconfigured: [], refusedOption: null, message: '' });
    },
    probe: async (profileId) => {
      await wait(1_200);
      const s = core.store(profileId);
      if (!s.rows.some((r) => r.name === 'browser'))
        s.rows.push(
          row(world, { id: 'server:browser', group: 'server', name: 'browser', server: 'account' }),
          row(world, { id: 'server:database', group: 'server', name: 'database', server: 'account' }),
        );
      s.checkedAt = Date.now();
      return ok({ servers: [], pending: false, asOf: Date.now() });
    },
    registries: async () => ok(core.registries),
    setRegistry: async (id, on) => {
      core.registries = core.registries.map((r) => (r.id === id ? { ...r, on } : r));
      return ok(core.registries);
    },
    addRegistry: async (_name, url) => {
      core.registries = [
        ...core.registries,
        { id: `custom-${core.registries.length}`, name: url, url, on: false, custom: true },
      ];
      return ok(core.registries);
    },
    removeRegistry: async (id) => {
      core.registries = core.registries.filter((r) => r.id !== id);
      return ok(core.registries);
    },
    search: async (id, query) => {
      await wait(300);
      return ok({
        registryId: id,
        query,
        entries: ENTRIES,
        nextCursor: null,
        asOf: Date.now(),
        cached: false,
        skipped: 0,
      });
    },
    plan: async (_profileId, _projectId, request) => {
      await wait(150);
      if (request.name === '') return fail('mcpName', 'a server needs a name');
      const server =
        request.kind === 'manual'
          ? request.server.kind === 'local'
            ? { kind: 'local' as const, command: request.server.command }
            : { kind: 'remote' as const, url: request.server.url }
          : { kind: 'local' as const, command: 'npx' };
      return ok(planOf(request.name, server));
    },
    add: async (profileId, projectId, request, _share, confirmed) => {
      await wait(400);
      const refused = ownSetup(profileId, confirmed);
      if (refused) return refused;
      const s = core.store(profileId);
      s.rows.push(
        row(
          world,
          {
            id: `server:${request.name}`,
            group: 'server',
            name: request.name,
            server: projectId ? 'local' : 'account',
          },
          projectId ?? undefined,
        ),
      );
      core.changed(profileId);
      return ok({ ok: true, state: 'added', message: '', signedOut: null, exitCode: 0, at: Date.now() });
    },
    removePlan: async (_profileId, _projectId, removal) =>
      ok({
        ...planOf(removal.name, { kind: 'local', command: '' }),
        commands: [{ program: 'claude', args: ['mcp', 'remove', removal.name, '--scope', removal.scope] }],
        stdin: null,
        runs: null,
      }),
    removeServer: async (profileId, _projectId, removal, _share, confirmed) => {
      await wait(300);
      const refused = ownSetup(profileId, confirmed);
      if (refused) return refused;
      const s = core.store(profileId);
      s.rows = s.rows.filter((r) => !(r.group === 'server' && r.name === removal.name));
      core.changed(profileId);
      return ok({ ok: true, state: 'removed', message: '', signedOut: null, exitCode: 0, at: Date.now() });
    },
    signIn: async (_profileId, _target, _confirmed, onEvent) => {
      const timer = setTimeout(
        () => onEvent({ type: 'exited', exitCode: f.has('stools-sign-in-fails') ? 1 : 0 }),
        1_500,
      );
      return ok({ cancel: () => clearTimeout(timer) });
    },
    signInConsole: async (): Promise<Result<never>> => {
      const error: CommandError = {
        kind: 'unavailable',
        code: null,
        message: 'No console in the dev mocks.',
      };
      return { status: 'error', error };
    },
  };
}

export const tools: MockArea = {
  flags: {
    'tools-none': 'the account has no servers, skills, plugins or hooks',
    'stools-unchecked': 'the account’s servers were never seen: "Not checked yet" and Check',
    'stools-problem': 'a project’s settings.json is not valid JSON',
    'stools-slow': 'the rows are read for ever',
    'stools-refused': 'the rows cannot be read',
    'stools-set-fails': 'a switch fails: its file is read-only',
    'stools-locked': 'a server the organization turned off, and a skill synced from the account’s website',
    'stools-plugins-slow': 'the marketplaces take a minute to answer',
    'stools-plugins-fail': 'the marketplaces cannot be read',
    'stools-no-markets': 'the account has no marketplaces',
    'stools-sign-in-fails': 'a server’s sign-in ends with exit code 1',
  },
  init: (world) => {
    useToolsPort(port(world));
  },
};
