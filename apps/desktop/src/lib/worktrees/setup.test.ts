// What a project gives its new worktrees (docs/design/redesign/git-profiles.md 2.5, 6.16): the
// patterns and the command as the window checks them, the store over the core's two commands, and the
// source checks that the command is set by Run's Save alone and reaches a shell only from the core.

import { describe, expect, it, vi } from 'vitest';
import type { ProjectWorktree } from '$lib/ipc/client';
import {
  commandProblem,
  patternProblem,
  patternsOf,
  WorktreeSetupStore,
  type WorktreeSetupApi,
} from './setup.svelte';

const VERSION = { size: 5, mtimeMs: 1, tag: '5-1', sha256: null };
const ATLAS: ProjectWorktree = {
  repository: true,
  patterns: ['.env'],
  version: VERSION,
  run: 'pnpm install',
};

function fake(over: Partial<WorktreeSetupApi> = {}) {
  const api = {
    projectWorktreeGet: vi.fn<WorktreeSetupApi['projectWorktreeGet']>(async () => ({
      status: 'ok',
      data: ATLAS,
    })),
    projectWorktreeSet: vi.fn<WorktreeSetupApi['projectWorktreeSet']>(async (_id, change) => ({
      status: 'ok',
      data: { ...ATLAS, patterns: change.patterns ?? ATLAS.patterns, run: change.run ?? ATLAS.run },
    })),
    ...over,
  };
  return { api, store: new WorktreeSetupStore(() => api as WorktreeSetupApi) };
}

describe('the patterns and the command', () => {
  it('reads one pattern a line and refuses what is not relative', () => {
    expect(patternsOf('.env\r\n\n  config/*.json  \n')).toEqual(['.env', 'config/*.json']);
    for (const good of ['.env', '/.env', '!keep.env', '**/local.json', 'certs/'])
      expect(patternProblem(good), good).toBeNull();
    for (const bad of ['C:/x/.env', 'c:\\x', '//server/share', '\\\\server\\x', '../x', 'a/../../b', '/'])
      expect(patternProblem(bad), bad).toBe('notRelative');
    expect(patternProblem('a\tb')).toBe('patternInvalid');
    expect(patternProblem('x'.repeat(261))).toBe('patternInvalid');
  });

  it('takes one line of at most 500 characters as a command, and an empty one as none', () => {
    expect(commandProblem('pnpm install && pnpm build --filter "web admin"')).toBeNull();
    expect(commandProblem('')).toBeNull();
    expect(commandProblem('x'.repeat(500))).toBeNull();
    expect(commandProblem('x'.repeat(501))).toBe('commandInvalid');
    expect(commandProblem('pnpm i\nrm -rf /')).toBe('commandInvalid');
  });
});

describe('the store', () => {
  it('reads a project and saves patterns from their version, and the command alone', async () => {
    const { api, store } = fake();
    await store.load('atlas');
    expect(store.of('atlas')).toEqual(ATLAS);
    expect(await store.savePatterns('atlas', ['.env', 'certs/'], VERSION)).toEqual({ ok: true });
    expect(api.projectWorktreeSet).toHaveBeenLastCalledWith('atlas', {
      patterns: ['.env', 'certs/'],
      version: VERSION,
    });
    expect(store.of('atlas')?.patterns).toEqual(['.env', 'certs/']);
    expect(await store.saveRun('atlas', 'make')).toEqual({ ok: true });
    expect(api.projectWorktreeSet).toHaveBeenLastCalledWith('atlas', { run: 'make' });
  });

  it('says why a save was refused and keeps what it had', async () => {
    const { store } = fake({
      projectWorktreeSet: async () => ({
        status: 'error',
        error: { kind: 'refused', code: 'conflict', message: 'the file changed on disk' },
      }),
    });
    await store.load('atlas');
    expect(await store.savePatterns('atlas', ['x'], VERSION)).toEqual({
      ok: false,
      code: 'conflict',
      kind: 'refused',
      message: 'the file changed on disk',
    });
    expect(store.of('atlas')).toEqual(ATLAS);
  });

  it('says why a project cannot be read, and reads it again on Try again', async () => {
    let failing = true;
    const { store } = fake({
      projectWorktreeGet: async () => {
        if (!failing) return { status: 'ok', data: ATLAS };
        failing = false;
        return { status: 'error', error: { kind: 'platform', code: 'unavailable', message: 'no' } };
      },
    });
    await store.load('atlas');
    expect([store.failed.get('atlas'), store.of('atlas')]).toEqual([
      { code: 'unavailable', kind: 'platform', message: 'no' },
      undefined,
    ]);
    await store.retry('atlas');
    expect([store.failed.get('atlas'), store.of('atlas')]).toEqual([undefined, ATLAS]);
  });

  it('shows the answer of the last read only', async () => {
    type Answer = Awaited<ReturnType<WorktreeSetupApi['projectWorktreeGet']>>;
    let first: (v: Answer) => void = () => {};
    let calls = 0;
    const { store } = fake({
      projectWorktreeGet: () =>
        ++calls === 1
          ? new Promise<Answer>((resolve) => (first = resolve))
          : Promise.resolve({ status: 'ok', data: ATLAS }),
    });
    const old = store.load('atlas');
    await store.load('atlas');
    first({ status: 'ok', data: { ...ATLAS, run: 'stale' } });
    await old;
    expect(store.of('atlas')?.run).toBe('pnpm install');
  });
});

const SOURCES = Object.entries(
  import.meta.glob<string>(
    ['/src/lib/**/*.{ts,svelte}', '!/src/lib/**/*.test.ts', '!/src/lib/ipc/bindings.ts'],
    {
      query: '?raw',
      import: 'default',
      eager: true,
    },
  ),
).filter(([path]) => !path.includes('/dev/'));
const BINDINGS = Object.values(
  import.meta.glob<string>('/src/lib/ipc/bindings.ts', { query: '?raw', import: 'default', eager: true }),
)[0] as string;

/** What a source runs: its comments say how to call things, they call nothing. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '');
const callers = (call: RegExp) => SOURCES.filter(([, text]) => call.test(code(text))).map(([path]) => path);

describe('who may set and run the command', () => {
  it('is set by Run’s Save only, through the one store', () => {
    expect(SOURCES.length).toBeGreaterThan(300);
    expect(callers(/\bprojectWorktreeSet\(/u)).toEqual(['/src/lib/worktrees/setup.svelte.ts']);
    expect(callers(/\.saveRun\(/u)).toEqual(['/src/lib/components/settings/projects/RunDialog.svelte']);
    expect(callers(/\.savePatterns\(/u)).toEqual([
      '/src/lib/components/settings/projects/CopyFilesDialog.svelte',
    ]);
  });

  it('reaches a shell from the core only: the window names the worktree, never the command', () => {
    const signature = /shellOpenSetup: \(([^)]*)\)/u.exec(BINDINGS)?.[1] ?? '';
    expect(signature.split(',').map((p) => p.trim().split(':')[0])).toEqual([
      'worktreeId',
      'cols',
      'rows',
      'onOutput',
      'onEvents',
      'options?',
    ]);
    expect(callers(/\bshellOpenSetup\(/u)).toEqual(['/src/lib/terminal/setup.ts']);
    // The panel's way to it: when a chat's start said that its worktree's setup is due.
    expect(callers(/(?<![.\w])openSetup\(shellPanel\b/u)).toEqual(['/src/lib/terminal/index.ts']);
  });
});
