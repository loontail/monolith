// W3-08: the session commands the chat menu sends, the goal chip, the withdrawn queued
// bubble, and which lifecycle actions the menus offer.

import { describe, expect, it } from 'vitest';
import type { SessionListItem, Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { lifecycle } from '$lib/i18n/en/lifecycle';
import { chatEvent, type ChatEvent } from './events';
import { cliSessionId, compactText, GOAL_CLEAR_TEXT, goalAfter, RECAP_TEXT } from './lifecycle';
import { lifecycleActions } from './lifecycleMenu';
import { ChatTimeline } from './timeline.svelte';

let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}, itemId: string | null = null): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId,
    kind: ['userPrompt', 'agentText', 'turnCompleted'].includes(kind)
      ? ({ type: kind } as SessionEvent['kind'])
      : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}
const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

function chatItem(patch: Partial<SessionListItem['session']> = {}): SessionListItem {
  return {
    session: {
      id: 's1',
      providerId: 'claude',
      profileId: 'p',
      projectId: 'proj',
      worktreeId: null,
      transport: 'streamJson',
      vendorSessions: [
        { vendorSessionId: '0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e', transcriptPath: null, startedAt: 1 },
      ],
      title: 'Fix the build',
      status: { state: 'idle' },
      parentSessionId: null,
      createdAt: 1,
      archived: false,
      ...patch,
    } as SessionListItem['session'],
    projectPath: 'C:\\src\\demo',
    profileLabel: 'Work',
    profileColor: '#4f9fd5',
    lastEventAt: 1,
    openInteractions: 0,
    runningSubagents: 0,
    interrupted: false,
  } as SessionListItem;
}

describe('session commands as the user’s visible message', () => {
  it('Compact sends exactly the dialog’s text', () => {
    expect(compactText('')).toBe('/compact');
    expect(compactText('   ')).toBe('/compact');
    expect(compactText('  keep the API notes ')).toBe('/compact keep the API notes');
    expect(compactText('line one\nline two')).toBe('/compact line one\nline two');
    expect(RECAP_TEXT).toBe('/recap');
    expect(GOAL_CLEAR_TEXT).toBe('/goal clear');
  });

  it('the goal follows what the user typed', () => {
    expect(goalAfter('/goal all tests pass')).toBe('all tests pass');
    expect(goalAfter('  /goal   tests pass  ')).toBe('tests pass');
    expect(goalAfter('/goal')).toBeUndefined();
    for (const alias of ['clear', 'stop', 'off', 'reset', 'none', 'CANCEL'])
      expect(goalAfter(`/goal ${alias}`)).toBeNull();
    expect(goalAfter('/clear')).toBeNull();
    expect(goalAfter('/clear old work')).toBeNull();
    expect(goalAfter('/goals are nice')).toBeUndefined();
    expect(goalAfter('please /goal x')).toBeUndefined();
    expect(goalAfter(`/goal ${'x'.repeat(5000)}`)?.length).toBe(4000);
  });

  it('copies the Claude Code session id, never anything else', () => {
    expect(cliSessionId(chatItem())).toBe('0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e');
    expect(cliSessionId(chatItem({ vendorSessions: [] }))).toBeNull();
    const odd = chatItem({
      vendorSessions: [{ vendorSessionId: '../x y', transcriptPath: null, startedAt: 1 }],
    });
    expect(cliSessionId(odd)).toBeNull();
  });
});

