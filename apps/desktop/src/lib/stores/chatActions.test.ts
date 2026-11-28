// What a chat does on the user's click: Branch at
// once, Archive with Undo (asking first while work runs; only the user archives a chat), Unarchive,
// Export with Show in Explorer, Delete after its dialog; Compact and the goal's Clear, and the
// queue's Edit, Remove and Send now.

import { describe, expect, it, vi } from 'vitest';
import type { DraftAttachment } from '$lib/chat/composer';
import { chatName } from '$lib/chats';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { UserItem } from '$lib/chat/timeline.svelte';
import type { SessionListItem } from '$lib/ipc/client';
import type { Runtime } from '$lib/runtime/ports';
import type { Result } from '$lib/runtime/types';
import { ChatActionsStore, type ChatActionsDeps } from './chatActions.svelte';
import type { NoticeOptions } from './notices.svelte';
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

interface Notice {
  kind: string;
  text: string;
  options: NoticeOptions | undefined;
}

function setup(opts: { open?: string | null } = {}) {
  const chats = new Map([['s1', item()]]);
  const live = new LiveSession('s1', (run) => run());
  live.running = true;
  live.state = 'idle';
  const sessions = {
    archive: vi.fn<(id: string, archived: boolean, stop: boolean) => Promise<Result<null>>>(async () =>
      ok(null),
    ),
    remove: vi.fn(async (): Promise<Result<null>> => ok(null)),
    exportMarkdown: vi.fn(async (): Promise<Result<string | null>> =>
      ok('C:\\Users\\<user>\\Fix the build.md'),
    ),
    exportShow: vi.fn(async (): Promise<Result<null>> => ok(null)),
    sendNow: vi.fn(async () => ok({ queued: false, held: false, reason: null, itemId: 'u9' })),
  };
  const rt = { available: true, sessions } as unknown as Runtime;
  const sent: string[] = [];
  const notices: Notice[] = [];
  const dismissed: number[] = [];
  const left: [string, string | null][] = [];
  const opened: [string, string][] = [];
  const t = (key: MessageKey, params?: Params) => (params ? `${key} ${JSON.stringify(params)}` : key);
  const deps: ChatActionsDeps = {
    rt: () => rt,
    chat: (id) => chats.get(id),
    // As the app names a chat: its live title first, a fork as one.
    title: (id) => {
      const c = chats.get(id);
      const raw = (x: SessionListItem) => (x.session.id === 's1' ? live.title : null) ?? x.session.title;
      return c ? chatName(c, [...chats.values()], raw, t) : '';
    },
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
    notify: (kind, text, options) => notices.push({ kind, text, options }),
    dismissNotice: (n) => void dismissed.push(n),
    t,
    branch: vi.fn(async (request: BranchRequest): Promise<Result<string> | null> => {
      request.onBranched?.('s9');
      return ok('s9');
    }),
    openChat: (id, projectId) => void opened.push([id, projectId]),
  };
  const store = new ChatActionsStore(deps);
  return { store, deps, sessions, chats, live, sent, notices, dismissed, left, opened };
}

/** A turn runs in the chat. */
function working(live: LiveSession): void {
  live.state = 'working';
}

describe('Branch', () => {
  it('runs on the click, without a message, and opens the new chat', async () => {
    const { store, deps, opened } = setup();
    expect(await store.branch('s1')).toBe(true);
    expect(deps.branch).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: 's1',
        projectId: 'proj',
        worktreeId: null,
        fromItem: null,
        text: '',
      }),
    );
    expect(opened).toEqual([['s9', 'proj']]);
    expect(store.branchingId).toBeNull();
    // Branch from here names the message.
    await store.branch('s1', 'u7');
    expect(deps.branch).toHaveBeenLastCalledWith(expect.objectContaining({ fromItem: 'u7' }));
  });

  it('shows its spinner while it runs, one at a time', async () => {
    const { store, deps } = setup();
    let finish: (r: Result<string>) => void = () => {};
    vi.mocked(deps.branch).mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const first = store.branch('s1');
    expect(store.branchingId).toBe('s1');
    expect(await store.branch('s1')).toBe(false);
    finish(ok('s9'));
    expect(await first).toBe(true);
    expect(store.branchingId).toBeNull();
  });

  it('a refusal shows in the open chat; the trust gate takes a branch over; an unknown chat does nothing', async () => {
    const { store, deps, live, opened } = setup();
    vi.mocked(deps.branch).mockResolvedValueOnce(refused('sourceBusy'));
    expect(await store.branch('s1')).toBe(false);
    expect(live.actionError?.code).toBe('sourceBusy');
    vi.mocked(deps.branch).mockResolvedValueOnce(null);
    expect(await store.branch('s1')).toBe(false);
    expect(opened).toEqual([]);
    expect(await store.branch('nope')).toBe(false);
    expect(deps.branch).toHaveBeenCalledTimes(2);
  });
});

