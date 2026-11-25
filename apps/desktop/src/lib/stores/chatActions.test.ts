// What a chat does on the user's click (docs/design/redesign/chat.md 2.3, 2.14, 2.15): Branch at
// once, Open in terminal (asking first while work runs), Archive with Undo (asking first while work
// runs), Unarchive, the archive pass's notice, Export with Show in Explorer, Delete after its
// dialog; Compact, the goal's Clear and the queue's Take back and Send now as before (C4).

import { describe, expect, it, vi } from 'vitest';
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
  let onArchived: ((archived: { ids: string[]; first: boolean }) => void) | null = null;
  const sessions = {
    archive: vi.fn<(id: string, archived: boolean, stop: boolean) => Promise<Result<null>>>(async () =>
      ok(null),
    ),
    unarchive: vi.fn(async (): Promise<Result<null>> => ok(null)),
    keep: vi.fn(async (): Promise<Result<null>> => ok(null)),
    onArchived: vi.fn((handler: (archived: { ids: string[]; first: boolean }) => void) => {
      onArchived = handler;
      return () => (onArchived = null);
    }),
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
  const left: [string, string | null][] = [];
  const opened: [string, string][] = [];
  const terminals: [string, boolean, string][] = [];
  const deps: ChatActionsDeps = {
    rt: () => rt,
    chat: (id) => chats.get(id),
    patchChat: (id, patch) => {
      const c = chats.get(id);
      if (c) chats.set(id, { ...c, session: { ...c.session, archived: patch.archived } });
    },
    removeChat: (id) => void chats.delete(id),
    reloadChats: vi.fn(async () => {}),
    live: (id) => (id === 's1' ? live : undefined),
    forgetLive: vi.fn(),
    sendText: async (_id, text) => {
      sent.push(text);
      return true;
    },
    cancelQueued: vi.fn(async () => ok(null)),
    openChatId: () => (opts.open === undefined ? 's1' : opts.open),
    leave: (id, projectId) => void left.push([id, projectId]),
    notify: (kind, text, options) => void notices.push({ kind, text, options }),
    t: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
    branch: vi.fn(async (request: BranchRequest): Promise<Result<string> | null> => {
      request.onBranched?.('s9');
      return ok('s9');
    }),
    openChat: (id, projectId) => void opened.push([id, projectId]),
    openTerminal: vi.fn(async (id: string, stopFirst: boolean, label: string): Promise<Result<null>> => {
      terminals.push([id, stopFirst, label]);
      return ok(null);
    }),
    showTerminal: vi.fn(async () => false),
    archiveAfterDays: () => 30,
  };
  const store = new ChatActionsStore(deps);
  const pass = (ids: string[], first: boolean) => onArchived?.({ ids, first });
  return { store, deps, sessions, chats, live, sent, notices, left, opened, terminals, pass };
}

/** A turn runs in the chat. */
function working(live: LiveSession): void {
  live.state = 'working';
}

describe('Branch (chat.md 2.3)', () => {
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

  it('a refusal shows in the open chat; the trust gate takes a branch over', async () => {
    const { store, deps, live, opened } = setup();
    vi.mocked(deps.branch).mockResolvedValueOnce(refused('sourceBusy'));
    expect(await store.branch('s1')).toBe(false);
    expect(live.actionError?.code).toBe('sourceBusy');
    vi.mocked(deps.branch).mockResolvedValueOnce(null);
    expect(await store.branch('s1')).toBe(false);
    expect(opened).toEqual([]);
  });
});

