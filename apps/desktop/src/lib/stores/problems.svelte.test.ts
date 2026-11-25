import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import type { AppInfo, SettingKey } from '$lib/ipc/client';
import type { RuntimeWarning } from '$lib/runtime/types';
import { ProblemStore } from './problems.svelte';

function problems(
  given: {
    warnings?: AppInfo['warnings'];
    runtime?: RuntimeWarning[];
    unreachable?: boolean;
    notSaved?: [SettingKey, string][];
    debug?: boolean;
  } = {},
) {
  const info = { warnings: given.warnings ?? [], debug: given.debug ?? false } as unknown as AppInfo;
  return new ProblemStore({
    info: () => info,
    unreachable: () => given.unreachable ?? false,
    runtime: () => given.runtime ?? [],
    notSaved: () => new Map(given.notSaved ?? []),
    failures: () => given.notSaved?.length ?? 0,
  });
}
const ids = (list: readonly { id: string }[]) => list.map((p) => p.id);

describe('problems of the app', () => {
  it('there are none of, unless something says so', () => {
    expect(problems().list).toEqual([]);
  });

  it('that affect the user’s work are the strip’s', () => {
    const store = problems({
      warnings: [
        { code: 'storageFailed', detail: null },
        { code: 'settingsNotSaved', detail: null },
      ],
      unreachable: true,
      notSaved: [
        ['ui.theme', 'disk full'],
        ['ui.textSize', 'locked'],
      ],
    });
    expect(ids(store.of('strip'))).toEqual([
      'storageFailed',
      'settingsNotSaved',
      'unreachable',
      'notSaved:2',
    ]);
    expect(store.of('about', 'dev')).toEqual([]);
    expect(store.of('strip').map((p) => p.action)).toEqual(['logs', 'logs', 'again', 'again']);
    // One line for what was not saved: the last reason.
    expect(store.of('strip').at(-1)?.params).toEqual({ message: 'locked' });
  });

  it('that can wait are About’s, also those it does not know', () => {
    const store = problems({
      warnings: [
        { code: 'foldersNotProtected', detail: null },
        { code: 'loggingDegraded', detail: null },
      ],
      runtime: [
        { code: 'bridgeUnavailable', detail: 'in use' },
        { code: 'providerVariablesIgnored', detail: 'ANTHROPIC_MODEL' },
        { code: 'somethingNew', detail: null },
      ],
    });
    expect(store.of('strip')).toEqual([]);
    expect(ids(store.of('about'))).toEqual([
      'foldersNotProtected',
      'loggingDegraded',
      'runtime-bridgeUnavailable',
      'runtime-providerVariablesIgnored',
      'runtime-somethingNew',
    ]);
    expect(store.of('about')[3]?.params.detail).toBe('ANTHROPIC_MODEL');
    expect(store.of('about')[4]?.text).toBe('shell.problem.other');
    for (const p of store.list) expect(en[p.text], p.id).toBeTypeOf('string');
  });

  it('a database that did not open is one problem, whoever says it', () => {
    const runtime = [{ code: 'databaseUnavailable', detail: null }];
    const both = problems({ warnings: [{ code: 'storageFailed', detail: null }], runtime });
    expect(ids(both.list)).toEqual(['storageFailed']);
    const alone = problems({ runtime });
    expect(ids(alone.of('strip'))).toEqual(['runtime-databaseUnavailable']);
    expect(alone.list[0]?.text).toBe(both.list[0]?.text);
  });

  it('closed they stay closed, until they go and come back', () => {
    let unreachable = $state(true);
    let failures = $state(1);
    const store = new ProblemStore({
      info: () => null,
      unreachable: () => unreachable,
      runtime: () => [],
      notSaved: () => new Map<SettingKey, string>(failures > 0 ? [['ui.theme', 'disk full']] : []),
      failures: () => failures,
    });
    store.close('unreachable');
    store.close('notSaved:1');
    store.follow();
    expect(ids(store.shown)).toEqual([]);
    expect(ids(store.of('strip'))).toEqual(['unreachable', 'notSaved:1']);
    // Another change is not saved.
    failures = 2;
    expect(ids(store.shown)).toEqual(['notSaved:2']);
    unreachable = false;
    store.follow();
    unreachable = true;
    expect(ids(store.shown)).toEqual(['unreachable', 'notSaved:2']);
  });

  it('of a development build show only in one', () => {
    const runtime = ['devCliOverride', 'devCliOverrideRefused', 'devFakeKnobs', 'devElicitationHookOff'].map(
      (code) => ({ code, detail: 'x' }),
    );
    expect(problems({ runtime }).list).toEqual([]);
    const store = problems({ runtime, debug: true });
    expect(store.of('dev')).toHaveLength(4);
    expect(store.of('strip', 'about')).toEqual([]);
  });
});