describe('Archive', () => {
  it('runs at once, the chat leaves the window, and Undo opens it again', async () => {
    const { store, sessions, chats, left, notices, opened } = setup();
    expect(await store.archive('s1')).toBe(true);
    expect(sessions.archive).toHaveBeenCalledWith('s1', true, false);
    expect(chats.get('s1')?.session.archived).toBe(true);
    expect(left).toEqual([['s1', 'proj']]);
    const notice = notices.at(-1);
    expect(notice?.text).toBe('lifecycle.archived {"title":"Fix the build"}');
    notice?.options?.action?.run();
    await vi.waitFor(() => expect(opened).toEqual([['s1', 'proj']]));
    expect(sessions.archive).toHaveBeenLastCalledWith('s1', false, false);
    expect(chats.get('s1')?.session.archived).toBe(false);
  });

  it('asks before it stops work: the turn and the background tasks', async () => {
    const { store, live, sessions } = setup();
    working(live);
    live.parts.activity.put({
      taskId: 't1',
      kind: 'agent',
      status: 'running',
      background: true,
      ambient: false,
      title: 'Check resize callers',
    } as never);
    expect(await store.archive('s1')).toBe(false);
    expect(sessions.archive).not.toHaveBeenCalled();
    expect(store.asking?.work).toEqual([
      { key: 'turn', kind: 'turn', title: null },
      { key: 'task:t1', kind: 'agent', title: 'Check resize callers' },
    ]);
    expect(await store.confirmAsking()).toBe(true);
    expect(sessions.archive).toHaveBeenCalledWith('s1', true, true);
    expect(store.asking).toBeNull();
  });

  it('work the core found asks, never with an empty list; a refusal keeps the chat', async () => {
    const { store, sessions, chats, live, left } = setup();
    // The window knew of nothing (a schedule the CLI's answer did not say): one row says work runs.
    sessions.archive.mockResolvedValueOnce(refused('chatWorking'));
    expect(await store.archive('s1')).toBe(false);
    expect(store.asking).toMatchObject({ id: 's1', work: [{ key: 'other', kind: 'other' }] });
    expect(chats.get('s1')?.session.archived).toBe(false);
    store.cancelAsking();
    sessions.archive.mockResolvedValueOnce(refused('notFound'));
    expect(await store.archive('s1')).toBe(false);
    expect(live.actionError?.code).toBe('notFound');
    expect(left).toEqual([]);
    // What it learnt meanwhile is listed: a wakeup that came with the turn's end.
    sessions.archive.mockImplementationOnce(async () => {
      live.parts.activity.schedule = [
        {
          id: 'j1',
          source: 'wakeup',
          toolUseId: null,
          humanSchedule: null,
          recurring: false,
          nextFireAt: 9_000,
          expiresAt: null,
        },
      ];
      return refused('chatWorking');
    });
    expect(await store.archive('s1')).toBe(false);
    expect(store.asking?.work).toEqual([{ key: 'job:j1', kind: 'schedule', title: null, at: 9_000 }]);
    expect(await store.confirmAsking()).toBe(true);
    expect(sessions.archive).toHaveBeenLastCalledWith('s1', true, true);
    expect(chats.get('s1')?.session.archived).toBe(true);
  });

  it('a chat that is not open leaves with its documents, and New chat stays where it is', async () => {
    const { store, left } = setup({ open: 'other' });
    await store.archive('s1');
    expect(left).toEqual([['s1', null]]);
  });

  it('Unarchive brings it back without opening it', async () => {
    const { store, chats, opened, sessions } = setup();
    chats.set('s1', item('s1', { archived: true }));
    expect(await store.unarchive('s1')).toBe(true);
    expect(sessions.archive).toHaveBeenCalledWith('s1', false, false);
    expect(chats.get('s1')?.session.archived).toBe(false);
    expect(opened).toEqual([]);
  });

  it('the notice names the chat as plain text, an untitled one as New chat, with Undo', async () => {
    const { store, live, notices } = setup();
    live.title = 'Fix the‮ build';
    await store.archive('s1');
    expect(notices.at(-1)?.text).toBe('lifecycle.archived {"title":"Fix the build"}');
    expect(notices.at(-1)?.options?.action?.label).toBe('ui.undo');
    const other = setup({ open: 'other' });
    other.live.title = '';
    other.chats.set('s1', item('s1', { title: ' ' }));
    await other.store.archive('s1');
    expect(other.notices.at(-1)?.text).toBe('lifecycle.archived {"title":"shell.tab.new"}');
  });

  it('a fork that kept its parent’s title is named as its row names it, in the notice and the dialog', async () => {
    const { store, chats, notices } = setup({ open: 'other' });
    const fork = {
      parent: 's1',
      parentProfile: 'p',
      parentVendorSession: '0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e',
      forkPointSeq: 1,
      parentTitle: 'Fix the build',
      kind: 'branch' as const,
      at: 2,
      failed: false,
    };
    chats.set('s2', item('s2', { fork, parentSessionId: 's1', createdAt: 2 }));
    const named = 'shell.chat.fork {"title":"Fix the build"}';
    await store.archive('s2');
    expect(notices.at(-1)?.text).toBe(`lifecycle.archived ${JSON.stringify({ title: named })}`);
    store.askDelete('s2');
    expect(store.deleting).toMatchObject({ id: 's2', title: named });
    expect(await store.confirmDelete()).toBe(true);
    expect(notices.at(-1)?.text).toBe(`lifecycle.deleted ${JSON.stringify({ title: named })}`);
  });

  it('an Undo that fails keeps the chat archived and says why', async () => {
    const { store, sessions, chats, notices, opened } = setup({ open: 'other' });
    await store.archive('s1');
    sessions.archive.mockResolvedValueOnce(refused('storage'));
    notices.at(-1)?.options?.action?.run();
    await vi.waitFor(() => expect(notices.at(-1)?.kind).toBe('error'));
    expect(chats.get('s1')?.session.archived).toBe(true);
    expect(opened).toEqual([]);
  });
});

