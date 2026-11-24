import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ChatLike, editedFiles, normPath, writesInFlight } from './agents';
import { Autosave, type AutosaveBlock, type AutosaveTarget } from './autosave';

const FILE = 'C:\\proj\\src\\main.rs';

/** A chat as the sessions store shows it, with an Edit of `FILE` in the given phase. */
function chat(phase: 'running' | 'done' | null, card = false, working = true): ChatLike {
  return {
    id: 'c1',
    title: 'Fix the parser',
    working,
    items:
      phase === null
        ? []
        : [
            { kind: 'text' },
            {
              kind: 'tool',
              name: 'Edit',
              phase,
              input: { file_path: 'C:/proj/src/main.rs', old_string: 'a' },
            },
          ],
    openCards: card
      ? [
          {
            status: 'open',
            request: { payload: { toolName: 'Write', toolInput: { file_path: 'C:\\PROJ\\src\\main.rs' } } },
          },
        ]
      : [],
    edits: phase === 'done' ? [{ input: { file_path: FILE }, startedAt: 5 }] : [],
  };
}

describe('agents writing a file (W3-14, L11)', () => {
  it('sees an Edit started and not finished, in any case and slash form', () => {
    expect(writesInFlight([chat('running')]).has(normPath(FILE))).toBe(true);
    expect(writesInFlight([chat('done')]).has(normPath(FILE))).toBe(false);
  });

  it('sees an open permission card for a write of the file', () => {
    expect(writesInFlight([chat(null, true)]).has(normPath(FILE))).toBe(true);
  });

  it('ignores a running row of a chat whose turn is over (a process that died mid-call)', () => {
    expect(writesInFlight([chat('running', false, false)]).size).toBe(0);
  });

  it('finds writes inside subagents', () => {
    const nested: ChatLike = {
      ...chat(null),
      items: [
        {
          kind: 'subagent',
          children: [{ kind: 'tool', name: 'MultiEdit', phase: 'running', input: { file_path: FILE } }],
        },
      ],
    };
    expect(writesInFlight([nested]).has(normPath(FILE))).toBe(true);
  });

  it('names the chat that edited a file last', () => {
    const other: ChatLike = {
      ...chat('done'),
      id: 'c2',
      title: 'Later',
      edits: [{ input: { file_path: FILE }, startedAt: 9 }],
    };
    const map = editedFiles([chat('done'), other]);
    expect(map.get(normPath(FILE))).toEqual({ chatId: 'c2', title: 'Later', at: 9 });
  });
});

/** Fake timers the scheduler runs on. */
function harness() {
  class Target implements AutosaveTarget {
    key = 'k';
    isDirty = true;
    block: AutosaveBlock | null = null;
    saves = 0;
    dirty(): boolean {
      return this.isDirty;
    }
    blocker(): AutosaveBlock | null {
      return this.block;
    }
    async save(): Promise<string> {
      this.saves++;
      this.isDirty = false;
      return 'saved';
    }
  }
  const target = new Target();
  const autosave = new Autosave({
    set: (run, ms) => setTimeout(run, ms),
    clear: (h) => clearTimeout(h as number),
  });
  return { target, autosave };
}

describe('autosave (W3-14, L11)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('saves after a second without edits, and each edit restarts the wait', async () => {
    const { target, autosave } = harness();
    autosave.edited(target);
    await vi.advanceTimersByTimeAsync(800);
    autosave.edited(target);
    await vi.advanceTimersByTimeAsync(800);
    expect(target.saves).toBe(0);
    await vi.advanceTimersByTimeAsync(250);
    expect(target.saves).toBe(1);
  });

  it('saves at once when focus leaves the editor', async () => {
    const { target, autosave } = harness();
    autosave.flush(target);
    await vi.advanceTimersByTimeAsync(0);
    expect(target.saves).toBe(1);
  });

  it('waits while an agent writes the file and saves once the write is over', async () => {
    const { target, autosave } = harness();
    target.block = 'agent';
    autosave.edited(target);
    await vi.advanceTimersByTimeAsync(5000);
    expect(target.saves).toBe(0);
    expect(autosave.pending('k')).toBe(true);
    // toolCallFinished: the in-flight set no longer holds the path.
    target.block = null;
    await vi.advanceTimersByTimeAsync(600);
    expect(target.saves).toBe(1);
  });

  it('never saves across a conflict, a read-only file or a failed save', async () => {
    for (const block of ['conflict', 'readOnly', 'failed'] as const) {
      const { target, autosave } = harness();
      target.block = block;
      autosave.edited(target);
      autosave.flush(target);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(target.saves, block).toBe(0);
      expect(autosave.pending('k'), block).toBe(false);
    }
  });

  it('does nothing for a clean buffer or when switched off', async () => {
    const { target, autosave } = harness();
    target.isDirty = false;
    autosave.edited(target);
    await vi.advanceTimersByTimeAsync(2000);
    expect(target.saves).toBe(0);
    target.isDirty = true;
    autosave.enabled = false;
    autosave.edited(target);
    await vi.advanceTimersByTimeAsync(2000);
    expect(target.saves).toBe(0);
  });
});