describe('Open in terminal (chat.md 2.14)', () => {
  it('opens at once when nothing runs, named after the chat', async () => {
    const { store, terminals } = setup();
    expect(await store.openTerminal('s1')).toBe(true);
    expect(terminals).toEqual([
      ['s1', false, 'lifecycle.terminal.tab {"agent":"line.agent","title":"Fix the build"}'],
    ]);
    expect(store.asking).toBeNull();
  });

  it('shows the tab that runs already', async () => {
    const { store, deps, terminals } = setup();
    vi.mocked(deps.showTerminal).mockResolvedValueOnce(true);
    expect(await store.openTerminal('s1')).toBe(true);
    expect(terminals).toEqual([]);
  });

  it('asks before it stops a turn, and stops only with the answer', async () => {
    const { store, live, terminals } = setup();
    working(live);
    expect(await store.openTerminal('s1')).toBe(false);
    expect(store.asking).toMatchObject({ action: 'terminal', id: 's1', work: [{ kind: 'turn' }] });
    expect(terminals).toEqual([]);
    store.cancelAsking();
    expect(store.asking).toBeNull();
    expect(terminals).toEqual([]);
    await store.openTerminal('s1');
    expect(await store.confirmAsking()).toBe(true);
    expect(terminals.map(([, stop]) => stop)).toEqual([true]);
    expect(store.asking).toBeNull();
  });

  it('work the core found asks, and a refusal stays in the question or shows in the chat', async () => {
    const { store, deps, live } = setup();
    vi.mocked(deps.openTerminal).mockResolvedValueOnce(refused('chatWorking'));
    expect(await store.openTerminal('s1')).toBe(false);
    expect(store.asking?.action).toBe('terminal');
    vi.mocked(deps.openTerminal).mockResolvedValueOnce(refused('cliMissing'));
    expect(await store.confirmAsking()).toBe(false);
    expect(store.asking?.error?.code).toBe('cliMissing');
    store.cancelAsking();
    vi.mocked(deps.openTerminal).mockResolvedValueOnce(refused('notSignedIn'));
    await store.openTerminal('s1');
    expect(live.actionError?.code).toBe('notSignedIn');
  });
});

describe('Archive (chat.md 2.15)', () => {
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

  it('asks before it stops work: the turn, the background tasks, the terminal', async () => {
    const { store, live, sessions } = setup();
    working(live);
    live.timeline.terminal = 5;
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
    expect(store.asking?.work.map((w) => [w.kind, w.title])).toEqual([
      ['turn', null],
      ['agent', 'Check resize callers'],
      ['terminal', null],
    ]);
    expect(await store.confirmAsking()).toBe(true);
    expect(sessions.archive).toHaveBeenCalledWith('s1', true, true);
    expect(store.asking).toBeNull();
  });

  it('work the core found asks; a refusal keeps the chat', async () => {
    const { store, sessions, chats, live, left } = setup();
    sessions.archive.mockResolvedValueOnce(refused('chatWorking'));
    expect(await store.archive('s1')).toBe(false);
    expect(store.asking?.action).toBe('archive');
    expect(chats.get('s1')?.session.archived).toBe(false);
    store.cancelAsking();
    sessions.archive.mockResolvedValueOnce(refused('notFound'));
    expect(await store.archive('s1')).toBe(false);
    expect(live.actionError?.code).toBe('notFound');
    expect(left).toEqual([]);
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

  it('the first pass says how many it archived, with Undo; the list follows every pass', async () => {
    const { store, deps, sessions, notices, pass } = setup();
    store.listen();
    store.listen();
    expect(sessions.onArchived).toHaveBeenCalledTimes(1);
    pass(['s2', 's3'], true);
    expect(deps.reloadChats).toHaveBeenCalledTimes(1);
    const notice = notices.at(-1);
    expect(notice?.text).toBe('lifecycle.autoArchived {"count":2,"days":30}');
    expect(notice?.options?.sticky).toBe(true);
    notice?.options?.action?.run();
    await vi.waitFor(() => expect(sessions.unarchive).toHaveBeenCalledWith(['s2', 's3']));
    pass(['s4'], false);
    expect(notices).toHaveLength(1);
    store.stop();
    pass(['s5'], true);
    expect(notices).toHaveLength(1);
  });

  it('keeps the strip’s chats from the passes', () => {
    const { store, sessions } = setup();
    store.keep(['s1', 's2']);
    expect(sessions.keep).toHaveBeenCalledWith(['s1', 's2']);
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
});

describe('Compact, the goal and the queue (C4)', () => {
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

  it('Take back goes through W2-10’s cancel and returns the text to an empty box', async () => {
    const { store, deps, live } = setup();
    const queued = new UserItem('k1', 1, 'later please', [], false);
    queued.itemId = 'u5';
    expect(await store.takeBack('s1', queued)).toBe(true);
    expect(deps.cancelQueued).toHaveBeenCalledWith('s1', 'u5');
    expect(live.draft).toBe('later please');
    live.draft = 'mine';
    await store.takeBack('s1', queued);
    expect(live.draft).toBe('mine');
  });

  it('Send now is one call with the bubble’s id', async () => {
    const { store, sessions } = setup();
    const queued = new UserItem('k2', 1, 'now', [], false);
    queued.itemId = 'u6';
    expect(await store.sendNow('s1', queued)).toBe(true);
    expect(sessions.sendNow).toHaveBeenCalledWith('s1', 'u6');
  });
});
