// The review queue without a window (W4-03): decisions, the marks they clear, and Revert as a
// version-checked write over exactly what it read, on a call only. The disk is a fake that
// keeps the core's rules (review.rs): only files the chat edited, only over the version read.

import { afterEach, describe, expect, it } from 'vitest';
import type { FileVersion } from '$lib/ipc/bindings';
import { openedTextBody, useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { type ChatLike, editedFiles, normPath } from './agents';
import type { EditLike } from './review';
import { type OpenDoc, type ReviewChat, ReviewQueue } from './review.svelte';

const A = 'C:\\p\\src\\a.txt';
const B = 'C:\\p\\src\\b.txt';
const MINE = 'C:\\p\\src\\mine.txt';

const lines = (stem: string) => Array.from({ length: 12 }, (_, i) => `${stem} line ${i + 1}\n`).join('');

/** One Edit that changes line 3, and one that adds a line after line 11 (as `editpair`). */
function pair(id: string, path: string, stem: string, turn = 0): EditLike[] {
  const result = (patch: unknown) => ({
    structured: { v: 1, kind: 'edit', tool: 'Edit', filePath: path, patch: [patch] } as never,
  });
  const input = { file_path: path };
  return [
    {
      key: `${id}1`,
      name: 'Edit',
      input,
      turn,
      result: result({
        oldStart: 1,
        oldLines: 6,
        newStart: 1,
        newLines: 6,
        lines: [1, 2]
          .map((n) => ` ${stem} line ${n}`)
          .concat(
            `-${stem} line 3`,
            `+${stem} line 3 (changed)`,
            [4, 5, 6].map((n) => ` ${stem} line ${n}`),
          ),
      }),
    },
    {
      key: `${id}2`,
      name: 'Edit',
      input,
      turn,
      result: result({
        oldStart: 9,
        oldLines: 4,
        newStart: 9,
        newLines: 5,
        lines: [9, 10, 11].map((n) => ` ${stem} line ${n}`).concat('+added', ` ${stem} line 12`),
      }),
    },
  ];
}
const edited = (stem: string) =>
  lines(stem)
    .replace(`${stem} line 3\n`, `${stem} line 3 (changed)\n`)
    .replace(`${stem} line 11\n`, `${stem} line 11\nadded\n`);

function setup(edits: EditLike[], disk: Record<string, string>) {
  const files = new Map(Object.entries(disk).map(([p, text]) => [normPath(p), { text, n: 1, lossy: false }]));
  const calls: string[] = [];
  const at = (path: string) => files.get(normPath(path));
  const version = (f: { text: string; n: number }): FileVersion => ({
    size: f.text.length,
    mtimeMs: f.n,
    tag: `t${f.n}`,
    sha256: `h${f.n}`,
  });
  const ok = <T>(data: T) => ({ status: 'ok', data }) as never;
  const fail = (code: string) =>
    ({ status: 'error', error: { kind: 'refused', code, message: '' } }) as never;
  /** Runs between the read and the write (another program, the user, an agent). */
  const hook: { between?: () => void } = {};
  const api: Partial<WorkspaceApi> = {
    fsResolve: async (_scope, paths) =>
      ok(paths.map((p) => (at(p) ? { root: 'r', path: p, isDir: false } : null))),
    fsOpenText: async (_root, path) => {
      const f = at(path);
      if (!f) return fail('notFound');
      calls.push(`open ${path}`);
      const body = openedTextBody({
        text: f.text,
        meta: {
          encoding: 'windows-1251',
          source: 'guess',
          bom: true,
          eol: 'lf',
          finalNewline: true,
          lossy: f.lossy,
        } as never,
        version: version(f),
        access: 'writable',
      });
      hook.between?.();
      return ok(body);
    },
    reviewWrite: async (chat, path, text, encoding, expected) => {
      calls.push(`write ${chat} ${path} ${encoding.encoding} ${encoding.bom}`);
      const f = at(path);
      if (!f) return fail('outside');
      if (!edits.some((e) => normPath((e.input as { file_path: string }).file_path) === normPath(path)))
        return fail('notEdited');
      if (version(f).tag !== expected.tag) return fail('conflict');
      f.text = text;
      f.n++;
      return ok(version(f));
    },
    reviewTrash: async (chat, path, expected) => {
      calls.push(`trash ${chat} ${path}`);
      const f = at(path);
      if (!f || version(f).tag !== expected.tag) return fail('conflict');
      files.delete(normPath(path));
      return ok(null);
    },
    fsWriteText: async () => {
      throw new Error('the queue never uses the editor’s save');
    },
  };
  useWorkspace({ ...workspaceBindings, ...api } as WorkspaceApi);
  const stored = new Map<string, string>();
  const chat: ReviewChat = { id: 'c1', title: 'Chat', edits };
  const docs: Record<string, OpenDoc & { reloads: number }> = {};
  const state = { agent: false };
  const make = () =>
    new ReviewQueue({
      chat: (id) => (id === 'c1' ? chat : null),
      openDocs: (key) => (docs[key] ? [docs[key]] : []),
      agentWriting: () => state.agent,
      storage: {
        getItem: (k) => stored.get(k) ?? null,
        setItem: (k, v) => void stored.set(k, v),
        removeItem: (k) => void stored.delete(k),
      },
    });
  const open = (path: string, isDirty: boolean) => {
    const doc = {
      isDirty,
      reloads: 0,
      buffer: {
        diskChanged: async () => {
          doc.reloads++;
        },
      },
    };
    docs[normPath(path)] = doc;
    return doc;
  };
  return { queue: make(), make, at, calls, open, state, hook, stored, chat, files };
}

afterEach(() => useWorkspace(workspaceBindings));

const two = () =>
  setup([...pair('a', A, 'a'), ...pair('b', B, 'b')], {
    [A]: edited('a'),
    [B]: edited('b'),
    [MINE]: 'mine\n',
  });

describe('the review queue (W4-03)', () => {
  it('two files, one hunk kept and another reverted: the files on disk match', async () => {
    const s = two();
    const [turn] = s.queue.turns('c1');
    expect(turn?.files.map((f) => [f.path, f.changes.length])).toEqual([
      [A, 2],
      [B, 2],
    ]);
    expect(s.queue.count('c1')).toBe(4);
    // Looking at the queue reads and writes nothing.
    expect(s.calls).toEqual([]);

    s.queue.keep('c1', turn?.files[0]?.changes.slice(0, 1) ?? []);
    expect(s.calls).toEqual([]);
    expect(await s.queue.revert('c1', B, ['b2#0'])).toBeNull();
    expect(s.at(A)?.text).toBe(edited('a'));
    expect(s.at(B)?.text).toBe(lines('b').replace('b line 3\n', 'b line 3 (changed)\n'));
    expect(s.at(MINE)?.text).toBe('mine\n');
    // One read, one write, with the file's own encoding and BOM.
    expect(s.calls).toEqual([`open ${B}`, `write c1 ${B} windows-1251 true`]);
    expect(s.queue.decision('c1', 'a1#0')).toBe('kept');
    expect(s.queue.decision('c1', 'b2#0')).toBe('reverted');
    expect(s.queue.count('c1')).toBe(2);
    // A decided change is done: reverting it again does nothing.
    expect(await s.queue.revert('c1', B, ['b2#0'])).toBe('notRevertable');
    expect(s.calls).toHaveLength(2);
  });

  it('reverts a whole file in one write, newest change first', async () => {
    const s = two();
    expect(await s.queue.revert('c1', A, ['a1#0', 'a2#0'])).toBeNull();
    expect(s.at(A)?.text).toBe(lines('a'));
    expect(s.calls.filter((c) => c.startsWith('write'))).toHaveLength(1);
    expect(s.queue.hasPending('c1', normPath(A))).toBe(false);
    expect(s.queue.hasPending('c1', normPath(B))).toBe(true);
  });

  it('never touches a file the chat did not edit, whatever ids it is asked for', async () => {
    const s = two();
    expect(await s.queue.revert('c1', MINE, ['a1#0'])).toBe('notRevertable');
    expect(await s.queue.revert('c1', A, ['b1#0', 'nope'])).toBe('notRevertable');
    expect(await s.queue.revert('other', A, ['a1#0'])).toBe('notRevertable');
    expect(s.calls).toEqual([]);
    expect(s.at(MINE)?.text).toBe('mine\n');
  });

  it('writes nothing when the file changed between the read and the write', async () => {
    const s = two();
    s.hook.between = () => {
      const f = s.at(A);
      if (f) {
        f.text += 'outside\n';
        f.n++;
      }
    };
    expect(await s.queue.revert('c1', A, ['a1#0'])).toBe('conflict');
    expect(s.at(A)?.text).toBe(`${edited('a')}outside\n`);
    expect(s.queue.decision('c1', 'a1#0')).toBeNull();
    expect(s.queue.errors.get('a1#0')).toBe('conflict');
    // The next click reads it again and works around the new line.
    s.hook.between = undefined;
    expect(await s.queue.revert('c1', A, ['a1#0'])).toBeNull();
    expect(s.queue.errors.size).toBe(0);
    expect(s.at(A)?.text).toBe(`${edited('a').replace(' (changed)', '')}outside\n`);
  });

  it('refuses a file with unsaved edits, one an agent writes, a lossy or missing one, and a changed hunk', async () => {
    const s = two();
    const doc = s.open(A, true);
    expect(await s.queue.revert('c1', A, ['a1#0'])).toBe('dirty');
    expect(s.calls).toEqual([]);
    // Typing starts while the file is read: still refused before the write.
    const clean = s.open(A, false);
    s.hook.between = () => {
      (clean as { isDirty: boolean }).isDirty = true;
    };
    expect(await s.queue.revert('c1', A, ['a1#0'])).toBe('dirty');
    s.hook.between = undefined;
    expect(doc.reloads + clean.reloads).toBe(0);

    s.state.agent = true;
    expect(await s.queue.revert('c1', B, ['b1#0'])).toBe('agent');
    s.state.agent = false;
    (s.at(B) as { lossy: boolean }).lossy = true;
    expect(await s.queue.revert('c1', B, ['b1#0'])).toBe('lossy');
    (s.at(B) as { lossy: boolean; text: string }).lossy = false;
    (s.at(B) as { text: string }).text = edited('b').replace('(changed)', '(changed by the user)');
    expect(await s.queue.revert('c1', B, ['b1#0', 'b2#0'])).toBe('stale');
    s.files.delete(normPath(B));
    expect(await s.queue.revert('c1', B, ['b1#0'])).toBe('gone');
    expect(s.calls.filter((c) => c.startsWith('write'))).toEqual([]);
    expect(s.queue.count('c1')).toBe(4);
  });

  it('reloads the open, clean tab of a reverted file', async () => {
    const s = two();
    const doc = s.open(A, false);
    expect(await s.queue.revert('c1', A, ['a1#0'])).toBeNull();
    expect(doc.reloads).toBe(1);
  });

  it('moves a created file to the Recycle Bin only while it holds what Claude wrote', async () => {
    const created: EditLike = {
      key: 'w',
      name: 'Write',
      input: { file_path: A, content: 'new\n' },
      turn: 0,
      result: {
        structured: { v: 1, kind: 'write', tool: 'Write', type: 'create', filePath: A, patch: [] } as never,
      },
    };
    const s = setup([created], { [A]: 'new\nand the user’s line\n' });
    expect(await s.queue.revert('c1', A, ['w#0'])).toBe('stale');
    expect(s.at(A)).toBeDefined();
    (s.at(A) as { text: string }).text = 'new\n';
    expect(await s.queue.revert('c1', A, ['w#0'])).toBeNull();
    expect(s.at(A)).toBeUndefined();
    expect(s.calls.filter((c) => !c.startsWith('open'))).toEqual([`trash c1 ${A}`]);
  });

  it('keeps the decisions, and reviewing clears the edited marks', async () => {
    const s = two();
    const chats = [{ ...s.chat, working: false, items: [], openCards: [] }] as unknown as ChatLike[];
    const marks = (q: ReviewQueue) => [...editedFiles(chats, (c, k) => q.hasPending(c, k)).keys()];
    expect(marks(s.queue)).toEqual([normPath(A), normPath(B)]);
    const file = s.queue.turns('c1')[0]?.files[0];
    s.queue.keep('c1', file?.changes ?? []);
    expect(marks(s.queue)).toEqual([normPath(B)]);
    expect(s.queue.pendingIn([s.chat], normPath(B)).map((p) => p.change.id)).toEqual(['b1#0', 'b2#0']);
    // Another run reads them back; unreadable storage only brings the changes back.
    expect(s.make().count('c1')).toBe(2);
    s.stored.set('monolith.review.c1', '{');
    expect(s.make().count('c1')).toBe(4);
    s.queue.keepAll('c1');
    expect(marks(s.queue)).toEqual([]);
    expect(s.calls).toEqual([]);
  });

  it('comments wait until one click takes them all; writing them reads and sends nothing', () => {
    const s = two();
    const at = { changeId: 'a1#0', path: A, line: 3, text: 'a line 3 (changed)' };
    s.queue.comment('c1', { ...at, row: 3, comment: 'why?' });
    s.queue.comment('c1', { ...at, row: 4, line: 4, comment: 'and this' });
    s.queue.comment('c1', { ...at, row: 3, comment: 'use a constant' });
    s.queue.comment('c1', { ...at, row: 4, line: 4, comment: '  ' });
    expect(s.queue.comments.get('c1')?.map((c) => c.comment)).toEqual(['use a constant']);
    expect(s.queue.takeComments('c1').map((c) => [c.line, c.comment])).toEqual([[3, 'use a constant']]);
    expect(s.queue.takeComments('c1')).toEqual([]);
    expect(s.calls).toEqual([]);
    expect(s.queue.count('c1')).toBe(4);
  });

  it('a new edit of a reviewed file waits again', () => {
    const s = two();
    s.queue.keepAll('c1');
    expect(s.queue.count('c1')).toBe(0);
    (s.chat as { edits: readonly EditLike[] }).edits = [...s.chat.edits, ...pair('n', A, 'a', 1)];
    expect(s.queue.count('c1')).toBe(2);
    expect(s.queue.hasPending('c1', normPath(A))).toBe(true);
    expect(s.queue.turns('c1').map((t) => t.turn)).toEqual([1, 0]);
  });
});
