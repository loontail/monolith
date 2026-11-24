// DEV ONLY. The Command line settings in the dev mocks: the installed CLI and the runtime
// status; and the whitelisted settings (the theme, the default account), kept in memory
// for the page.

import type { SettingKey, Value } from '$lib/ipc/client';
import type { CliInfo } from '$lib/runtime/types';
import { ok, okData, type MockArea } from './registry';
import type { MockWorld } from './world';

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
  // W3-11: a newer CLI than Dardanus was verified with ("CLI updated · re-verify").
  const current = world.flags.has('cli-updated') ? '2.1.400' : '2.1.331';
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
    'cli-updated': 'the installed CLI is 2.1.400, newer than Dardanus was verified with (W3-11)',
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
          relayPresent: true,
          runningSessions: [...world.sessions.values()].filter((s) => s.running).length,
          warnings: [],
        }),
    },
  }),
};
