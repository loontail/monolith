// DEV ONLY. Continue in another account and the hand-off in the dev mocks: the preview with its lines, the move in place with its event, Undo, the
// summary of a chat, and the organization gate's switches. With `ref`, Claude Work's chats may go on
// in the other two accounts (the picture's dialog); `cont-off` has them off. As in the core, a
// continue from a chat whose move is pending starts where that move came from (its gate, its lines),
// taking it back first; back there it is the undo alone.

import { obj, str } from '$lib/chat/events/read';
import type { AccountMove_Serialize } from '$lib/ipc/bindings';
import type { ContinueWarning, ProfileView } from '$lib/runtime/types';
import { ACCOUNT, CHAT } from './reference';
import { fail, ok, wait, type MockArea } from './registry';
import { Script } from './script';
import type { MockChat } from './sidebar';
import type { MockSession, MockWorld } from './world';

const said = (s: MockSession): boolean => s.events.some((e) => e.kind.type === 'userPrompt');

const isMove = (e: MockSession['events'][number]) =>
  e.kind.type === 'other' && e.kind.value === 'accountMoved';

/** A pending move of a mock chat, as the core keeps it on the row. */
function moveOf(from: ProfileView, to: ProfileView, seq: number, fresh: boolean): AccountMove_Serialize {
  return {
    from: from.profile.id,
    to: to.profile.id,
    fromName: from.profile.label,
    toName: to.profile.label,
    at: Date.now(),
    seq,
    // Placeholders, not real conversation ids.
    sourceVendorSession: fresh ? null : '00000000-0000-4000-8000-00000000c0de',
    vendorSession: '00000000-0000-4000-8000-00000000f00d',
    fromIdentity: null,
    state: 'pending',
    refsBefore: 1,
  };
}

/** The chat's pending move that a continue takes back first: no message followed, its source is there. */
function pendingOf(world: MockWorld, chat: MockChat): AccountMove_Serialize | null {
  const last = chat.moves?.at(-1);
  if (last?.state !== 'pending') return null;
  const s = world.session(chat);
  const at = s.events.findLastIndex(isMove);
  if (at >= 0 && s.events.slice(at).some((e) => e.kind.type === 'userPrompt')) return null;
  const source = world.viewOf(last.from);
  return source && !source.removed ? last : null;
}

/** Takes the chat's last move back, with its event (the opt-in it had comes back with it). */
function undoMove(world: MockWorld, chat: MockChat): number | null {
  const s = world.session(chat);
  const move = s.events[s.events.findLastIndex(isMove)];
  const last = chat.moves?.pop();
  if (!move || !last) return null;
  chat.profileId = last.from;
  s.emit('accountMoveUndone', {
    of: move.seq,
    to: { id: last.from, name: last.fromName },
    bypassOptIn: chat.bypass === true,
  });
  return s.seq;
}

/** The plans' lines of the dialog (A6: an unknown plan is an organization's for them). */
function planLines(from: ProfileView, to: ProfileView): ContinueWarning[] {
  const org = (v: ProfileView) => v.plan?.kind !== 'personal';
  if (org(from) && !org(to)) return ['toPersonal'];
  if (org(to) && !org(from)) return ['intoOrganization'];
  if (org(from) && org(to)) return ['otherOrganization'];
  return [];
}

/** The first sentence of a text, as the core cuts it. */
function sentence(text: string): string {
  const line = text.split('\n').find((l) => l.trim() !== '') ?? '';
  const end = line.search(/[.!?](\s|$)/u);
  const cut = end >= 0 ? line.slice(0, end + 1) : line;
  return /[.!?]$/u.test(cut) ? cut : `${cut}.`;
}

