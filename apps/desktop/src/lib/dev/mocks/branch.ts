// DEV ONLY. Branch chat in the dev mocks: `session_branch` makes a new chat of the same
// account that continues the source (its first message on the same click comes as a normal
// send), from its latest message or from one of its answers (an earlier one resumes at that
// answer's transcript entry, as `branch.rs` `branch_point` does), and `session_lineage` / `session_lineage_events` read the parents' stored events up
// to each fork point. The `branched` flag seeds m7, a branch of m1 with an exchange of its own;
// `branch-busy` refuses every fork with `sourceBusy`.

import type { ForkOrigin_Serialize } from '$lib/ipc/bindings';
import type { LineageLink } from '$lib/runtime/types';
import { fail, ok, wait, type MockArea } from './registry';
import { Script } from './script';
import type { MockChat } from './sidebar';
import type { MockSession, MockWorld } from './world';

/** The source's latest user message (Branch from here names it). */
function latestPrompt(s: MockSession): string | null {
  for (let i = s.events.length - 1; i >= 0; i--) {
    const e = s.events[i];
    if (e?.kind.type === 'userPrompt') return e.itemId;
  }
  return null;
}

/**
 * Where a fork from an answer (`<messageId>:<blockIndex>`) starts: the whole conversation when
 * nothing of it follows that answer, else that answer's transcript entry and its event's seq; null
 * for what is no answer of the main conversation with an entry.
 */
function answerAt(s: MockSession, item: string): { seq: number; resumeAt?: string } | null {
  const at = s.events.findIndex((e) => {
    const p = e.payload as Record<string, unknown> | null;
    return (
      e.kind.type === 'agentText' &&
      `${String(p?.messageId)}:${String(p?.blockIndex)}` === item &&
      !p?.parentToolUseId &&
      !p?.apiError &&
      typeof p?.uuid === 'string'
    );
  });
  const found = s.events[at];
  if (!found) return null;
  // What moves the conversation on: the kept part ends before the first of them after the answer.
  const moves = (e: (typeof s.events)[number]) =>
    ['agentText', 'agentThinking', 'userPrompt', 'toolCallStarted', 'compactionStarted'].includes(
      e.kind.type === 'other' ? e.kind.value : e.kind.type,
    );
  const next = s.events.slice(at + 1).find(moves);
  if (!next) return { seq: s.seq };
  const kept = s.events.slice(at, s.events.indexOf(next)).at(-1) ?? found;
  return { seq: kept.seq, resumeAt: String((found.payload as Record<string, unknown>).uuid) };
}

function origin(
  world: MockWorld,
  source: MockChat,
  at: number,
  point: { seq: number; resumeAt?: string } | null = null,
): ForkOrigin_Serialize {
  return {
    parent: source.id,
    parentProfile: source.profileId,
    parentVendorSession: `00000000-0000-4000-8000-${source.id.padStart(12, '0').slice(-12)}`,
    forkPointSeq: point?.seq ?? world.session(source).seq,
    parentTitle: source.title,
    kind: 'branch',
    at,
    failed: false,
    ...(point?.resumeAt ? { resumeAt: point.resumeAt } : {}),
  };
}

/** The parents of `id`, oldest first, as the runtime walks them. */
function lineageOf(world: MockWorld, id: string): LineageLink[] {
  const out: LineageLink[] = [];
  let current = world.chats.find((c) => c.id === id);
  const seen = new Set([id]);
  while (current?.fork && out.length < 8 && !seen.has(current.fork.parent)) {
    const fork: ForkOrigin_Serialize = current.fork;
    seen.add(fork.parent);
    const parent = world.chats.find((c) => c.id === fork.parent);
    out.push({
      sessionId: fork.parent,
      title: parent?.title ?? fork.parentTitle,
      exists: parent !== undefined,
      archived: parent?.archived === true,
      upToSeq: fork.forkPointSeq,
      at: fork.at,
      kind: fork.kind,
    });
    // A hand-off names its source only.
    if (fork.kind === 'handOff') break;
    current = parent;
  }
  return out.reverse();
}

