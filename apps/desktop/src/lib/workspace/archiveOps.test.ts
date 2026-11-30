import { afterEach, describe, expect, it } from 'vitest';
import type { ArchiveDone, ArchiveEvent, RootInfo } from '$lib/ipc/bindings';
import {
  type ArchiveJob,
  type ArchiveOutcome,
  useWorkspace,
  workspace,
  workspaceBindings,
  type WorkspaceApi,
} from '$lib/workspace';
import { archiveLocks } from './archiveLocks.svelte';
import { ArchiveOps } from './archiveOps.svelte';

const root = { id: 'r1', path: 'C:\\src\\atlas', name: 'atlas', kind: 'project' } as RootInfo;
const done = (over: Partial<ArchiveDone> = {}): ArchiveDone => ({
  op: 7,
  files: 3,
  replaced: 0,
  renamed: 0,
  skipped: [],
  skippedCount: 0,
  top: ['out/src'],
  bytes: 30,
  undo: 'full',
  complete: true,
  ...over,
});

/** A port whose archive operations answer from `answers`, one per call, and remember the jobs. */
function fake(answers: ArchiveOutcome[], extra: Partial<WorkspaceApi> = {}) {
  const jobs: ArchiveJob[] = [];
  let waiting: ((e: ArchiveEvent) => void) | null = null;
  useWorkspace({
    ...workspaceBindings,
    runArchive: async (job: ArchiveJob, on: (e: ArchiveEvent) => void) => {
      jobs.push(job);
      on({ kind: 'started', op: 7 });
      waiting = on;
      return answers.shift() ?? { ok: false, code: 'other' };
    },
    ...extra,
  });
  return { jobs, progress: (e: ArchiveEvent) => waiting?.(e) };
}

const extract = (ops: ArchiveOps) =>
  ops.extract({
    archive: { root, path: 'a.zip' },
    entries: [1, 2],
    strip: 'src',
    to: root,
    into: 'out',
    place: { kind: 'files', base: root.path },
    target: 'out',
  });

afterEach(() => useWorkspace(workspaceBindings));

