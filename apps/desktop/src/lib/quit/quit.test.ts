// A quiet quit asks nothing; the dialog lists only chats that would lose work
// and the files that no save holds; nothing is stopped or written before the click, and nothing
// after "Don't save"; a file that cannot be saved keeps the app open, and one that hangs does not
// hold the dialog; only the listed chats end; Cancel keeps everything.

import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatItem } from '$lib/chat/timeline.svelte';
import QuitReason from '$lib/components/QuitReason.svelte';
import { notConnected } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { Busy, BusySession, QuitAnswer, QuitOutcome, QuitRequested, Result } from '$lib/runtime/types';
import type { BackgroundTask } from '$lib/stores/activity.svelte';
import type { FileDoc } from '$lib/workspace/store.svelte';
import { quitReason, unsavedState, type QuitReason as Reason, type QuitWork } from './model';
import { QuitStore } from './store.svelte';

const ok = <T>(data: T) => ({ status: 'ok', data }) as Result<T>;

const task = (taskId: string, over: Partial<BackgroundTask> = {}): BackgroundTask => ({
  taskId,
  toolUseId: null,
  kind: 'shell',
  title: '',
  subagentType: null,
  workflowName: null,
  prompt: null,
  model: null,
  runId: null,
  parentTaskId: null,
  depth: 0,
  background: true,
  ambient: false,
  status: 'running',
  summary: null,
  report: false,
  error: null,
  retry: null,
  usage: null,
  final: false,
  lastTool: null,
  workflow: null,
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

  it('cuts a command of any length, by whole characters', () => {
    const find = (): ChatItem => ({ kind: 'tool', input: { command: '\u{1F600}'.repeat(5_000) } }) as never;
    const reason = of(['background'], work({ tasks: [task('t', { toolUseId: 'c' })], find }));
    const title = reason.kind === 'task' ? reason.title : '';
    expect(Array.from(title)).toHaveLength(200);
    expect(title.endsWith('\u{1F600}…')).toBe(true);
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
    expect(unsavedState({ blocker: () => null, conflict: null })).toBe('unsaved');
    for (const block of ['agent', 'saving', 'conflict', 'readOnly', 'failed'] as const)
      expect(unsavedState({ blocker: () => block, conflict: null })).toBe(block);
    // Two texts to choose from, or none on the disk any more.
    expect(unsavedState({ blocker: () => 'conflict', conflict: 'changed' })).toBe('conflict');
    expect(unsavedState({ blocker: () => 'conflict', conflict: 'deleted' })).toBe('deleted');
    expect(unsavedState({ blocker: () => 'readOnly', conflict: 'deleted' })).toBe('readOnly');
    // What only a draft would have held (its draft failed): not saved, nothing more to say.
    for (const block of ['off', 'guarded', 'untitled', 'restored'] as const)
      expect(unsavedState({ blocker: () => block, conflict: null })).toBe('unsaved');
  });
});

describe('a chat’s row in the dialog', () => {
  afterEach(() => vi.useRealTimers());
  const html = (why: Reason) => render(QuitReason, { props: { why } }).body;
  const text = (why: Reason) =>
    html(why)
      .replace(/<!--[\s\S]*?-->/gu, '')
      .replace(/<[^>]+>/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();

  it('shows the hidden characters of a command as tokens, and acts on none', () => {
    const why: Reason = { kind: 'task', title: 'rm -rf build \u202ecod.txt\u200b', more: 0 };
    expect(html(why)).not.toMatch(/[\u202e\u200b]/u);
    expect(text(why)).toBe('rm -rf build ⟨U+202E⟩cod.txt⟨U+200B⟩');
    expect(html(why).match(/data-hidden-char/gu)).toHaveLength(2);
    // Markup in it stays text.
    expect(html({ kind: 'task', title: '<b>npm</b> run dev', more: 2 })).not.toContain('<b>');
    expect(text({ kind: 'task', title: 'npm run dev', more: 2 })).toBe('npm run dev +2');
  });

  it('names a job’s day when it is not today', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 25, 14, 0));
    const at = (day: number, month = 10) => new Date(2026, month, day, 9, 0).getTime();
    expect(text({ kind: 'schedule', at: new Date(2026, 10, 25, 20, 15).getTime() })).toBe('Schedule 20:15');
    expect(text({ kind: 'schedule', at: at(30) })).toBe('Schedule Mon 09:00');
    expect(text({ kind: 'schedule', at: at(24, 11) })).toBe('Schedule Dec 24');
    expect(text({ kind: 'schedule', at: null })).toBe('Schedule');
  });

  it('says the others in words', () => {
    expect(
      (['needsYou', 'works', 'background', 'watcher'] as const).map((kind) => text({ kind } as Reason)),
    ).toEqual(['Needs you', 'Working', 'Background work', 'A watcher']);
  });
});

