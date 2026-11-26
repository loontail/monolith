// The problems of the app (docs/design/redesign/shell.md 2.16): every warning the core can send has
// words and a place, the strip has what needs the user now, About the rest.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import {
  APP_PROBLEMS,
  problemsOf,
  ProblemsStore,
  RUNTIME_PROBLEMS,
  type ProblemFacts,
} from './problems.svelte';

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** The codes of `WarningCode`, as the bindings have them. */
const APP_CODES = [
  ...(source('../ipc/bindings.ts').match(/export type WarningCode = ([\s\S]*?);\n/u)?.[1] ?? '').matchAll(
    /"(\w+)"/gu,
  ),
].map((m) => m[1]);

/** Every code the runtime warns with (`warn(&mut warnings, "<code>", …)`). */
const RUNTIME_CODES = [
  ...new Set(
    [...source('../../../src-tauri/src/runtime.rs').matchAll(/warn\(&mut warnings, "(\w+)"/gu)].map(
      (m) => m[1],
    ),
  ),
];

const facts = (over: Partial<ProblemFacts> = {}): ProblemFacts => ({
  warnings: [],
  runtime: [],
  unreachable: false,
  saveError: null,
  saveFailures: 0,
  settingsOpen: false,
  debugBuild: true,
  ...over,
});

describe('every warning of the core', () => {
  it('is known to the window, with words of its own', () => {
    expect(APP_CODES.length).toBeGreaterThanOrEqual(4);
    expect(Object.keys(APP_PROBLEMS).sort()).toEqual([...APP_CODES].sort());
    expect(RUNTIME_CODES.length).toBeGreaterThanOrEqual(10);
    for (const code of RUNTIME_CODES) expect(RUNTIME_PROBLEMS[code], code).toBeDefined();
    for (const place of [...Object.values(APP_PROBLEMS), ...Object.values(RUNTIME_PROBLEMS)])
      expect(en[place.key], place.key).toBeTypeOf('string');
  });

  it('has a place: the strip, or Settings › About', () => {
    const all = problemsOf(
      facts({
        warnings: APP_CODES.map((code) => ({ code, detail: null }) as never),
        runtime: RUNTIME_CODES.map((code) => ({ code, detail: 'x' })),
      }),
    );
    // The database's problem is said once.
    const ids = all.map((p) => p.id);
    expect(ids).toContain('storageFailed');
    expect(ids).not.toContain('settingsNotSaved');
    expect(ids).not.toContain('runtime:databaseUnavailable');
    const others = [
      ...APP_CODES.filter((c) => c !== 'settingsNotSaved'),
      ...RUNTIME_CODES.filter((c) => c !== 'databaseUnavailable').map((c) => `runtime:${c}`),
    ];
    expect(ids.sort()).toEqual(others.sort());
    for (const problem of all) expect(['strip', 'about', 'dev'], problem.id).toContain(problem.level);
  });

  it('that the window cannot word is still listed in About', () => {
    const [problem] = problemsOf(facts({ runtime: [{ code: 'somethingNew', detail: 'C:\\x' }] }));
    expect(problem).toMatchObject({ level: 'about', key: 'shell.problem.other' });
    expect(problem?.params).toEqual({ code: 'somethingNew', detail: 'C:\\x' });
  });
});

describe('the places', () => {
  it('are the ones of the spec', () => {
    const level = (id: string) =>
      problemsOf(
        facts({
          warnings: APP_CODES.map((code) => ({ code, detail: null }) as never),
          runtime: RUNTIME_CODES.map((code) => ({ code, detail: null })),
          unreachable: true,
          saveError: 'disk full',
          saveFailures: 1,
        }),
      ).find((p) => p.id === id)?.level;
    expect(['unreachable', 'storageFailed', 'setting:1'].map(level)).toEqual(['strip', 'strip', 'strip']);
    expect(
      [
        'foldersNotProtected',
        'loggingDegraded',
        'runtime:bridgeUnavailable',
        'runtime:identityUnavailable',
        'runtime:bundledConptyMissing',
        'runtime:providerVariablesIgnored',
        'runtime:parentSessionMarkers',
      ].map(level),
    ).toEqual(Array(7).fill('about'));
    expect(
      [
        'runtime:devCliOverride',
        'runtime:devCliOverrideRefused',
        'runtime:devFakeKnobs',
        'runtime:devElicitationHookOff',
      ].map(level),
    ).toEqual(Array(4).fill('dev'));
  });

  it('of the database: the first of its three words', () => {
    const ids = (warnings: string[], runtime: string[]) =>
      problemsOf(
        facts({
          warnings: warnings.map((code) => ({ code, detail: null }) as never),
          runtime: runtime.map((code) => ({ code, detail: null })),
        }),
      ).map((p) => p.id);
    expect(ids(['storageFailed'], ['databaseUnavailable'])).toEqual(['storageFailed']);
    expect(ids(['settingsNotSaved'], ['databaseUnavailable'])).toEqual(['runtime:databaseUnavailable']);
    expect(ids(['settingsNotSaved'], [])).toEqual(['settingsNotSaved']);
  });

  it('of a debug override only in a debug build', () => {
    const runtime = [{ code: 'devCliOverride', detail: 'C:\\fake-claude.exe' }];
    expect(problemsOf(facts({ runtime })).map((p) => p.id)).toEqual(['runtime:devCliOverride']);
    expect(problemsOf(facts({ runtime, debugBuild: false }))).toEqual([]);
  });

  it('come with their one action', () => {
    const all = problemsOf(
      facts({
        unreachable: true,
        warnings: [
          { code: 'storageFailed', detail: null },
          { code: 'foldersNotProtected', detail: null },
          { code: 'loggingDegraded', detail: null },
        ] as never,
        runtime: [{ code: 'bridgeUnavailable', detail: null }],
        saveError: 'locked',
        saveFailures: 2,
      }),
    );
    expect(all.map((p) => [p.id, p.action])).toEqual([
      ['unreachable', 'again'],
      ['storageFailed', 'logs'],
      ['setting:2', 'save'],
      ['foldersNotProtected', 'logs'],
      ['loggingDegraded', null],
      ['runtime:bridgeUnavailable', 'logs'],
    ]);
  });

  it('of a setting that was not saved: the strip while Settings is closed, its row in Settings', () => {
    const ids = (over: Partial<ProblemFacts>) => problemsOf(facts(over)).map((p) => p.id);
    expect(ids({ saveError: 'disk full', saveFailures: 1 })).toEqual(['setting:1']);
    expect(ids({ saveError: 'disk full', saveFailures: 1, settingsOpen: true })).toEqual([]);
    const open = new ProblemsStore(() =>
      facts({ saveError: 'disk full', saveFailures: 1, settingsOpen: true }),
    );
    expect(open.strip).toEqual([]);
    const closed = new ProblemsStore(() => facts({ saveError: 'disk full', saveFailures: 1 }));
    expect(closed.strip.map((p) => [p.key, p.params])).toEqual([
      ['shell.problem.notSaved', { message: 'disk full' }],
    ]);
  });
});

describe('the strip', () => {
  it('closed, stays closed for the run; About keeps its list', () => {
    const now = facts({
      runtime: [
        { code: 'databaseUnavailable', detail: null },
        { code: 'bridgeUnavailable', detail: null },
      ],
    });
    const store = new ProblemsStore(() => now);
    expect(store.strip.map((p) => p.id)).toEqual(['runtime:databaseUnavailable']);
    expect(store.about.map((p) => p.id)).toEqual(['runtime:bridgeUnavailable']);
    store.close('runtime:databaseUnavailable');
    store.follow();
    expect(store.strip).toEqual([]);
    expect(store.all).toHaveLength(2);
  });

  it('shows what went and came back, and a setting that was not saved again', () => {
    let unreachable = $state(true);
    let failures = $state(1);
    let settingsOpen = $state(false);
    const store = new ProblemsStore(() =>
      facts({
        unreachable,
        saveError: failures > 0 ? 'disk full' : null,
        saveFailures: failures,
        settingsOpen,
      }),
    );
    const strip = () => store.strip.map((p) => p.id);
    store.close('unreachable');
    store.close('setting:1');
    store.follow();
    expect(strip()).toEqual([]);
    // Settings hides the setting's strip while it is open; closed, it is not news.
    settingsOpen = true;
    store.follow();
    settingsOpen = false;
    store.follow();
    expect(strip()).toEqual([]);
    // Another change is not saved.
    failures = 2;
    expect(strip()).toEqual(['setting:2']);
    // The core answers, then does not again.
    unreachable = false;
    store.follow();
    unreachable = true;
    expect(strip()).toEqual(['unreachable', 'setting:2']);
  });
});