describe('Export and Delete', () => {
  it('export says it is done and offers Show in Explorer; a cancelled dialog says nothing', async () => {
    const { store, sessions, notices } = setup();
    expect(await store.exportMarkdown('s1')).toBe('C:\\Users\\<user>\\Fix the build.md');
    const notice = notices.at(-1);
    expect(notice?.text).toBe('lifecycle.exported');
    expect(notice?.options?.action?.label).toBe('lifecycle.showInExplorer');
    notice?.options?.action?.run();
    await vi.waitFor(() =>
      expect(sessions.exportShow).toHaveBeenCalledWith('C:\\Users\\<user>\\Fix the build.md'),
    );
    sessions.exportMarkdown.mockResolvedValueOnce(ok(null));
    expect(await store.exportMarkdown('s1')).toBeNull();
    expect(notices).toHaveLength(1);
  });

  it('delete runs only from the dialog, then the chat leaves the list and its open view', async () => {
    const { store, sessions, chats, deps, notices, left } = setup();
    store.askDelete('s1');
    expect(sessions.remove).not.toHaveBeenCalled();
    expect(store.deleting).toMatchObject({ id: 's1', title: 'Fix the build', busy: false });
    store.cancelDelete();
    expect(store.deleting).toBeNull();

    store.askDelete('s1');
    sessions.remove.mockResolvedValueOnce(refused('storage'));
    expect(await store.confirmDelete()).toBe(false);
    expect(store.deleting?.error?.code).toBe('storage');
    expect(chats.has('s1')).toBe(true);
    expect(await store.confirmDelete()).toBe(true);
    expect(store.deleting).toBeNull();
    expect(chats.has('s1')).toBe(false);
    expect(left).toEqual([['s1', 'proj']]);
    expect(deps.forgetLive).toHaveBeenCalledWith('s1');
    expect(notices.at(-1)?.text).toContain('lifecycle.deleted');
  });

  it('the "Archived" notice goes when its chat comes back or is deleted: its Undo has nothing left', async () => {
    const { store, notices, dismissed } = setup();
    await store.archive('s1');
    const first = notices.length;
    await store.unarchive('s1');
    expect(dismissed).toEqual([first]);
    await store.archive('s1');
    const second = notices.length;
    store.askDelete('s1');
    expect(await store.confirmDelete()).toBe(true);
    expect(dismissed).toEqual([first, second]);
  });
});

describe('Compact, the goal and the queue', () => {
  it('Compact sends exactly the dialog’s text; Clear sends its; Cancel sends nothing', async () => {
    const { store, sent } = setup();
    store.askCompact('s1');
    store.editCompact('keep the API notes');
    store.cancelCompact();
    expect(sent).toEqual([]);
    store.askCompact('s1');
    store.editCompact('  keep the API notes ');
    expect(await store.confirmCompact()).toBe(true);
    expect(await store.clearGoal('s1')).toBe(true);
    expect(sent).toEqual(['/compact keep the API notes', '/goal clear']);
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
    // Nothing typed is lost: the message first, a blank line, then the draft.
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
    const notice = notices.at(-1);
    expect([notice?.kind, notice?.text]).toEqual(['info', 'queue.removed']);
    expect(notice?.options?.action?.label).toBe('queue.undo');
    notice?.options?.action?.run();
    expect(live.draft).toBe('never mind\n\nother');
    expect(live.attachments.map((a) => a.id)).toEqual(['log']);
  });

  it('Send now is one call with the bubble’s id', async () => {
    const { store, sessions } = setup();
    const queued = new UserItem('k2', 1, 'now', [], false);
    queued.itemId = 'u6';
    expect(await store.sendNow('s1', queued)).toBe(true);
    expect(sessions.sendNow).toHaveBeenCalledTimes(1);
    expect(sessions.sendNow).toHaveBeenCalledWith('s1', 'u6');
    // While one is on its way the bubble's buttons wait.
    queued.withdrawing = 'takeBack';
    expect(await store.sendNow('s1', queued)).toBe(false);
    expect(sessions.sendNow).toHaveBeenCalledTimes(1);
  });
});