interface FakeDoc {
  name: string;
  isDirty: boolean;
  saving: boolean;
}
const doc = (name: string): FileDoc & FakeDoc => ({ key: name, name, isDirty: true, saving: false }) as never;

type Save = (docs: readonly FileDoc[]) => readonly FileDoc[] | Promise<readonly FileDoc[]>;

/** The store over a core and files that the test plays. */
function flow(
  options: {
    left?: FileDoc[];
    save?: Save;
    flush?: () => Promise<FileDoc[]>;
    refuse?: string;
    /** What the core answers to a quit, in turn (the last one again and again). */
    outcomes?: QuitOutcome[];
  } = {},
) {
  const answers: { request: number; answer: QuitAnswer }[] = [];
  const outcomes = [...(options.outcomes ?? [])];
  let asked: ((quit: QuitRequested) => void) | null = null;
  const rt: Runtime = {
    ...notConnected,
    available: true,
    lifetime: {
      ...notConnected.lifetime,
      onQuitRequested: (handler) => {
        asked = handler;
        return () => (asked = null);
      },
      answerQuit: vi.fn(async (request: number, answer: QuitAnswer) => {
        answers.push({ request, answer });
        if (answer.kind !== 'quit') return ok<QuitOutcome>({ kind: 'noted' });
        if (options.refuse)
          return {
            status: 'error',
            error: { kind: 'platform', code: null, message: options.refuse },
          } as Result<QuitOutcome>;
        return ok<QuitOutcome>(outcomes.shift() ?? { kind: 'ends' });
      }),
    },
  };
  const saved: string[][] = [];
  const failed: string[] = [];
  const docs = () => (options.left ?? []).filter((d) => d.isDirty);
  let held = 0;
  const store = new QuitStore({
    rt: () => rt,
    files: {
      unsafeDocs: docs,
      flushForQuit: options.flush ?? (async () => docs()),
      saveForQuit: async (list) => {
        saved.push(list.map((d) => d.name));
        return [...((await options.save?.(list)) ?? [])];
      },
      saved: async (list, goes) => {
        while (list.some((d) => d.saving) && goes()) await settle();
      },
      holdAutosave: () => {
        held++;
        return () => held--;
      },
    },
    failed: (reason, update) => failed.push(update ? `restart: ${reason}` : reason),
  });
  let request = 0;
  return {
    store,
    answers,
    saved,
    failed,
    /** What the core heard, without the numbers. */
    said: () =>
      answers.map(({ answer }) =>
        answer.kind === 'quit' ? `quit ${answer.stop.join(' ')}`.trim() : answer.kind,
      ),
    /** Nothing saves itself. */
    held: () => held > 0,
    ask: (sessions: BusySession[]) => asked?.({ request: ++request, sessions }),
    /** As `ask`, and waits until the question is open (or the app ends); `update`: a restart into it. */
    quit: (sessions: BusySession[], update?: string) =>
      store.requested({ request: ++request, sessions, update: update ?? null }),
  };
}

const busy = (id: string, ...reasons: Busy[]): BusySession => ({ sessionId: id, title: id, busy: reasons });
const settle = () => new Promise((r) => setTimeout(r));

