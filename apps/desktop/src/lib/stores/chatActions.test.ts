// W3-08: the chat menu's and the sidebar rows' actions, each on the click (C4): archive,
// delete after the dialog, export, copy id, compact and recap as visible messages, the
// goal line's Clear, the queue's Send now, Edit and Remove (chat.md 2.11), and Branch (H12).

import { describe, expect, it, vi } from 'vitest';
import type { DraftAttachment } from '$lib/chat/composer';
import { UserItem } from '$lib/chat/timeline.svelte';
import type { SessionListItem } from '$lib/ipc/client';
import type { Runtime } from '$lib/runtime/ports';
import type { Result } from '$lib/runtime/types';
import { ChatActionsStore, type ChatActionsDeps } from './chatActions.svelte';
import type { NoticeAction } from './notices.svelte';
import { LiveSession, type BranchRequest } from './sessions.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const refused = (code: string): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message: `${code} message` },
});

function item(id = 's1', patch: Partial<SessionListItem['session']> = {}): SessionListItem {
  return {
    session: {
      id,
      providerId: 'claude',
      profileId: 'p',
      projectId: 'proj',
      worktreeId: null,
      vendorSessions: [
        { vendorSessionId: '0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e', transcriptPath: null, startedAt: 1 },
      ],
      title: 'Fix the build',
      status: { state: 'idle' },
      parentSessionId: null,
      createdAt: 1,
      archived: false,
      ...patch,
    },
    projectPath: 'C:\\src\\demo',
    profileLabel: 'Work',
    profileColor: '#4f9fd5',
    lastEventAt: 1,
    openInteractions: 0,
    runningSubagents: 0,
    interrupted: false,
  } as SessionListItem;
}

function setup(opts: { open?: string | null } = {}) {
  const chats = new Map([['s1', item()]]);
  const live = new LiveSession('s1', (run) => run());
  live.running = true;
  const sessions = {
    archive: vi.fn(async () => ok(null)),
    remove: vi.fn(async () => ok(null)),
    exportMarkdown: vi.fn(async (): Promise<Result<string | null>> =>
      ok('C:\\Users\\<user>\\Fix the build.md'),
    ),
    sendNow: vi.fn(async () => ok({ queued: false, held: false, reason: null, itemId: 'u9' })),
  };
  const rt = { available: true, sessions } as unknown as Runtime;
  const sent: string[] = [];
  const notices: [string, string, (() => void) | undefined][] = [];
  const left: [string, string | null][] = [];
  const opened: [string, string][] = [];
  let undo: NoticeAction | null = null;
  const deps: ChatActionsDeps = {
    rt: () => rt,
    chat: (id) => chats.get(id),
    patchChat: (id, patch) => {
      const c = chats.get(id);
      if (c) chats.set(id, { ...c, session: { ...c.session, archived: patch.archived } });
    },
    removeChat: (id) => void chats.delete(id),
    live: (id) => (id === 's1' ? live : undefined),
    forgetLive: vi.fn(),
    sendText: async (_id, text) => {
      sent.push(text);
      return true;
    },
    cancelQueued: vi.fn(async () => ok(null)),
    openChatId: () => (opts.open === undefined ? 's1' : opts.open),
    leave: (id, projectId) => void left.push([id, projectId]),
    openFolder: vi.fn(async () => true),
    copy: vi.fn(async () => true),
    notify: (kind, text, options) => {
      notices.push([kind, text, options?.action?.run]);
      undo = options?.action ?? null;
    },
    t: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
    branch: vi.fn(async (request: BranchRequest): Promise<Result<string> | null> => {
      request.onBranched?.('s9');
      return ok('s9');
    }),
    openChat: (id, projectId) => void opened.push([id, projectId]),
  };
  const store = new ChatActionsStore(deps);
  return { store, deps, sessions, chats, live, sent, notices, left, opened, action: () => undo };
}

