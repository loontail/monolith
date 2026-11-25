// The mark of a chat (docs/design/redesign/agents-inbox.md 2.0): one function, one order.

import { describe, expect, it } from 'vitest';
import type { LiveTask } from '$lib/chat/events';
import { en } from '$lib/i18n/en';
import { chat } from '$lib/testing';
import {
  agentsWorking,
  CHAT_MARKS,
  chatMark,
  MARK_NAME,
  markName,
  strongest,
  type LiveFacts,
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
    for (const state of ['starting', 'working', 'background'] as const)
      expect(chatMark(chat('c', 'p', { status: { state } }), null, true), state).toBe('working');
    // Agents that still run outrank the failure of the turn that started them.
    expect(chatMark(chat('c', 'p', { status: { state: 'failed' } }), live('agent'), false)).toBe('working');
    expect(chatMark(chat('c', 'p', { status: { state: 'failed' } }), null, true)).toBe('failed');
    expect(chatMark(chat('c', 'p', exited, 0, { interrupted: true }), null, true)).toBe('failed');
    expect(chatMark(idle, null, true)).toBe('result');
    expect(chatMark(chat('c', 'p', exited), null, true)).toBe('result');
    expect(chatMark(chat('c', 'p', exited), null, false)).toBeNull();
  });

  it('is summed up for a collapsed project', () => {
    expect(strongest(['result', null, 'failed', 'working', 'needsYou'])).toBe('needsYou');
    expect(strongest(['result', 'failed', 'working'])).toBe('working');
    expect(strongest(['result', 'failed'])).toBe('failed');
    expect(strongest([null, 'result'])).toBe('result');
    expect(strongest([null, null])).toBeNull();
    expect(strongest([])).toBeNull();
  });

  it('has a name; a turn the app cut says so', () => {
    expect(CHAT_MARKS.map((mark) => en[MARK_NAME[mark]])).toEqual([
      'Needs you',
      'Working',
      'Failed',
      'New result',
    ]);
    const cut = chat('c', 'p', exited, 0, { interrupted: true });
    expect(en[markName('failed', cut)]).toBe('Interrupted: Monolith closed during its turn');
    expect(en[markName('failed', chat('c', 'p', { status: { state: 'failed' } }))]).toBe('Failed');
    expect(en[markName('needsYou', cut)]).toBe('Needs you');
  });
});
