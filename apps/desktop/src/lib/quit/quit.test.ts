// AI-4 Accept (ADR 0027): a quiet quit asks nothing; the dialog lists only chats that would lose work
// and the files that no save holds; nothing is stopped or written before the click; a file that
// cannot be saved keeps the app open; Cancel keeps everything.

import { describe, expect, it, vi } from 'vitest';
import type { ChatItem } from '$lib/chat/timeline.svelte';
import { notConnected } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { Busy, BusySession, Result } from '$lib/runtime/types';
import type { BackgroundTask } from '$lib/stores/activity.svelte';
import type { FileDoc } from '$lib/workspace/store.svelte';
import { quitReason, unsavedState, type QuitWork } from './model';
import { QuitStore } from './store.svelte';

const ok = <T>(data: T) => ({ status: 'ok', data }) as Result<T>;

const task = (taskId: string, over: Partial<BackgroundTask> = {}): BackgroundTask => ({
  taskId,
  toolUseId: null,
  kind: 'shell',
  title: '',
  subagentType: null,
  workflowName: null,
  runId: null,
  parentTaskId: null,
  depth: 0,
  background: true,
  ambient: false,
  status: 'running',
  summary: null,
  usage: null,
  lastTool: null,
  startedAt: 1,
  endedAt: null,
  ...over,
});

const work = (over: Partial<QuitWork> = {}): QuitWork => ({
  tasks: [],
  schedule: [],
  find: () => undefined,
  ...over,
});

describe('why a chat would lose work', () => {
  const of = (busy: Busy[], w: QuitWork | null = null) => quitReason(busy, w);

  it('names the strongest reason the core gave', () => {
    expect(of(['card', 'turn', 'background', 'schedule'])).toEqual({ kind: 'needsYou' });
    expect(of(['turn', 'background'])).toEqual({ kind: 'works' });
    expect(of(['cli'])).toEqual({ kind: 'works' });
    // A chat this run has not read: plain words.
    expect(of(['background', 'schedule'])).toEqual({ kind: 'background' });
    expect(of(['watcher'])).toEqual({ kind: 'watcher' });
    expect(of(['schedule'])).toEqual({ kind: 'schedule', at: null });
  });

  it('names a command by its own first line, an agent by its title, and how many more run', () => {
    const find = (key: string) =>
      key === 'call-1'
        ? ({
            kind: 'tool',
            key,
            input: { command: 'npm run dev\n--port 5173', description: 'Start it' },
          } as never)
        : undefined;
    const dev = task('t1', { toolUseId: 'call-1', title: 'Start it', startedAt: 2 });
    expect(of(['background'], work({ tasks: [dev], find }))).toEqual({
      kind: 'task',
      title: 'npm run dev',
      more: 0,
    });
    // Without its call, the CLI's description; the first one started is named.
    const agent = task('t2', { kind: 'agent', title: 'Trace how a session starts', startedAt: 1 });
    expect(of(['background'], work({ tasks: [dev, agent], find }))).toEqual({
      kind: 'task',
      title: 'Trace how a session starts',
      more: 1,
    });
    expect(of(['background'], work({ tasks: [task('t3', { title: ' watch \n' })] }))).toEqual({
      kind: 'task',
      title: 'watch',
      more: 0,
    });
    // An agent's call never lends its input to a name.
    const call = (): ChatItem => ({ kind: 'tool', input: { command: 'rm' } }) as never;
    const odd = task('t4', { kind: 'agent', toolUseId: 'x', title: 'Check' });
    expect(of(['background'], work({ tasks: [odd], find: call }))).toMatchObject({ title: 'Check' });
  });

  it('leaves out what does not run in the background', () => {
    const tasks = [
      task('done', { title: 'done', status: 'completed' }),
      task('foreground', { title: 'foreground', background: false }),
      task('ambient', { title: 'ambient', ambient: true }),
      task('nameless'),
    ];
    expect(of(['background'], work({ tasks }))).toEqual({ kind: 'background' });
    expect(of(['watcher'], work({ tasks }))).toEqual({ kind: 'watcher' });
  });

  it('says when the next job fires', () => {
    const schedule = [{ nextFireAt: 300 }, { nextFireAt: null }, { nextFireAt: 200 }];
    expect(of(['schedule'], work({ schedule }))).toEqual({ kind: 'schedule', at: 200 });
    expect(of(['schedule'], work({ schedule: [{ nextFireAt: null }] }))).toEqual({
      kind: 'schedule',
      at: null,
    });
  });

  it('says why a file is not saved', () => {
    expect(unsavedState({ blocker: () => null })).toBe('unsaved');
    for (const block of ['agent', 'saving', 'conflict', 'readOnly', 'failed'] as const)
      expect(unsavedState({ blocker: () => block })).toBe(block);
  });
});

interface FakeDoc {
  name: string;
  isDirty: boolean;
}
const doc = (name: string): FileDoc & FakeDoc => ({ key: name, name, isDirty: true }) as never;

function flow(
  options: { left?: FileDoc[]; save?: (docs: readonly FileDoc[]) => FileDoc[]; refuse?: string } = {},
) {
  const answers: boolean[] = [];
  let asked: ((sessions: BusySession[]) => void) | null = null;
  const rt: Runtime = {
    ...notConnected,
    available: true,
    lifetime: {
      ...notConnected.lifetime,
      onQuitRequested: (handler) => {
        asked = handler;
        return () => (asked = null);
      },
      answerQuit: vi.fn(async (stop: boolean) => {
        answers.push(stop);
        return options.refuse
          ? ({
              status: 'error',
              error: { kind: 'platform', code: null, message: options.refuse },
            } as Result<null>)
          : ok(null);
      }),
    },
  };
  const saved: string[][] = [];
  const failed: string[] = [];
  const store = new QuitStore({
    rt: () => rt,
    files: {
      flushForQuit: async () => (options.left ?? []).filter((d) => d.isDirty),
      saveForQuit: async (docs) => {
        saved.push(docs.map((d) => d.name));
        return options.save?.(docs) ?? [];
      },
    },
    failed: (reason) => failed.push(reason),
  });
  return { store, answers, saved, failed, ask: (sessions: BusySession[]) => asked?.(sessions) };
}

