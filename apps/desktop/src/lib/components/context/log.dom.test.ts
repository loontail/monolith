// Context, Log in a DOM: lines that arrive while it shows are drawn, the
// Problems filter and Copy see them, and it follows the bottom while it is near it.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatEvent } from '$lib/chat/events';
import { $, all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { LiveSession } from '$lib/stores/sessions.svelte';
import LogPage from './LogPage.svelte';

afterEach(async () => {
  vi.unstubAllGlobals();
  await cleanup();
});

let seq = 0;
function push(s: LiveSession, kind: string, payload: Record<string, Value> = {}): void {
  const e: SessionEvent = {
    seq: ++seq,
    ts: new Date(2026, 10, 25, 19, 40, seq).getTime(),
    sessionId: s.id,
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind } as SessionEvent['kind'],
    payload,
    source: 'stream',
    raw: null,
  };
  const event = chatEvent(e);
  if (!event) throw new Error(`no chat event for ${kind}`);
  s.parts.context.project(event);
}

/** A scroller whose height grows by 30 px per drawn line. */
function scroller(): HTMLElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientHeight', { value: 120 });
  Object.defineProperty(el, 'scrollHeight', { get: () => all('[data-log-row]').length * 30 });
  let top = 0;
  Object.defineProperty(el, 'scrollTop', {
    get: () => top,
    set: (v: number) => (top = Math.max(0, Math.min(v, el.scrollHeight - el.clientHeight))),
  });
  return el;
}

function chat(): LiveSession {
  const s = new LiveSession('s1', (run) => run());
  s.running = true;
  s.state = 'idle';
  return s;
}

const failedHook = {
  hookId: 'h',
  event: 'PostToolUse',
  name: 'PostToolUse:Write',
  outcome: 'failed',
  exitCode: 1,
};

describe('Log while it shows', () => {
  it('draws the lines that arrive, also under Problems and in Copy', async () => {
    const s = chat();
    push(s, 'processStarted', { cliVersion: '2.1.330' });
    show(SlotHarness, { component: LogPage, props: { session: s, scroller: null, onback: () => {} } });
    expect(all('[data-log-row]')).toHaveLength(1);

    push(s, 'hookRun', failedHook);
    push(s, 'processExited', { idleExit: true });
    await settle();
    expect(all('[data-log-row]').map((r) => r.dataset['logRow'])).toEqual(['session', 'hook', 'session']);
    expect(document.body.textContent).toContain('PostToolUse Write, exit 1');

    await click($('[role="radio"]:not([aria-checked="true"])'));
    expect(all('[data-log-row]').map((r) => r.dataset['logRow'])).toEqual(['hook']);
    push(s, 'hookRun', { ...failedHook, hookId: 'h2' });
    push(s, 'processStarted', { cliVersion: '2.1.330', resumed: true });
    await settle();
    expect(all('[data-log-row]')).toHaveLength(2);

    const copied: string[] = [];
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: (words: string) => Promise.resolve(void copied.push(words)) },
    });
    await click('[data-log-copy]');
    expect(copied).toHaveLength(1);
    expect(copied[0]?.split('\n')).toEqual([
      '19:40:02 hook PostToolUse Write, exit 1',
      '19:40:04 hook PostToolUse Write, exit 1',
    ]);
  });

  it('follows the bottom while it is there, and stays where the user scrolled up to', async () => {
    const s = chat();
    for (let i = 0; i < 6; i++) push(s, 'processStarted', { cliVersion: '2.1.330' });
    const el = scroller();
    show(SlotHarness, { component: LogPage, props: { session: s, scroller: el, onback: () => {} } });
    await settle();
    expect(el.scrollTop).toBe(6 * 30 - 120);

    push(s, 'processExited', { idleExit: true });
    await settle();
    expect(el.scrollTop).toBe(7 * 30 - 120);

    el.scrollTop = 0;
    push(s, 'processExited', { stopRequested: true });
    await settle();
    expect(all('[data-log-row]')).toHaveLength(8);
    expect(el.scrollTop).toBe(0);
  });
});