/** The summary of a mock chat, as the core builds it from the stored events. */
function summary(s: MockSession): string {
  const prompts: string[] = [];
  let answer: string | null = null;
  let unanswered: string | null = null;
  for (const e of s.events) {
    const p = obj(e.payload);
    const text = str(p?.text);
    if (e.kind.type === 'userPrompt' && text) {
      prompts.push(text);
      unanswered = text;
    }
    if (e.kind.type === 'agentText') answer = str(p?.text) ?? answer;
    if (e.kind.type === 'turnCompleted') unanswered = null;
  }
  const parts: string[] = [];
  if (prompts[0]) parts.push(`Goal: ${sentence(prompts[0])}`);
  if (answer) parts.push(`Done: ${sentence(answer.split('\n\n')[0] ?? answer)}`);
  if (unanswered) parts.push(`Next: ${sentence(unanswered)}`);
  return `${parts.join(' ')}\n\nBranch: main`.trim();
}

function blocked(from: string, code: string, message: string, kind: 'fork' | 'summary' = 'fork') {
  return ok({ from, allowed: false, block: { code, message }, kind, warnings: [], model: null, token: '' });
}

export const continueIn: MockArea = {
  flags: {
    'cont-off': 'with ref: Claude Work’s chats do not continue in another account (its switches are off)',
    'cont-busy': 'every move is refused: the chat is answering',
    'cont-notranscript': 'Claude Code no longer has the conversation: only a summary is left',
    'cont-stale': 'the first Continue finds that something changed',
    'cont-failed': 'the copy of the conversation fails',
    'cont-signedout': 'the account to continue in needs a sign-in',
    'handoff-failed': 'the summary cannot be built',
    'cont-fresh':
      'with ref: "Fix flaky migration" has said nothing yet: it changes its account without a dialog',
    'moved-pending':
      'with ref: "Fix flaky migration" went on in the personal account, and nothing followed (Undo)',
  },
  reference: (world) => {
    const work = world.viewOf(ACCOUNT.W);
    if (work && !world.flags.has('cont-off')) work.continueTo = [ACCOUNT.P, ACCOUNT.C];
    const chat = world.chats.find((c) => c.id === CHAT.limit);
    if (chat && world.flags.has('cont-fresh')) {
      const s = world.session(chat);
      s.events = [];
      s.seq = 0;
    }
    if (!world.flags.has('moved-pending')) return;
    const from = world.viewOf(ACCOUNT.W);
    const to = world.viewOf(ACCOUNT.P);
    if (!chat || !from || !to) return;
    chat.profileId = ACCOUNT.P;
    chat.moves = [moveOf(from, to, 0, false)];
    world
      .session(chat)
      .record(
        new Script(CHAT.limit).add(
          'accountMoved',
          { from: { id: ACCOUNT.W, name: 'Claude Work' }, to: { id: ACCOUNT.P, name: 'Claude Personal' } },
          20_000,
        ),
      );
  },
  runtime: (world: MockWorld) => {
    let stale = world.flags.has('cont-stale');
    // A summary in the chat's own account stays in it: no gate.
    const gateOf = (from: ProfileView, to: string) =>
      from.profile.id !== to && from.plan?.kind === 'organization' && !from.continueTo.includes(to);
    return {
      sessions: {
        continuePreview: async (sessionId, target) => {
          await wait(300);
          const chat = world.chats.find((c) => c.id === sessionId);
          const pending = chat ? pendingOf(world, chat) : null;
          const from = chat ? world.viewOf(pending?.from ?? chat.profileId) : undefined;
          const to = world.viewOf(target);
          if (!chat || !from || !to) return fail('notFound', 'No such chat or account.', 'notFound');
          const source = from.profile.id;
          // Back where the pending move came from: nothing is copied or sent again.
          if (pending?.from === target)
            return ok({
              from: chat.profileId,
              allowed: true,
              block: null,
              kind: 'fresh',
              warnings: [],
              model: null,
              token: `mock-${world.nextId()}`,
            });
          if (gateOf(from, target))
            return blocked(
              source,
              'continueNotAllowed',
              `chats of ${from.profile.label} do not continue in that account`,
            );
          if (world.flags.has('cont-signedout') || to.signIn !== 'signedIn')
            return blocked(source, 'notSignedIn', `${to.profile.label} needs a sign-in`);
          const s = world.session(chat);
          if (world.flags.has('cont-busy') || s.state === 'working' || s.state === 'needsYou')
            return blocked(source, 'sourceBusy', 'wait for the answer, or stop it');
          if (world.flags.has('cont-notranscript') && said(s))
            return blocked(source, 'noTranscript', 'Claude Code no longer has this conversation', 'summary');
          return ok({
            from: source,
            allowed: true,
            block: null,
            kind: said(s) ? 'fork' : 'fresh',
            warnings: ['resent', ...planLines(from, to)],
            model: null,
            token: `mock-${world.nextId()}`,
          });
        },
        continueIn: async (sessionId, target) => {
          await wait(500);
          const chat = world.chats.find((c) => c.id === sessionId);
          const to = world.viewOf(target);
          if (!chat || !to) return fail('notFound', 'No such chat or account.', 'notFound');
          if (stale) {
            stale = false;
            return fail('continueStale', 'something changed; check again');
          }
          if (world.flags.has('cont-failed'))
            return fail(
              'stageFailed',
              'not enough free space on the disk: the copy takes 1450 MiB and 1 GiB stays free, 900 MiB are free',
            );
          // A pending move goes back first, on the same click; back to its source that is all.
          if (pendingOf(world, chat)) {
            const seq = undoMove(world, chat);
            if (seq !== null && chat.profileId === target)
              return ok({ profileId: target, seq, modelDropped: false });
          }
          const from = world.viewOf(chat.profileId);
          if (!from) return fail('notFound', 'No such account.', 'notFound');
          const s = world.session(chat);
          const fresh = !said(s);
          chat.profileId = target;
          s.emit('accountMoved', {
            from: { id: from.profile.id, name: from.profile.label },
            to: { id: to.profile.id, name: to.profile.label },
            modelDropped: false,
            fresh,
          });
          chat.moves = [...(chat.moves ?? []), moveOf(from, to, s.seq, fresh)];
          return ok({ profileId: target, seq: s.seq, modelDropped: false });
        },
        continueUndo: async (sessionId) => {
          await wait(300);
          const chat = world.chats.find((c) => c.id === sessionId);
          if (!chat) return fail('notFound', 'No such chat.', 'notFound');
          const s = world.session(chat);
          const at = s.events.findLastIndex(isMove);
          if (at < 0 || s.events.slice(at).some((e) => e.kind.type === 'userPrompt'))
            return fail('cannotUndo', 'a message followed the move; it stays');
          const last = chat.moves?.at(-1);
          const source = last ? world.viewOf(last.from) : undefined;
          if (!last || !source || source.removed)
            return fail(
              'cannotUndo',
              `${last?.fromName ?? 'the account'} was removed; the chat goes on here`,
            );
          const seq = undoMove(world, chat);
          return seq === null ? fail('cannotUndo', 'this move cannot be taken back') : ok(seq);
        },
        handOffDraft: async (sessionId, target) => {
          await wait(400);
          const chat = world.chats.find((c) => c.id === sessionId);
          const from = chat ? world.viewOf(chat.profileId) : undefined;
          if (!chat || !from) return fail('notFound', 'No such chat.', 'notFound');
          if (gateOf(from, target))
            return fail(
              'continueNotAllowed',
              `chats of ${from.profile.label} do not continue in that account`,
            );
          if (world.flags.has('handoff-failed'))
            return fail('storage', 'the chat’s history could not be read');
          const s = world.session(chat);
          return ok({ text: summary(s), working: s.state === 'working' || s.state === 'needsYou' });
        },
      },
      profiles: {
        continueSet: async (profileId, targetId, on) => {
          await wait(150);
          const view = world.viewOf(profileId);
          if (!view) return fail('notFound', 'No such account.', 'notFound');
          if (view.plan?.kind !== 'organization')
            return fail('notOrganization', `${view.profile.label} is no organization’s account`);
          const rest = view.continueTo.filter((id) => id !== targetId);
          view.continueTo = on ? [...rest, targetId] : rest;
          return ok(view.continueTo);
        },
      },
    };
  },
};