describe('chat lifecycle actions (W3-08)', () => {
  it('archive and unarchive move the row once the runtime took it; the open chat leaves the window', async () => {
    const { store, sessions, chats, live, left } = setup();
    expect(await store.archive('s1', true)).toBe(true);
    expect(sessions.archive).toHaveBeenCalledWith('s1', true);
    expect(chats.get('s1')?.session.archived).toBe(true);
    expect(left).toEqual([['s1', 'proj']]);
    await store.archive('s1', false);
    expect(chats.get('s1')?.session.archived).toBe(false);
    // A refusal keeps the row and shows on the open chat.
    sessions.archive.mockResolvedValueOnce(refused('notFound') as never);
    expect(await store.archive('s1', true)).toBe(false);
    expect(chats.get('s1')?.session.archived).toBe(false);
    expect(live.actionError?.code).toBe('notFound');
    expect(left).toHaveLength(1);
  });

  it('a notice says that it was archived, and Undo brings it back', async () => {
    const { store, sessions, chats, live, notices, opened, action } = setup();
    live.title = 'Fix the‮ build';
    await store.archive('s1', true);
    expect(notices.map((n) => n.slice(0, 2))).toEqual([
      ['info', 'lifecycle.archivedNotice {"title":"Fix the build"}'],
    ]);
    expect(action()?.label).toBe('ui.undo');
    action()?.run();
    await vi.waitFor(() => expect(opened).toEqual([['s1', 'proj']]));
    expect(sessions.archive).toHaveBeenLastCalledWith('s1', false);
    expect(chats.get('s1')?.session.archived).toBe(false);
    expect(notices).toHaveLength(1);
  });

  it('Undo leaves the window as it is for a chat that was not on it, or that does not come back', async () => {
    const { store, sessions, chats, notices, opened, action } = setup({ open: 'other' });
    chats.set('s1', item('s1', { title: ' ' }));
    await store.archive('s1', true);
    expect(notices[0]?.[1]).toBe('lifecycle.archivedNotice {"title":"shell.tab.new"}');
    sessions.archive.mockResolvedValueOnce(refused('storage') as never);
    action()?.run();
    await vi.waitFor(() => expect(notices.at(-1)?.[0]).toBe('error'));
    expect(chats.get('s1')?.session.archived).toBe(true);
    await store.archive('s1', false);
    expect(opened).toEqual([]);
  });

  it('delete runs only from the dialog, then the chat leaves the list and its open view', async () => {
    const { store, sessions, chats, deps, notices, left } = setup();
    store.askDelete('s1');
    expect(sessions.remove).not.toHaveBeenCalled();
    expect(store.deleting).toMatchObject({ id: 's1', title: 'Fix the build', running: true, busy: false });
    store.cancelDelete();
    expect(store.deleting).toBeNull();
    expect(sessions.remove).not.toHaveBeenCalled();

    store.askDelete('s1');
    sessions.remove.mockResolvedValueOnce(refused('storage') as never);
    expect(await store.confirmDelete()).toBe(false);
    expect(store.deleting?.error?.code).toBe('storage');
    expect(chats.has('s1')).toBe(true);
    expect(await store.confirmDelete()).toBe(true);
    expect(store.deleting).toBeNull();
    expect(chats.has('s1')).toBe(false);
    expect(left).toEqual([['s1', 'proj']]);
    expect(deps.forgetLive).toHaveBeenCalledWith('s1');
    expect(notices.at(-1)?.[1]).toContain('lifecycle.deleted');
  });

  it('a chat that is not open leaves with its documents, and New chat stays where it is', async () => {
    const { store, left } = setup({ open: 'other' });
    await store.archive('s1', true);
    expect(left).toEqual([['s1', null]]);
    await store.archive('s1', false);
    expect(left).toHaveLength(1);
    store.askDelete('s1');
    await store.confirmDelete();
    expect(left).toEqual([
      ['s1', null],
      ['s1', null],
    ]);
  });

  it('export says where it wrote; a cancelled dialog says nothing', async () => {
    const { store, sessions, notices } = setup();
    expect(await store.exportMarkdown('s1')).toBe('C:\\Users\\<user>\\Fix the build.md');
    expect(notices.at(-1)?.[1]).toContain('Fix the build.md');
    sessions.exportMarkdown.mockResolvedValueOnce(ok(null));
    const before = notices.length;
    expect(await store.exportMarkdown('s1')).toBeNull();
    expect(notices.length).toBe(before);
  });

  it('copies the Claude Code session id; opens the folder', async () => {
    const { store, deps } = setup();
    expect(await store.copySessionId('s1')).toBe(true);
    expect(deps.copy).toHaveBeenCalledWith('0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e');
    await store.openFolder('s1');
    expect(deps.openFolder).toHaveBeenCalledWith(expect.objectContaining({ projectPath: 'C:\\src\\demo' }));
  });

  it('Compact sends exactly the dialog’s text; Recap and Clear send theirs; Cancel sends nothing', async () => {
    const { store, sent } = setup();
    store.askCompact('s1');
    store.cancelCompact();
    expect(sent).toEqual([]);
    store.askCompact('s1');
    store.editCompact('  keep the API notes  ');
    await store.confirmCompact();
    expect(sent).toEqual(['/compact keep the API notes']);
    expect(store.compacting).toBeNull();
    store.askCompact('s1');
    await store.confirmCompact();
    await store.recap('s1');
    await store.clearGoal('s1');
    expect(sent).toEqual(['/compact keep the API notes', '/compact', '/recap', '/goal clear']);
    // The menu's dispatcher opens the dialogs, it does not send.
    store.run('compact', 's1');
    store.run('delete', 's1');
    expect(store.compacting?.id).toBe('s1');
    expect(store.deleting?.id).toBe('s1');
    expect(sent.length).toBe(4);
  });

  const file = (id: string): DraftAttachment => ({
    id,
    name: `${id}.png`,
    mediaType: 'image/png',
    size: 3,
    dataBase64: 'AAA',
    url: 'data:image/png;base64,AAA',
  });

  it('Edit takes a queued message back before what the composer holds, with its files', async () => {
    const { store, deps, live } = setup();
    const queued = new UserItem('k1', 1, 'and then this', [], false);
    // Not confirmed by the runtime yet: nothing to take back.
    expect(await store.editQueued('s1', queued)).toBe(false);
    expect(deps.cancelQueued).not.toHaveBeenCalled();
    queued.itemId = 'u2';
    live.parts.view.files.set(queued, [file('shot')]);
    live.draft = 'my next thought';
    live.attachments = [file('mine')];
    expect(await store.editQueued('s1', queued)).toBe(true);
    expect(deps.cancelQueued).toHaveBeenCalledWith('s1', 'u2');
    // Nothing typed is lost (bug N3): the message first, a blank line, then the draft.
    expect(live.draft).toBe('and then this\n\nmy next thought');
    expect(live.attachments.map((a) => a.id)).toEqual(['shot', 'mine']);
    expect(live.parts.view.focus).toEqual({ caret: 'and then this'.length, n: 1 });
    expect(queued.withdrawing).toBeNull();
    // The CLI read it first: the refusal shows; nothing else changes.
    (deps.cancelQueued as ReturnType<typeof vi.fn>).mockResolvedValueOnce(refused('notQueued'));
    live.draft = 'kept';
    expect(await store.editQueued('s1', queued)).toBe(false);
    expect(live.actionError?.code).toBe('notQueued');
    expect(live.draft).toBe('kept');
  });

  it('Remove drops a queued message; Undo puts it into the composer', async () => {
    const { store, live, notices } = setup();
    const queued = new UserItem('k1', 1, 'never mind', [], false);
    queued.itemId = 'u3';
    live.parts.view.files.set(queued, [file('log')]);
    live.draft = 'other';
    expect(await store.removeQueued('s1', queued)).toBe(true);
    expect(live.draft).toBe('other');
    const [kind, text, undo] = notices.at(-1) ?? [];
    expect([kind, text]).toEqual(['info', 'queue.removed']);
    undo?.();
    expect(live.draft).toBe('never mind\n\nother');
    expect(live.attachments.map((a) => a.id)).toEqual(['log']);
  });

  it('Send now is one call with the bubble’s id', async () => {
    const { store, sessions } = setup();
    const queued = new UserItem('k1', 1, 'do this first', [], false);
    queued.itemId = 'u2';
    expect(await store.sendNow('s1', queued)).toBe(true);
    expect(sessions.sendNow).toHaveBeenCalledTimes(1);
    expect(sessions.sendNow).toHaveBeenCalledWith('s1', 'u2');
    // While one is on its way the bubble's buttons wait.
    queued.withdrawing = 'takeBack';
    expect(await store.sendNow('s1', queued)).toBe(false);
    expect(sessions.sendNow).toHaveBeenCalledTimes(1);
  });

  it('Branch runs on the click, with nothing sent, and opens the new chat (H12)', async () => {
    const { store, deps, opened } = setup();
    expect(await store.branch('s1', 'u-latest')).toBe(true);
    expect(deps.branch).toHaveBeenCalledTimes(1);
    expect(deps.branch).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: 's1',
        projectId: 'proj',
        worktreeId: null,
        fromItem: 'u-latest',
        text: '',
      }),
    );
    expect(opened).toEqual([['s9', 'proj']]);
    expect(store.branching.has('s1')).toBe(false);
  });

  it('a refused branch is a notice; the trust gate takes it over; an unknown chat does nothing', async () => {
    const { store, deps, notices } = setup();
    const branch = deps.branch as ReturnType<typeof vi.fn>;
    branch.mockResolvedValueOnce(refused('sourceBusy'));
    expect(await store.branch('s1')).toBe(false);
    expect(notices.at(-1)?.slice(0, 2)).toEqual(['error', 'branch.failed {"message":"sourceBusy message"}']);
    branch.mockResolvedValueOnce(null);
    expect(await store.branch('s1')).toBe(false);
    expect(await store.branch('nope')).toBe(false);
    expect(branch).toHaveBeenCalledTimes(2);
  });
});
