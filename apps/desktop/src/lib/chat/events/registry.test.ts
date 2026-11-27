import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, EVENT_PARSERS } from './index';
import { parserRegistry } from './registry';

const event = (kind: string, payload: SessionEvent['payload'] = {}): SessionEvent => ({
  seq: 1,
  ts: 10,
  sessionId: 's1',
  turnId: null,
  itemId: null,
  kind: { type: 'other', value: kind } as SessionEvent['kind'],
  payload,
  source: 'stream',
  raw: null,
});

describe('event parser registry (W2-00b)', () => {
  it('covers every kind the chat reads, each in one area', () => {
    expect([...EVENT_PARSERS.keys()].sort()).toEqual(
      [
        'vendorSessionStarted',
        'statusChanged',
        'warning',
        'processStarted',
        'processExited',
        'apiRetry',
        'replayDone',
        'userPrompt',
        'agentTextDelta',
        'agentThinkingDelta',
        'agentText',
        'agentThinking',
        'turnCompleted',
        'turnFailed',
        'compactionStarted',
        'compactionFinished',
        'notification',
        'modelRefusal',
        'messagesCancelled',
        // W2-02f: a queued message Claude reads now (E5).
        'messagesStarted',
        'messagesRetracted',
        // CH-1: a message from outside, and a chat that changed its account.
        'userMessage',
        'accountMoved',
        'accountMoveUndone',
        'handedOff',
        'agentThinkingProgress',
        'outputProgress',
        'toolCallStarted',
        'toolCallFinished',
        'toolCallFailed',
        'toolInputProgress',
        'permissionDenied',
        'subagentStarted',
        'subagentStopped',
        'taskListChanged',
        'taskEnded',
        // W2-10 (docs/design/activity.md).
        'taskStarted',
        'taskUpdated',
        'taskProgress',
        'backgroundTasksChanged',
        'subagentBackgrounded',
        'toolProgress',
        'scheduleChanged',
        // W3-11 (docs/design/attention.md).
        'cliVersionChanged',
        'sessionStateChanged',
        'idleCeilingHeld',
        'chatEvicted',
        'interactionOpened',
        'interactionAnswered',
        'interactionClosed',
        // W3-07: a URL-mode elicitation confirmed.
        'elicitationCompleted',
        'usageUpdated',
        // AI-1: the usage of a subagent's response.
        'agentUsage',
        'contextUsageReported',
        'modelChanged',
        'permissionModeChanged',
        'modelsChanged',
        'settingsReported',
        'foldersChanged',
        'effortChanged',
        'commandsChanged',
        'bypassChanged',
        // W3-02a (docs/design/extensions.md).
        'mcpStatusChanged',
        'sessionCatalogChanged',
        // CT-1 (context-tools.md 6.4): the chat's own choices, and a failed plugin's Reload.
        'extensionChoicesChanged',
        'pluginsReloaded',
        // CT-2 (context-tools.md 6.1): hook runs, and the live reason of one that failed.
        'hookRun',
        'hookProblem',
      ].sort(),
    );
  });

  it('refuses a kind that two areas claim', () => {
    const parse = () => null;
    expect(() => parserRegistry({ a: { warning: parse }, b: { warning: parse } })).toThrow(
      /warning is parsed by both a and b/,
    );
    expect(parserRegistry({ a: { one: parse }, b: { two: parse } }).size).toBe(2);
  });

  it('routes a kind to its area and drops unknown kinds, prototype names included', () => {
    expect(chatEvent(event('processStarted'))).toEqual({
      seq: 1,
      ts: 10,
      itemId: null,
      type: 'processStarted',
      cliVersion: null,
      resumed: false,
      cwd: null,
      permissionMode: null,
      model: null,
      effort: null,
      addDirs: [],
    });
    expect(chatEvent(event('commandsChanged', { commands: ['review'] }))?.type).toBe('commands');
    for (const kind of ['somethingNew', 'toString', 'constructor', '__proto__', 'hasOwnProperty'])
      expect(chatEvent(event(kind)), kind).toBeNull();
  });

  it('hands the parser the payload, the base, the kind and the parent', () => {
    const delta = chatEvent(
      event('agentThinkingDelta', { messageId: 'm', blockIndex: 2, delta: 'hm', parentToolUseId: 't1' }),
    );
    expect(delta).toEqual({
      seq: 1,
      ts: 10,
      itemId: null,
      type: 'thinkingDelta',
      messageId: 'm',
      blockIndex: 2,
      delta: 'hm',
      parent: 't1',
    });
    // A payload that is not an object reads as an empty one.
    expect(chatEvent(event('turnFailed', 'oops'))).toMatchObject({ type: 'turnFailed', subtype: 'error' });
  });
});
