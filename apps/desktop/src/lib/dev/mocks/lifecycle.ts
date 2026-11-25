// DEV ONLY. The chat lifecycle in the dev mocks (chat.md 2.3, 2.15): Archive (asking first while
// work runs) and Unarchive, the archive pass and its Undo, Delete, Export as Markdown with "Show in
// Explorer", and the queued bubble's Take back (W2-10's cancel) and Send now. The flags seed what
// the screenshots show: archived chats, an archive pass, a goal set, a message queued behind a
// running turn.

import type { Value } from '$lib/ipc/client';
import type { ChatSendResult } from '$lib/runtime/types';
import { fail, later, ok, wait, type MockArea } from './registry';
import { Script } from './script';
import type { MockSession, MockWorld } from './world';

/** The queued `userPrompt` of `itemId` that has not been withdrawn yet. */
function queuedPrompt(s: MockSession, itemId: string): Value | null {
  const prompt = s.events.find(
    (e) =>
      e.itemId === itemId &&
      e.kind.type === 'userPrompt' &&
      (e.payload as Record<string, Value>).queued === true,
  );
  if (!prompt) return null;
  const gone = s.events.some((e) => {
    if (e.kind.type !== 'other' || e.kind.value !== 'messagesCancelled') return false;
    const ids = (e.payload as Record<string, Value>).itemIds;
    return Array.isArray(ids) && ids.includes(itemId);
  });
  return gone ? null : prompt.payload;
}

/** m1 works on a slow reply with one message queued behind it. */
function queueOne(s: MockSession): void {
  s.emit(
    'userPrompt',
    { text: 'Move the status-line parsing into its own function.', attachments: [], queued: false },
    { itemId: 'm1-q-run' },
  );
  s.emit('statusChanged', { state: 'working' });
  const slow = new Script('m1-q').thinkingLive('Reading the handler first, then the parser.', 120_000, 6_000);
  s.play(slow);
  later(400, () =>
    s.emit(
      'userPrompt',
      { text: 'Also keep the old function as a thin wrapper for now.', attachments: [], queued: true },
      { itemId: 'm1-q-wait' },
    ),
  );
}

export const lifecycle: MockArea = {
  flags: {
    archived: 'm3 and m4 are archived (opened, the bar says so and offers Unarchive)',
    'archive-pass': 'a second after the start a pass archives m4 and m5, the first one: its notice and Undo',
    goal: 'm1’s history ends with a typed /goal (the goal chip)',
    queued: 'm1 works on a slow turn with one message queued behind it (Take back, Send now)',
  },
  init: (world) => {
    if (world.flags.has('archived'))
      for (const chat of world.chats) if (chat.id === 'm3' || chat.id === 'm4') chat.archived = true;
  },
  seed: (world) => {
    if (!world.flags.has('goal')) return;
    const m1 = world.session(world.chat('m1'));
    const s = new Script('m1-goal');
    s.user('/goal all tests in crates/monolith-pty pass and clippy is clean');
    s.status('working');
    s.text('Goal set. Running the PTY tests first, then clippy.');
    s.turn(9_800, 600, 210, 30_000, 0.05);
    s.status('idle');
    m1.record(s);
  },
  afterAttach: (world, s) => {
    if (world.flags.has('queued') && s.chat.id === 'm1' && s.handlers.length === 1) queueOne(s);
  },
  runtime: (world: MockWorld) => ({
    sessions: {
      archive: async (sessionId, archived, stop) => {
        await wait(120);
        const chat = world.chats.find((c) => c.id === sessionId);
        if (!chat) return fail('notFound', 'No such chat.', 'notFound');
        const s = world.sessions.get(sessionId);
        if (archived && s) {
          const busy = s.running && (s.state === 'working' || s.state === 'needsYou');
          if ((busy || s.terminal) && !stop) return fail('chatWorking', 'work runs in this chat: turn');
          if (s.running) s.exit(0, true);
          if (s.terminal) world.endTerminal?.(sessionId);
        }
        chat.archived = archived;
        return ok(null);
      },
      unarchive: async (sessionIds) => {
        await wait(120);
        for (const chat of world.chats) if (sessionIds.includes(chat.id)) chat.archived = false;
        return ok(null);
      },
      keep: async () => ok(null),
      onArchived: (handler) => {
        if (!world.flags.has('archive-pass')) return () => {};
        const timer = later(1000, () => {
          const ids = world.chats.filter((c) => c.id === 'm4' || c.id === 'm5').map((c) => c.id);
          for (const chat of world.chats) if (ids.includes(chat.id)) chat.archived = true;
          handler({ ids, first: true });
        });
        return () => clearTimeout(timer);
      },
      remove: async (sessionId) => {
        await wait(400);
        const s = world.sessions.get(sessionId);
        if (s?.running) s.exit(0, true);
        world.chats = world.chats.filter((c) => c.id !== sessionId);
        world.sessions.delete(sessionId);
        return ok(null);
      },
      exportMarkdown: async (sessionId) => {
        await wait(300);
        const chat = world.chats.find((c) => c.id === sessionId);
        if (!chat) return fail('notFound', 'No such chat.', 'notFound');
        return ok(`C:\\Users\\<user>\\Documents\\${chat.title.replace(/[<>:"/\\|?*]/gu, '-')}.md`);
      },
      exportShow: async (path) =>
        path.endsWith('.md') ? ok(null) : fail('notExported', 'only a file an export wrote can be shown'),
      // Take back (W2-10's cancel): the bubble goes after the receipt.
      cancelQueued: async (sessionId, itemId) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running || !queuedPrompt(s, itemId))
          return fail('notQueued', 'that message is not waiting any more');
        await wait(250);
        s.emit('messagesCancelled', { itemIds: [itemId], reason: 'takenBack' });
        return ok(null);
      },
      sendNow: async (sessionId, itemId) => {
        const s = world.sessions.get(sessionId);
        const prompt = s ? queuedPrompt(s, itemId) : null;
        if (!s?.running || !prompt) return fail('notQueued', 'that message is not waiting any more');
        await wait(250);
        const text = String((prompt as Record<string, Value>).text ?? '');
        const next = `${sessionId}-now-${world.nextId()}`;
        s.emit('messagesCancelled', { itemIds: [itemId], reason: 'sendNow' });
        s.emit('userPrompt', { text, attachments: [], queued: false, priority: 'now' }, { itemId: next });
        return ok<ChatSendResult>({ queued: false, held: false, reason: null, itemId: next });
      },
    },
  }),
};
