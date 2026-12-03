// The mark of a chat: one function, one order.

import { describe, expect, it } from 'vitest';
import type { LiveTask } from '$lib/chat/events';
import { en } from '$lib/i18n/en';
import { i18n } from '$lib/i18n/index.svelte';
import type { LimitStop } from '$lib/ipc/client';
import { chat } from '$lib/testing';
import {
  agentsWorking,
  CHAT_MARKS,
  chatMark,
  limitOnly,
  MARK_NAME,
  markText,
  type ChatMark,
  type LiveFacts,
  type MarkItem,
} from './marks';

const live = (...kinds: LiveTask['kind'][]): LiveFacts => ({
  parts: {
    activity: {
      liveTasks: kinds.map((kind, i) => ({ taskId: `t${i}`, kind }) as LiveTask),
    },
  },
});
const idle = chat('c', 'p', { status: { state: 'idle' } });
const exited = { status: { state: 'exited' as const } };

describe('work that goes on while a chat is idle', () => {
  it('is working while agents, a workflow, an MCP task, a cloud session or an unknown task runs', () => {
    for (const kind of ['agent', 'workflow', 'mcp', 'remote', 'other'] as LiveTask['kind'][]) {
      expect(agentsWorking(live(kind)), kind).toBe(true);
      expect(chatMark(idle, live('shell', kind), false), kind).toBe('working');
    }
  });

  it('is not working with a dev server or a watcher alone', () => {
    expect(agentsWorking(live('shell', 'monitor'))).toBe(false);
    expect(agentsWorking(undefined)).toBe(false);
    expect(chatMark(idle, live('shell'), false)).toBeNull();
    expect(chatMark(idle, live('shell'), true)).toBe('result');
  });
});

describe('the mark of a chat', () => {
  it('is the strongest: needs the user, working, failed, a new result', () => {
    const asks = chat('c', 'p', { status: { state: 'blocked', kind: 'question' } });
    expect(chatMark(asks, live('agent'), true)).toBe('needsYou');
    // An open card needs the user, whatever the chat's process does.
    for (const state of ['working', 'idle', 'failed', 'exited'] as const) {
      const item = chat('c', 'p', { status: { state } }, 0, { openInteractions: 1 });
      expect(chatMark(item, null, true), state).toBe('needsYou');
    }
    for (const state of ['starting', 'working'] as const)
      expect(chatMark(chat('c', 'p', { status: { state } }), null, true), state).toBe('working');
    // Agents that still run outrank the failure of the turn that started them.
    expect(chatMark(chat('c', 'p', { status: { state: 'failed' } }), live('agent'), false)).toBe('working');
    expect(chatMark(chat('c', 'p', { status: { state: 'failed' } }), null, true)).toBe('failed');
    expect(chatMark(chat('c', 'p', exited, 0, { interrupted: true }), null, true)).toBe('failed');
    expect(chatMark(idle, null, true)).toBe('result');
    expect(chatMark(chat('c', 'p', exited), null, true)).toBe('result');
    expect(chatMark(chat('c', 'p', exited), null, false)).toBeNull();
  });

  it('has a name; a turn the app cut says so', () => {
    expect(CHAT_MARKS.map((mark) => en[MARK_NAME[mark]])).toEqual([
      'Needs you',
      'Working',
      'Failed',
      'New result',
    ]);
    const cut = chat('c', 'p', exited, 0, { interrupted: true });
    const name = (mark: ChatMark, item: MarkItem) => markText(mark, item, i18n.t, 0);
    expect(name('failed', cut)).toBe('Interrupted: Monolith closed during its turn');
    expect(name('failed', chat('c', 'p', { status: { state: 'failed' } }))).toBe('Failed');
    expect(name('needsYou', cut)).toBe('Needs you');
  });
});

describe('a turn refused at a limit', () => {
  const now = new Date(2026, 10, 29, 18, 30).getTime();
  const at21 = new Date(2026, 10, 29, 21, 0).getTime();
  const fiveHours: LimitStop = { resetsAt: at21, window: 'five_hour' };
  const stopped = (limitStop: LimitStop, status: MarkItem['session']['status'] = { state: 'idle' }) =>
    chat('c', 'p', { status }, 0, { limitStop });

  it('is red until something is sent or another turn ends, below what needs the user or works', () => {
    expect(chatMark(stopped(fiveHours), null, false)).toBe('failed');
    // A finished answer not opened yet is weaker than the stop that came after it.
    expect(chatMark(stopped(fiveHours), null, true)).toBe('failed');
    expect(chatMark(stopped({ resetsAt: null, window: null }, { state: 'exited' }), null, false)).toBe(
      'failed',
    );
    expect(chatMark(stopped(fiveHours, { state: 'working' }), null, false)).toBe('working');
    expect(chatMark(stopped(fiveHours), live('agent'), false)).toBe('working');
    const asks = chat('c', 'p', {}, 0, { limitStop: fiveHours, openInteractions: 1 });
    expect(chatMark(asks, null, false)).toBe('needsYou');
    expect(chatMark(chat('c', 'p', {}, 0, { limitStop: null }), null, false)).toBeNull();
  });

  it('says until when while the window is closed, and nothing of another account', () => {
    const name = (stop: LimitStop, at = now) => markText('failed', stopped(stop), i18n.t, at);
    expect(name(fiveHours)).toBe('Stopped at its limit until 21:00');
    expect(name({ resetsAt: at21, window: 'seven_day' }, at21 + 60_000)).toBe('Stopped at its limit');
    expect(name({ resetsAt: null, window: 'five_hour' })).toBe('Stopped at its limit');
    expect(name({ resetsAt: null, window: 'credits' })).toBe('Stopped: the plan’s included usage is used up');
    // A process that failed since is a failure like any other.
    expect(markText('failed', stopped(fiveHours, { state: 'failed' }), i18n.t, now)).toBe('Failed');
  });

  it('is a limit and nothing worse only while no failure came since: the tab says it quietly', () => {
    expect(limitOnly('failed', stopped(fiveHours))).toBe(true);
    expect(limitOnly('failed', stopped({ resetsAt: null, window: 'credits' }))).toBe(true);
    // A failure since, a cut turn, another mark or no limit at all is not.
    expect(limitOnly('failed', stopped(fiveHours, { state: 'failed' }))).toBe(false);
    expect(limitOnly('failed', chat('c', 'p', exited, 0, { limitStop: fiveHours, interrupted: true }))).toBe(
      false,
    );
    expect(limitOnly('working', stopped(fiveHours, { state: 'working' }))).toBe(false);
    expect(limitOnly('failed', chat('c', 'p', { status: { state: 'failed' } }))).toBe(false);
  });
});