describe('a quit', () => {
  it('asks nothing when nothing would be lost', async () => {
    const f = flow();
    f.store.listen();
    f.ask([]);
    await settle();
    expect(f.answers).toEqual([{ request: 1, answer: { kind: 'quit', stop: [] } }]);
    expect(f.store.prompt).toBeNull();
    expect(f.store.phase).toBe('stopping');
    expect(f.held()).toBe(false);
    // A second request while the app ends is heard by nobody.
    f.ask([busy('s1', 'turn')]);
    await settle();
    expect(f.store.prompt).toBeNull();
    expect(f.said()).toEqual(['quit']);
  });

  it('lists the chats that would lose work, and stops them only on the click', async () => {
    const f = flow();
    f.store.listen();
    f.ask([busy('s1', 'turn'), busy('s2', 'card')]);
    await settle();
    expect(f.store.prompt?.sessions.map((s) => s.sessionId)).toEqual(['s1', 's2']);
    // The core hears that the question is open, so it does not ask for an answer elsewhere.
    expect(f.answers).toEqual([{ request: 1, answer: { kind: 'asking' } }]);
    await f.store.confirm();
    expect(f.said()).toEqual(['asking', 'quit s1 s2']);
    expect(f.saved).toEqual([]);
    expect(f.store.phase).toBe('stopping');
    await f.store.cancel();
    expect(f.said()).toEqual(['asking', 'quit s1 s2']);
  });

  it('Cancel keeps everything and says so to the core', async () => {
    const file = doc('lib.rs');
    const f = flow({ left: [file] });
    await f.quit([busy('s1', 'card')]);
    expect(f.held()).toBe(true);
    await f.store.cancel();
    expect(f.said()).toEqual(['asking', 'cancel']);
    expect(f.store.prompt).toBeNull();
    expect(f.saved).toEqual([]);
    expect(f.held(), 'the files save themselves again').toBe(false);
    // Nothing open: nothing to answer.
    await f.store.cancel();
    await f.store.confirm();
    await f.store.discard();
    expect(f.said()).toEqual(['asking', 'cancel']);
  });

  it('ends only the chats it asked about: one that works since then is the next question', async () => {
    const again: QuitOutcome = { kind: 'ask', request: 2, sessions: [busy('s9', 'turn')] };
    // A message sent while a quiet quit saved the files.
    const quiet = flow({ outcomes: [again] });
    await quiet.quit([]);
    expect(quiet.store.phase).toBe('asking');
    expect(quiet.store.prompt?.sessions.map((s) => s.sessionId)).toEqual(['s9']);
    expect(quiet.answers).toEqual([
      { request: 1, answer: { kind: 'quit', stop: [] } },
      { request: 2, answer: { kind: 'asking' } },
    ]);
    await quiet.store.confirm();
    expect(quiet.said()).toEqual(['quit', 'asking', 'quit s9']);
    expect(quiet.failed).toEqual([]);
    // While the dialog was open.
    const open = flow({ outcomes: [{ ...again, sessions: [busy('s1', 'turn'), busy('s9', 'turn')] }] });
    await open.quit([busy('s1', 'turn')]);
    await open.store.confirm();
    expect(open.store.prompt?.sessions.map((s) => s.sessionId)).toEqual(['s1', 's9']);
    expect(open.store.phase).toBe('asking');
    await open.store.cancel();
    expect(open.said()).toEqual(['asking', 'quit s1', 'asking', 'cancel']);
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
    await f.quit([]);
    expect(f.store.unsaved.map((d) => d.name)).toEqual(['lib.rs']);
    expect(f.said()).toEqual(['asking']);
    await f.store.confirm();
    expect(f.saved).toEqual([['lib.rs']]);
    expect(f.said()).toEqual(['asking', 'quit']);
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
    await f.quit([busy('s1', 'background')]);
    await f.store.confirm();
    expect(f.said()).toEqual(['asking']);
    expect(f.store.phase).toBe('asking');
    expect(f.store.notSaved).toBe(true);
    expect(f.store.unsaved.map((d) => d.name)).toEqual(['bad.rs']);
    await f.store.discard();
    expect(f.saved).toEqual([['good.rs', 'bad.rs']]);
    expect(f.said()).toEqual(['asking', 'quit s1']);
    expect(f.held(), 'nothing saves itself while the app ends').toBe(true);
  });

  it('a save that fails or hangs holds neither Cancel nor the next quit', async () => {
    const file = doc('lib.rs');
    // It throws.
    const throws = flow({
      left: [file],
      save: () => {
        throw new Error('a buggy language server');
      },
    });
    await throws.quit([]);
    await throws.store.confirm();
    expect([throws.store.phase, throws.store.notSaved]).toEqual(['asking', true]);
    await throws.store.discard();
    expect(throws.said()).toEqual(['asking', 'quit']);
    // It hangs: the dialog can be cancelled, and the save that ends later decides nothing.
    let end: (left: FileDoc[]) => void = () => undefined;
    const hangs = flow({ left: [file], save: () => new Promise((r) => (end = r)) });
    await hangs.quit([]);
    const saving = hangs.store.confirm();
    await settle();
    expect(hangs.store.phase).toBe('saving');
    // Another quit (the tray) meanwhile: the question is still on screen, and the core hears so.
    await hangs.quit([busy('s1', 'turn')]);
    expect(hangs.said()).toEqual(['asking', 'asking']);
    expect(hangs.answers.at(-1)?.request).toBe(2);
    await hangs.store.discard();
    await hangs.store.cancel();
    expect([hangs.store.phase, hangs.store.prompt]).toEqual(['asking', null]);
    file.isDirty = false;
    end([]);
    await saving;
    expect(hangs.said()).toEqual(['asking', 'asking', 'cancel']);
    expect(hangs.held()).toBe(false);
    // The app can be quit again.
    await hangs.quit([]);
    expect(hangs.said().at(-1)).toBe('quit');
  });

  it('a flush that fails is no reason to stay: the user is asked', async () => {
    const file = doc('lib.rs');
    const f = flow({ left: [file], flush: () => Promise.reject(new Error('no disk')) });
    await f.quit([]);
    expect(f.store.unsaved.map((d) => d.name)).toEqual(['lib.rs']);
    expect(f.said()).toEqual(['asking']);
  });

  it('goes on by itself when the save it asked about ends and nothing else is left', async () => {
    const file = doc('lib.rs');
    file.saving = true;
    const f = flow({ left: [file] });
    await f.quit([]);
    expect(f.said()).toEqual(['asking']);
    file.isDirty = false;
    file.saving = false;
    await vi.waitFor(() => expect(f.said()).toEqual(['asking', 'quit']));
    // With a chat in the list the user still decides.
    const other = doc('main.rs');
    other.saving = true;
    const chat = flow({ left: [other] });
    await chat.quit([busy('s1', 'turn')]);
    other.isDirty = false;
    other.saving = false;
    for (let i = 0; i < 5; i++) await settle();
    expect(chat.said()).toEqual(['asking']);
    expect(chat.store.unsaved).toEqual([]);
    // Cancelled before it ends: the app stays.
    const third = doc('cancelled.rs');
    third.saving = true;
    const cancelled = flow({ left: [third] });
    await cancelled.quit([]);
    await cancelled.store.cancel();
    third.isDirty = false;
    third.saving = false;
    for (let i = 0; i < 5; i++) await settle();
    expect(cancelled.said()).toEqual(['asking', 'cancel']);
  });

  it('a refused quit says why and leaves the app as it was', async () => {
    const f = flow({ refuse: 'no' });
    await f.quit([busy('s1', 'turn')]);
    await f.store.confirm();
    expect(f.store.phase).toBe('asking');
    expect(f.store.error).toBe('no');
    expect(f.failed).toEqual([]);
    expect(f.held(), 'the question is still open').toBe(true);
    await f.store.cancel();
    expect(f.held()).toBe(false);
    // Without a dialog the reason is a notice.
    const quiet = flow({ refuse: 'no' });
    await quiet.quit([]);
    expect(quiet.failed).toEqual(['no']);
    expect(quiet.store.phase).toBe('asking');
    // The question was open, and the next quit had nothing to ask any more: the same.
    const closed = flow({ refuse: 'no' });
    await closed.quit([busy('s1', 'turn')]);
    await closed.quit([]);
    expect(closed.failed).toEqual(['no']);
    expect([closed.store.prompt, closed.held()]).toEqual([null, false]);
  });

  it('a restart into the app’s update asks the same question, and ends only on the click', async () => {
    const f = flow();
    await f.quit([busy('s1', 'turn')], '0.2.0');
    expect(f.store.prompt?.update).toBe('0.2.0');
    expect(f.said()).toEqual(['asking']);
    await f.store.confirm();
    expect(f.said()).toEqual(['asking', 'quit s1']);
    // With nothing to lose it restarts at once, as a quiet quit ends.
    const quiet = flow();
    await quiet.quit([], '0.2.0');
    expect(quiet.said()).toEqual(['quit']);
    // A refused restart says it was the restart.
    const refused = flow({ refuse: 'no' });
    await refused.quit([], '0.2.0');
    expect(refused.failed).toEqual(['restart: no']);
    // The next plain quit is a quit.
    const plain = flow();
    await plain.quit([busy('s1', 'turn')], '0.2.0');
    await plain.store.cancel();
    await plain.quit([busy('s1', 'turn')]);
    expect(plain.store.prompt?.update).toBeNull();
  });

  it('only the latest request opens the question, with its own chats', async () => {
    const f = flow();
    const first = f.quit([busy('s1', 'turn')]);
    const second = f.quit([busy('s2', 'turn')]);
    await Promise.all([first, second]);
    expect(f.store.prompt?.sessions.map((s) => s.sessionId)).toEqual(['s2']);
    expect(f.answers).toEqual([{ request: 2, answer: { kind: 'asking' } }]);
    // The work ended meanwhile and the user quits again: nothing to ask any more.
    await f.quit([]);
    expect(f.said()).toEqual(['asking', 'quit']);
  });

  it('asked again while it is open, its files still wait for the answer', async () => {
    const file = doc('lib.rs');
    const flushed = vi.fn(async () => [file] as FileDoc[]);
    const f = flow({ left: [file], flush: flushed });
    await f.quit([]);
    await f.quit([busy('s1', 'turn')]);
    expect(flushed, 'nothing is saved by the second quit').toHaveBeenCalledTimes(1);
    expect(f.store.prompt?.docs.map((d) => d.name)).toEqual(['lib.rs']);
    expect(f.store.prompt?.sessions).toHaveLength(1);
    expect(f.held()).toBe(true);
    await f.store.cancel();
    expect(f.held()).toBe(false);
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
