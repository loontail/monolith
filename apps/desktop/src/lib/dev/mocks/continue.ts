// DEV ONLY. Continue in another account and the hand-off in the dev mocks (accounts-settings.md
// 2.10-2.12, 6.6, 6.7): the preview with its lines, the move in place with its event, Undo, the
// summary of a chat, and the organization gate's switches. With `ref`, Claude Work's chats may go on
// in the other two accounts (the picture's dialog); `cont-off` has them off.

import { obj, str } from '$lib/chat/events/read';
import type { ContinueWarning, ProfileView } from '$lib/runtime/types';
import { ACCOUNT, CHAT } from './reference';
import { fail, ok, wait, type MockArea } from './registry';
import { Script } from './script';
import type { MockSession, MockWorld } from './world';

const said = (s: MockSession): boolean => s.events.some((e) => e.kind.type === 'userPrompt');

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

function blocked(code: string, message: string, kind: 'fork' | 'summary' = 'fork') {
  return ok({ allowed: false, block: { code, message }, kind, warnings: [], model: null, token: '' });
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
    'moved-pending':
      'with ref: "Fix flaky migration" went on in the personal account, and nothing followed (Undo)',
  },
  reference: (world) => {
    const work = world.viewOf(ACCOUNT.W);
    if (work && !world.flags.has('cont-off')) work.continueTo = [ACCOUNT.P, ACCOUNT.C];
    if (!world.flags.has('moved-pending')) return;
    const chat = world.chats.find((c) => c.id === CHAT.limit);
    if (!chat) return;
    chat.profileId = ACCOUNT.P;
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
          const from = chat ? world.viewOf(chat.profileId) : undefined;
          const to = world.viewOf(target);
          if (!chat || !from || !to) return fail('notFound', 'No such chat or account.', 'notFound');
          if (gateOf(from, target))
            return blocked(
              'continueNotAllowed',
              `chats of ${from.profile.label} do not continue in that account`,
            );
          if (world.flags.has('cont-signedout') || to.signIn !== 'signedIn')
            return blocked('notSignedIn', `${to.profile.label} needs a sign-in`);
          const s = world.session(chat);
          if (world.flags.has('cont-busy') || s.state === 'working' || s.state === 'needsYou')
            return blocked('sourceBusy', 'wait for the answer, or stop it');
          if (world.flags.has('cont-notranscript') && said(s))
            return blocked('noTranscript', 'Claude Code no longer has this conversation', 'summary');
          return ok({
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
          const from = chat ? world.viewOf(chat.profileId) : undefined;
          const to = world.viewOf(target);
          if (!chat || !from || !to) return fail('notFound', 'No such chat or account.', 'notFound');
          if (stale) {
            stale = false;
            return fail('continueStale', 'something changed; check again');
          }
          if (world.flags.has('cont-failed'))
            return fail('stageFailed', 'the transcript is larger than 512 MiB');
          const s = world.session(chat);
          const fresh = !said(s);
          chat.profileId = target;
          s.emit('accountMoved', {
            from: { id: from.profile.id, name: from.profile.label },
            to: { id: to.profile.id, name: to.profile.label },
            modelDropped: false,
            fresh,
          });
          return ok({ profileId: target, seq: s.seq, modelDropped: false });
        },
        continueUndo: async (sessionId) => {
          await wait(300);
          const chat = world.chats.find((c) => c.id === sessionId);
          if (!chat) return fail('notFound', 'No such chat.', 'notFound');
          const s = world.session(chat);
          const at = s.events.findLastIndex(
            (e) => e.kind.type === 'other' && e.kind.value === 'accountMoved',
          );
          const move = s.events[at];
          if (!move || s.events.slice(at).some((e) => e.kind.type === 'userPrompt'))
            return fail('cannotUndo', 'a message followed the move; it stays');
          const back = obj(obj(move.payload)?.from);
          const id = str(back?.id);
          if (!id) return fail('cannotUndo', 'this move cannot be taken back');
          chat.profileId = id;
          s.emit('accountMoveUndone', { of: move.seq, to: { id, name: str(back?.name) ?? '' } });
          return ok(s.seq);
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