export const branch: MockArea = {
  flags: {
    branched: 'm7 is a branch of m1 with an exchange of its own (the lineage view, the sidebar glyph)',
    'branch-busy': 'every fork is refused: the chat is busy (sourceBusy)',
  },
  init: (world) => {
    if (!world.flags.has('branched')) return;
    const m1 = world.chats.find((c) => c.id === 'm1');
    if (!m1) return;
    world.chats.push({
      id: 'm7',
      projectId: m1.projectId,
      profileId: m1.profileId,
      title: m1.title,
      status: { state: 'exited' },
      minutesAgo: 1,
      fork: origin(world, m1, world.now - 90_000),
    });
  },
  seed: (world) => {
    const m7 = world.chats.find((c) => c.id === 'm7');
    if (!m7?.fork) return;
    // The fork point is m1's history as seeded by the areas before this one.
    m7.fork = { ...m7.fork, forkPointSeq: world.session(world.chat('m1')).seq };
    const s = world.session(m7);
    s.record(
      new Script('m7')
        .status('idle', 0)
        .user('Try the other approach: keep the PTY host, but move the resize into the view.')
        .text('Done in the branch: the view owns the resize now, the host only reports the size.')
        .turn(18_000, 700, 320, 21_000, 0.06)
        .add('processExited', { exitCode: 0, stopRequested: true }, 4000)
        .status('exited'),
    );
  },
  runtime: (world) => ({
    sessions: {
      branch: async (sessionId, fromItem, onEvents) => {
        await wait(250);
        const source = world.chats.find((c) => c.id === sessionId);
        if (!source) return fail('notFound', 'No such chat.', 'notFound');
        const s = world.session(source);
        if (world.flags.has('branch-busy') || s.state === 'working' || s.state === 'needsYou')
          return fail(
            'sourceBusy',
            'the chat is busy (a turn, an open request or a launch); fork it when it has finished',
          );
        const point = fromItem !== null && fromItem !== latestPrompt(s) ? answerAt(s, fromItem) : null;
        if (fromItem !== null && fromItem !== latestPrompt(s) && point === null)
          return fail('branchPointUnavailable', 'a fork starts from the latest message or an answer');
        const refused = world.gate(source.worktreeId ?? source.projectId);
        if (refused) return refused;
        const chat: MockChat = {
          id: `mb${world.nextId()}`,
          projectId: source.projectId,
          profileId: source.profileId,
          title: source.title,
          status: { state: 'starting' },
          minutesAgo: 0,
          ...(source.worktreeId ? { worktreeId: source.worktreeId } : {}),
          fork: origin(world, source, Date.now(), point),
        };
        world.chats = [chat, ...world.chats];
        const b = world.session(chat);
        b.options = {
          ...s.options,
          permissionMode:
            s.options.permissionMode === 'bypassPermissions' ? 'default' : s.options.permissionMode,
        };
        b.handlers.push(onEvents);
        b.boot();
        // The launch's handshake only: idle until the user sends.
        setTimeout(() => {
          if (b.state === 'starting') b.emit('statusChanged', { state: 'idle' });
        }, 400);
        return ok({ sessionId: chat.id });
      },
      lineage: async (sessionId) => {
        await wait(60);
        return ok(lineageOf(world, sessionId));
      },
      lineageEvents: async (sessionId, parentId, afterSeq) => {
        await wait(80);
        const link = lineageOf(world, sessionId).find((l) => l.sessionId === parentId);
        if (!link) return fail('invalidValue', 'not in this chat’s history', 'invalidValue');
        const events = (world.sessions.get(parentId)?.events ?? []).filter(
          (e) => e.seq > afterSeq && e.seq <= link.upToSeq,
        );
        return ok({ events, more: false });
      },
    },
  }),
};
