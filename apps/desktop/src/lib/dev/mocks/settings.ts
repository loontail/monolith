// DEV ONLY. Settings in the dev mocks: the values, kept in memory for the page; the installed CLI and
// the runtime status; and what About shows: the programs, the folders and the update check.

import type { ProgramRow, SettingKey, UpdateInfo, Value } from '$lib/ipc/client';
import type { CliInfo, RuntimeWarning } from '$lib/runtime/types';
import { ok, okData, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

const CLAUDE = 'C:\\Users\\<user>\\.local\\bin\\claude.exe';

function cliInfo(world: MockWorld): CliInfo {
  if (world.flags.has('cli-missing'))
    return {
      selected: null,
      version: null,
      gate: '2.1.330',
      meetsGate: false,
      problem: 'No claude.exe was found on PATH or in the default install folders.',
      candidates: [],
      overrideActive: false,
      thinkingDisplay: true,
      verifiedVersion: '2.1.331',
    };
  const old = world.flags.has('cli-old') || world.flags.has('refusal-gate');
  const current = world.flags.has('ref') ? '2.1.330' : '2.1.331';
  return {
    selected: old ? null : CLAUDE,
    version: old ? '2.1.200' : current,
    gate: '2.1.330',
    meetsGate: !old,
    problem: old ? 'The installed version is below the gate.' : null,
    candidates: [
      { path: CLAUDE, version: old ? '2.1.200' : current, source: 'PATH', meetsGate: !old },
      {
        path: 'C:\\Users\\<user>\\AppData\\Roaming\\npm\\claude.cmd',
        version: '2.0.14',
        source: 'npm (launcher)',
        meetsGate: false,
      },
    ],
    overrideActive: false,
    thinkingDisplay: !world.flags.has('no-thinking-display'),
    verifiedVersion: '2.1.331',
  };
}

function programs(world: MockWorld): ProgramRow[] {
  const cli = cliInfo(world);
  const bare = world.flags.has('about-missing');
  const git = world.flags.has('about-old') ? '2.30.1' : '2.51';
  return [
    {
      id: 'claude',
      state: cli.meetsGate ? 'ok' : cli.candidates.length > 0 ? 'old' : 'missing',
      version: cli.version,
      required: cli.gate,
      path: cli.candidates[0]?.path ?? null,
      page: 'https://code.claude.com/docs/en/setup',
    },
    {
      id: 'git',
      state: bare ? 'missing' : world.flags.has('about-old') ? 'old' : 'ok',
      version: bare ? null : git,
      required: '2.36.0',
      path: bare ? null : 'C:\\Program Files\\Git\\cmd\\git.exe',
      page: 'https://git-scm.com/downloads',
    },
    {
      id: 'gh',
      state: bare ? 'missing' : world.flags.has('about-old') ? 'silent' : 'ok',
      version: bare || world.flags.has('about-old') ? null : '2.80',
      required: null,
      path: bare ? null : 'C:\\Program Files\\GitHub CLI\\gh.exe',
      page: 'https://cli.github.com/',
    },
    {
      id: 'glab',
      state: 'missing',
      version: null,
      required: null,
      path: null,
      page: 'https://gitlab.com/gitlab-org/cli#installation',
    },
  ];
}

const WARNINGS: RuntimeWarning[] = [
  { code: 'bundledConptyMissing', detail: null },
  { code: 'providerVariablesIgnored', detail: 'ANTHROPIC_BASE_URL, ANTHROPIC_MODEL' },
  { code: 'devCliOverride', detail: 'target\\debug\\fake-claude.exe' },
];

const refused = (message: string) => ({
  status: 'error' as const,
  error: { kind: 'storage' as const, message },
});
const unavailable = (message: string) => ({
  status: 'error' as const,
  error: { kind: 'unavailable' as const, code: 'offline', message },
});

export const settings: MockArea = {
  flags: {
    'cli-old': 'the installed CLI is below the gate',
    'cli-missing': 'no CLI is installed',
    'no-thinking-display': 'the installed CLI does not take --thinking-display (the row says so)',
    'settings-refused': 'no setting can be saved',
    'settings-slow': 'the programs are read for ever',
    'settings-memory': 'the settings last until the app closes',
    'font-gone': 'the code font that was chosen is not installed any more',
    'about-missing': 'none of the programs but Claude Code is installed',
    'about-old': 'Git is too old, GitHub CLI does not say its version',
    'about-failed': 'the programs cannot be read',
    'about-feed': 'a build that can ask for a newer version: there is none',
    'about-update': 'a build that can ask for a newer version: there is one',
    'about-offline': 'a build that can ask for a newer version: nobody answers',
    'about-folders': 'the folders cannot be opened',
    'about-problems': 'things are wrong with the app',
  },
  api: (world) => {
    const values: Partial<Record<SettingKey, Value>> = {
      // What the core sends for the switches nobody set (settings.rs `default_flag`).
      'chat.thinkingSummaries': false,
      'chat.checklist': !world.flags.has('wf-off'),
      'git.backgroundFetch': false,
      'notifications.needsYou': true,
      'notifications.finished': false,
      'notifications.limitResets': true,
      'window.keepInTray': true,
      ...(world.flags.has('font-gone') ? { 'ui.codeFont': 'firaCode' } : {}),
      // The reference's New chat: the last chat picked Medium on the account's default model.
      ...(world.flags.has('ref')
        ? { 'chat.defaults.claude': { model: null, effort: 'medium', ultracode: false } }
        : {}),
    };
    const opened = async () =>
      world.flags.has('about-folders')
        ? { status: 'error' as const, error: { kind: 'platform' as const, message: 'Access is denied.' } }
        : okData(null);
    const update: UpdateInfo = {
      current: '0.1.0',
      latest: world.flags.has('about-update') ? '0.2.0' : '0.1.0',
      newer: world.flags.has('about-update'),
      page: 'https://monolith.example/download',
    };
    return {
      settingsGet: async (key) => okData(values[key] ?? null),
      settingsGetAll: async () => okData({ ...values }),
      settingsSet: async (key, value) => {
        if (world.flags.has('settings-refused')) return refused('disk full');
        values[key] = value;
        return okData(null);
      },
      programsStatus: async () => {
        if (world.flags.has('settings-slow')) return new Promise(() => {});
        if (world.flags.has('about-failed')) return unavailable('the environment cannot be read');
        return okData(programs(world));
      },
      appUpdateCheck: async () => {
        await wait(300);
        return world.flags.has('about-offline') ? unavailable('the server took too long') : okData(update);
      },
      openDataFolder: opened,
      openLogsFolder: opened,
      openLicenses: async () =>
        world.flags.has('about-folders')
          ? {
              status: 'error' as const,
              error: { kind: 'notFound' as const, message: 'THIRD-PARTY.txt is not there' },
            }
          : okData({
              id: 'licenses',
              kind: 'pick' as const,
              name: 'THIRD-PARTY.txt',
              path: 'C:\\Program Files\\Monolith\\THIRD-PARTY.txt',
              readOnly: true,
              isFile: true,
              fileBase: '',
              thumbBase: '',
            }),
    };
  },
  runtime: (world) => ({
    cli: {
      status: async () => ok<CliInfo>(cliInfo(world)),
      runtime: async () =>
        ok({
          bridgePort: 51234,
          bridgeRejected: 0,
          bundledConpty: true,
          runningSessions: [...world.sessions.values()].filter((s) => s.running).length,
          warnings: world.flags.has('about-problems') ? WARNINGS : [],
        }),
    },
  }),
};