describe('the timeline (W3-08)', () => {
  it('shows a goal from a typed /goal until it is cleared, also in a replay', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(events(ev('userPrompt', { text: '/goal all tests pass', attachments: [] }, 'u1')));
    expect(t.goal).toBe('all tests pass');
    t.apply(events(ev('userPrompt', { text: 'and also the docs', attachments: [] }, 'u2')));
    expect(t.goal).toBe('all tests pass');
    t.apply(events(ev('userPrompt', { text: '/goal clear', attachments: [] }, 'u3')));
    expect(t.goal).toBeNull();
    t.apply(events(ev('userPrompt', { text: '/goal lint is clean', attachments: [] }, 'u4')));
    t.apply(events(ev('userPrompt', { text: '/clear', attachments: [] }, 'u5')));
    expect(t.goal).toBeNull();
  });

  it('a taken-back queued bubble goes after the receipt; one Stop dropped stays, marked', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      events(
        ev('userPrompt', { text: 'slow story', attachments: [], queued: false }, 'u1'),
        ev('userPrompt', { text: 'and then this', attachments: [], queued: true }, 'u2'),
        ev('userPrompt', { text: 'never mind', attachments: [], queued: true }, 'u3'),
      ),
    );
    expect(t.queued.map((i) => i.text)).toEqual(['and then this', 'never mind']);
    t.apply(events(ev('messagesCancelled', { itemIds: ['u2'], reason: 'takenBack' })));
    expect(t.queued.map((i) => i.text)).toEqual(['never mind']);
    t.apply(events(ev('messagesCancelled', { itemIds: ['u3'] })));
    expect(t.queued.map((i) => [i.text, i.cancelled])).toEqual([['never mind', true]]);
    // Send now: the old bubble goes and the new message joins the conversation.
    const s = new ChatTimeline((run) => run());
    s.apply(
      events(
        ev('userPrompt', { text: 'slow story', attachments: [], queued: false }, 'u1'),
        ev('userPrompt', { text: 'do this first', attachments: [], queued: true }, 'u2'),
        ev('messagesCancelled', { itemIds: ['u2'], reason: 'sendNow' }),
        ev('userPrompt', { text: 'do this first', attachments: [], queued: false, priority: 'now' }, 'u9'),
      ),
    );
    expect(s.queued).toEqual([]);
    const users = s.items.filter((i) => i.kind === 'user').map((i) => (i.kind === 'user' ? i.itemId : null));
    expect(users).toEqual(['u1', 'u9']);
  });

  it('a message sent mid-turn joins the conversation when Claude reads it (E5)', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      events(
        ev('userPrompt', { text: 'list them', attachments: [], queued: false }, 'u1'),
        ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'Listing.' }),
        ev('userPrompt', { text: 'skip the last', attachments: [], queued: true }, 'u2'),
      ),
    );
    expect(t.queued.map((i) => i.itemId)).toEqual(['u2']);
    t.apply(
      events(
        ev('messagesStarted', { itemIds: ['u2', 'unknown'] }),
        ev('agentText', { messageId: 'm2', blockIndex: 0, text: 'Skipped it.' }),
      ),
    );
    expect(t.queued).toEqual([]);
    const order = t.items.map((i) => (i.kind === 'user' ? i.itemId : i.kind === 'text' ? i.text : i.kind));
    expect(order).toEqual(['u1', 'Listing.', 'u2', 'Skipped it.']);
    expect(t.turnOpen).toBe(true);
    // Again, or after its turn ended: nothing moves.
    t.apply(events(ev('messagesStarted', { itemIds: ['u2'] }), ev('turnCompleted', {})));
    expect(t.items.filter((i) => i.kind === 'user')).toHaveLength(2);
  });
});

describe('the lifecycle menus', () => {
  const ids = (list: ReturnType<typeof lifecycleActions>) => list.map((a) => a.id);

  it('the chat menu has the session commands; the row menu does not', () => {
    expect(ids(lifecycleActions(chatItem(), null, 'header'))).toEqual([
      'compact',
      'recap',
      'copyId',
      'openFolder',
      'export',
      'archive',
      'delete',
    ]);
    expect(ids(lifecycleActions(chatItem(), null, 'row'))).toEqual([
      'copyId',
      'openFolder',
      'export',
      'archive',
      'delete',
    ]);
    // An archived chat offers Unarchive; a worktree chat's folder is W2-11's item in the header.
    expect(ids(lifecycleActions(chatItem({ archived: true }), null, 'row'))).toContain('unarchive');
    expect(ids(lifecycleActions(chatItem({ worktreeId: 'w1' }), null, 'header'))).not.toContain('openFolder');
    expect(ids(lifecycleActions(chatItem({ worktreeId: 'w1' }), null, 'row'))).toContain('openFolder');
  });

  it('the session commands wait for the turn and never run in a terminal chat', () => {
    const working = lifecycleActions(chatItem(), { running: true, working: true, busy: false }, 'header');
    const compact = working.find((a) => a.id === 'compact');
    expect(compact?.disabled).toBe(true);
    expect(compact?.hint).toBe('lifecycle.afterTurn');
    const idle = lifecycleActions(chatItem(), { running: true, working: false, busy: false }, 'header');
    expect(idle.find((a) => a.id === 'recap')?.disabled).toBe(false);
    const pty = lifecycleActions(chatItem({ transport: 'pty' }), null, 'header');
    expect(pty.find((a) => a.id === 'compact')?.disabled).toBe(true);
    // Nothing without a runtime; Copy session id needs an id.
    const off = lifecycleActions(chatItem({ vendorSessions: [] }), null, 'row', false);
    expect(off.every((a) => a.disabled)).toBe(true);
  });

  it('C5: no lifecycle text offers another account', () => {
    const account = /another account|other account|switch account|move to|continue in|use account|sign in/iu;
    for (const [key, text] of Object.entries(lifecycle.strings)) expect(text, key).not.toMatch(account);
  });
});