describe('the archive operation', () => {
  it('asks when a name is taken, then runs with the answer', async () => {
    const ask: ArchiveOutcome = {
      ok: true,
      run: {
        kind: 'ask',
        plan: {
          files: 2,
          bytes: 20,
          clashes: ['out/a.rs'],
          clashCount: 1,
          kept: [],
          large: [],
          rewrite: null,
        },
      },
    };
    const { jobs } = fake([ask, { ok: true, run: { kind: 'done', done: done({ replaced: 1 }) } }]);
    const ops = new ArchiveOps();
    const running = extract(ops);
    await new Promise((r) => setTimeout(r, 0));
    expect(ops.question?.plan.clashCount).toBe(1);
    expect(ops.question?.folder).toBe('out');
    expect(ops.running).toBe(true);
    ops.answer({ large: false });
    const result = await running;
    expect(result?.replaced).toBe(1);
    expect(jobs.map((j) => (j.kind === 'extract' ? j.spec.clash : null))).toEqual(['ask', 'replace']);
    expect(ops.card?.kind).toBe('done');
    expect(ops.question).toBeNull();
    ops.dismiss();
    expect(ops.card).toBeNull();
  });

  it('writes nothing when the question is cancelled', async () => {
    const ask: ArchiveOutcome = {
      ok: true,
      run: {
        kind: 'ask',
        plan: {
          files: 1,
          bytes: 0,
          clashes: [],
          clashCount: 0,
          kept: [],
          large: ['data/zeros.bin'],
          rewrite: null,
        },
      },
    };
    const { jobs } = fake([ask]);
    const ops = new ArchiveOps();
    const running = extract(ops);
    await new Promise((r) => setTimeout(r, 0));
    ops.answer(null);
    expect(await running).toBeNull();
    expect(jobs.length).toBe(1);
    expect(ops.card).toBeNull();
  });

  it('shows how far it is, stops by its id, and says why it failed', async () => {
    let stopped: number | null = null;
    let finish: (o: ArchiveOutcome) => void = () => {};
    useWorkspace({
      ...workspaceBindings,
      runArchive: (_job: ArchiveJob, on: (e: ArchiveEvent) => void) => {
        on({ kind: 'started', op: 9 });
        on({ kind: 'progress', done: 1, total: 4, bytes: 10, totalBytes: 40, name: 'a.rs' });
        return new Promise<ArchiveOutcome>((r) => (finish = r));
      },
      archiveStop: async (op: number) => {
        stopped = op;
        return { status: 'ok', data: null } as never;
      },
    });
    const ops = new ArchiveOps();
    const running = extract(ops);
    await new Promise((r) => setTimeout(r, 0));
    expect(ops.card).toMatchObject({ kind: 'running', op: 9, done: 1, total: 4, name: 'a.rs' });
    expect(ops.busy).toEqual({ base: root.path, path: 'out' });
    // One operation at a time.
    expect(await extract(ops)).toBeNull();
    ops.stop();
    expect(stopped).toBe(9);
    finish({ ok: false, code: 'stopped' });
    expect(await running).toBeNull();
    expect(ops.card).toMatchObject({ kind: 'failed', code: 'stopped' });
    expect(ops.busy).toBeNull();
  });

  it('asks for the password of an encrypted archive first, and writes nothing without it', async () => {
    const { jobs } = fake(
      [
        { ok: false, code: 'encrypted' },
        { ok: true, run: { kind: 'done', done: done() } },
        { ok: false, code: 'encrypted' },
      ],
      { archiveUnlock: async () => ({ status: 'ok', data: true }) as never },
    );
    const ops = new ArchiveOps();
    const running = extract(ops);
    await new Promise((r) => setTimeout(r, 0));
    expect(archiveLocks.ask?.path).toBe('a.zip');
    expect(ops.running).toBe(true);
    // The core takes the password: the extraction runs again.
    await archiveLocks.submit('secret');
    expect((await running)?.files).toBe(3);
    expect(jobs.length).toBe(2);
    expect(archiveLocks.holds(root, 'a.zip')).toBe(true);
    // Cancel: nothing more is written.
    const again = extract(ops);
    await new Promise((r) => setTimeout(r, 0));
    archiveLocks.cancel();
    expect(await again).toBeNull();
    expect(jobs.length).toBe(3);
    expect(ops.card).toBeNull();
  });

  it('undoes what it did', async () => {
    fake([{ ok: true, run: { kind: 'done', done: done() } }], {
      archiveUndo: async () => ({ status: 'ok', data: { removed: 3, restored: 0, kept: 0 } }) as never,
    });
    const ops = new ArchiveOps();
    await extract(ops);
    const undone = await ops.undo();
    expect(undone?.removed).toBe(3);
    expect(ops.card?.kind).toBe('undone');
    expect(workspace.runArchive).toBeDefined();
  });

  it('writes changes inside an archive in one rewrite, and those made meanwhile in the next', async () => {
    const jobs: ArchiveJob[] = [];
    const finishes: ((o: ArchiveOutcome) => void)[] = [];
    useWorkspace({
      ...workspaceBindings,
      runArchive: (job: ArchiveJob, on: (e: ArchiveEvent) => void) => {
        jobs.push(job);
        on({ kind: 'started', op: jobs.length });
        return new Promise<ArchiveOutcome>((resolve) => finishes.push(resolve));
      },
    });
    const ops = new ArchiveOps();
    const archive = { root, path: 'a.zip' };
    const first = ops.edit({ archive, edits: [{ kind: 'delete', paths: ['a.txt'] }], target: 'a.zip' });
    await new Promise((r) => setTimeout(r, 0));
    // Two more while it runs: they wait, and go together.
    expect(
      await ops.edit({ archive, edits: [{ kind: 'newFolder', path: 'n' }], target: 'a.zip' }),
    ).toBeNull();
    expect(
      await ops.edit({ archive, edits: [{ kind: 'rename', path: 'b.txt', name: 'c.txt' }], target: 'a.zip' }),
    ).toBeNull();
    // Another archive's change is refused meanwhile.
    expect(
      await ops.edit({
        archive: { root, path: 'b.zip' },
        edits: [{ kind: 'delete', paths: ['x'] }],
        target: 'b.zip',
      }),
    ).toBe(false);
    finishes[0]?.({ ok: true, run: { kind: 'done', done: done() } });
    await new Promise((r) => setTimeout(r, 0));
    expect(jobs.length).toBe(2);
    expect(jobs[1]).toMatchObject({
      kind: 'edit',
      edits: [
        { kind: 'newFolder', path: 'n' },
        { kind: 'rename', path: 'b.txt', name: 'c.txt' },
      ],
      clash: 'ask',
    });
    finishes[1]?.({ ok: true, run: { kind: 'done', done: done({ files: 2 }) } });
    expect(((await first) || null)?.files).toBe(2);
    expect(ops.card).toMatchObject({ kind: 'done', what: 'edit' });
  });

  it('sets, changes and removes the password of an archive', async () => {
    const { jobs } = fake([
      { ok: true, run: { kind: 'done', done: done() } },
      { ok: true, run: { kind: 'done', done: done() } },
    ]);
    const ops = new ArchiveOps();
    const archive = { root, path: 'a.7z' };
    await ops.password({ archive, password: 'new', names: true, had: false, target: 'a.7z' });
    expect(jobs[0]).toEqual({ kind: 'password', root: 'r1', path: 'a.7z', password: 'new', names: true });
    expect(ops.card).toMatchObject({ kind: 'done', what: 'lock' });
    await ops.password({ archive, password: null, names: false, had: true, target: 'a.7z' });
    expect(jobs[1]).toMatchObject({ password: null });
    expect(ops.card).toMatchObject({ kind: 'done', what: 'unlock' });
  });
});
