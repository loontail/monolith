// DEV ONLY. The Command line settings in the dev mocks: the installed CLI and the runtime
// status; and the whitelisted settings (the theme, the default account), kept in memory
// for the page.

import type { SettingKey, Value } from '$lib/ipc/client';
import type { CliInfo } from '$lib/runtime/types';
import { ok, okData, type MockArea } from './registry';
import type { MockWorld } from './world';

/** What the runtime warns of with the flag `problems` (mocks/app.ts): names and paths only. */
const PROBLEMS = [
  { code: 'bridgeUnavailable', detail: 'the port could not be bound' },
  { code: 'bundledConptyMissing', detail: null },
  { code: 'providerVariablesIgnored', detail: 'ANTHROPIC_BASE_URL, ANTHROPIC_MODEL' },
  { code: 'parentSessionMarkers', detail: 'CLAUDECODE' },
  { code: 'devCliOverride', detail: 'C:\\src\\monolith\\target\\debug\\fake-claude.exe' },
  { code: 'devFakeKnobs', detail: 'FAKE_CLAUDE_SCRIPT' },
];

function cliInfo(world: MockWorld): CliInfo {
  const path = 'C:\\Users\\<user>\\.local\\bin\\claude.exe';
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
  const current = '2.1.331';
  return {
    selected: old ? null : path,
    version: old ? '2.1.200' : current,
    gate: '2.1.330',
    meetsGate: !old,
    problem: old ? 'The installed version is below the gate.' : null,
    candidates: [
      { path, version: old ? '2.1.200' : current, source: 'PATH', meetsGate: !old },
      {
        path: 'C:\\Users\\<user>\\AppData\\Roaming\\npm\\claude.cmd',
        version: '2.0.14',
        source: 'npm (launcher)',
        meetsGate: false,
      },
    ],
    overrideActive: false,
    // E1: V1 verified the flag; `no-thinking-display` shows the row's unavailable state.
    thinkingDisplay: !world.flags.has('no-thinking-display'),
    verifiedVersion: '2.1.331',
  };
}

export const settings: MockArea = {
  flags: {
    'cli-old': 'the installed CLI is below the gate',
    'cli-missing': 'no CLI is installed',
    'no-thinking-display':
      'the installed CLI is not verified to take --thinking-display (Settings › Chats says so)',
  },
  api: () => {
    const values = new Map<SettingKey, Value>();
    return {
      settingsGet: async (key: SettingKey) => okData(values.get(key) ?? null),
      settingsSet: async (key: SettingKey, value: Value) => {
        values.set(key, value);
        return okData(null);
      },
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
          warnings: world.flags.has('problems') ? PROBLEMS : [],
        }),
    },
  }),
};