const busy = (id: string, ...reasons: Busy[]): BusySession => ({ sessionId: id, title: id, busy: reasons });
const settle = () => new Promise((r) => setTimeout(r));

describe('a quit (ADR 0027)', () => {
  it('asks nothing when nothing would be lost', async () => {
    const f = flow();
    f.store.listen();
    f.ask([]);
    await settle();
    expect(f.answers).toEqual([true]);
    expect(f.store.prompt).toBeNull();
    expect(f.store.phase).toBe('stopping');
    // A second request while the app ends is heard by nobody.
    f.ask([busy('s1', 'turn')]);
    await settle();
    expect(f.store.prompt).toBeNull();
    expect(f.answers).toEqual([true]);
  });

  it('lists the chats that would lose work, and stops them only on the click', async () => {
    const f = flow();
    f.store.listen();
    f.ask([busy('s1', 'turn')]);
    await settle();
    expect(f.store.prompt?.sessions.map((s) => s.sessionId)).toEqual(['s1']);
    expect(f.answers).toEqual([]);
    await f.store.confirm();
    expect(f.answers).toEqual([true]);
    expect(f.saved).toEqual([]);
    expect(f.store.phase).toBe('stopping');
    await f.store.cancel();
    expect(f.answers).toEqual([true]);
  });

  it('Cancel keeps everything and says so to the core', async () => {
    const file = doc('lib.rs');
    const f = flow({ left: [file] });
    await f.store.requested([busy('s1', 'card')]);
    await f.store.cancel();
    expect(f.answers).toEqual([false]);
    expect(f.store.prompt).toBeNull();
    expect(f.saved).toEqual([]);
    // Nothing open: nothing to answer.
    await f.store.cancel();
    await f.store.confirm();
    await f.store.discard();
    expect(f.answers).toEqual([false]);
  });

  it('saves the unsaved files first, then ends', async () => {
    const file = doc('lib.rs');
    const f = flow({
      left: [file],
      save: (docs) => {
        for (const d of docs) d.isDirty = false;
        return [];
      },
    });
    await f.store.requested([]);
    expect(f.store.unsaved.map((d) => d.name)).toEqual(['lib.rs']);
    expect(f.answers).toEqual([]);
    await f.store.confirm();
    expect(f.saved).toEqual([['lib.rs']]);
    expect(f.answers).toEqual([true]);
  });

  it('a file that cannot be saved keeps the app open, and "Don’t save" ends it', async () => {
    const [good, bad] = [doc('good.rs'), doc('bad.rs')];
    const f = flow({
      left: [good, bad],
      save: (docs) => {
        for (const d of docs) if (d.name === 'good.rs') d.isDirty = false;
        return docs.filter((d) => d.isDirty);
      },
    });
    await f.store.requested([busy('s1', 'background')]);
    await f.store.confirm();
    expect(f.answers).toEqual([]);
    expect(f.store.phase).toBe('asking');
    expect(f.store.notSaved).toBe(true);
    expect(f.store.unsaved.map((d) => d.name)).toEqual(['bad.rs']);
    await f.store.discard();
    expect(f.saved).toEqual([['good.rs', 'bad.rs']]);
    expect(f.answers).toEqual([true]);
  });

  it('a refused quit says why and leaves the app as it was', async () => {
    const f = flow({ refuse: 'no' });
    await f.store.requested([busy('s1', 'turn')]);
    await f.store.confirm();
    expect(f.store.phase).toBe('asking');
    expect(f.store.error).toBe('no');
    expect(f.failed).toEqual([]);
    // Without a dialog the reason is a notice.
    const quiet = flow({ refuse: 'no' });
    await quiet.store.requested([]);
    expect(quiet.failed).toEqual(['no']);
    expect(quiet.store.phase).toBe('asking');
  });

  it('only the latest request opens the question, with its own chats', async () => {
    const f = flow();
    const first = f.store.requested([busy('s1', 'turn')]);
    const second = f.store.requested([busy('s2', 'turn')]);
    await Promise.all([first, second]);
    expect(f.store.prompt?.sessions.map((s) => s.sessionId)).toEqual(['s2']);
    // The work ended meanwhile and the user quits again: nothing to ask any more.
    await f.store.requested([]);
    expect(f.answers).toEqual([true]);
  });

  it('stops listening when the window goes', async () => {
    const f = flow();
    f.store.listen();
    f.store.listen();
    f.store.stop();
    f.ask([]);
    await settle();
    expect(f.answers).toEqual([]);
  });
});

describe('the quit sources', () => {
  it('reach a CLI only through the answer to the core', () => {
    const sources = import.meta.glob<string>(['./model.ts', './store.svelte.ts', './index.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    expect(Object.keys(sources)).toHaveLength(3);
    for (const [file, text] of Object.entries(sources)) {
      const code = text
        .split('\n')
        .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*'))
        .join('\n');
      for (const forbidden of [
        '.send(',
        'sendText',
        'interrupt',
        'stopTask',
        'interactions',
        'sessions.stop',
      ])
        expect(code.includes(forbidden), `${file}: ${forbidden}`).toBe(false);
    }
  });
});
