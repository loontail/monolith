// "Show all" goes with its own click: the keys go to what it opened, never to the page (chat.md 2.22).
// A long message, a command's output, a Read's excerpt and a code block of an answer.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReadFacts } from '$lib/chat/cards';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { stepsOf, type WorkItem } from '$lib/chat/steps';
import { ChatTimeline, UserItem } from '$lib/chat/timeline.svelte';
import { $, cleanup, click, show } from '$lib/components/ui/dom';
import CodeFence from '$lib/components/markdown/CodeFence.svelte';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import ReadCard from './cards/ReadCard.svelte';
import StepDetails from './StepDetails.svelte';
import UserBubble from './UserBubble.svelte';

/** happy-dom lays nothing out: boxes are measured at once, and say how high their content is. */
class Measured {
  constructor(private readonly look: () => void) {}
  observe(): void {
    this.look();
  }
  unobserve(): void {}
  disconnect(): void {}
}
/** How high an element's content is; its box shows 300. */
let contentHeight: (el: HTMLElement) => number = () => 900;

beforeEach(() => {
  contentHeight = () => 900;
  vi.stubGlobal('ResizeObserver', Measured);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return contentHeight(this);
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
});

afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const lines = (n: number, word = 'line') =>
  Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join('\n');

let seq = 0;
function ev(kind: string, payload: Record<string, Value>): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind } as SessionEvent['kind'],
    payload,
    source: 'stream',
    raw: null,
  };
}

/** Mounts a component whose props are an interface, checked all the same. */
const mount = <P extends object>(component: Component<P>, props: P): void =>
  show(component as unknown as Component<Record<string, unknown>>, props as Record<string, unknown>);

/** Presses "Show all" (its click gives it the focus first, as the webview does). */
async function showAll(): Promise<HTMLElement> {
  const button = $('[data-show-all]');
  await click(button);
  expect(document.querySelector('[data-show-all]')).toBeNull();
  return document.activeElement as HTMLElement;
}

describe('Show all', () => {
  it('of a long message gives the keys to the message', async () => {
    mount(UserBubble, { item: new UserItem('user:u1', 1000, lines(16), [], false) });
    const at = await showAll();
    expect(at.hasAttribute('data-message')).toBe(true);
    expect(at.textContent).toContain('line 16');
  });

  it('of a command’s output gives the keys to the output', async () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      [
        ev('toolCallStarted', { toolUseId: 'c1', name: 'Bash', kind: 'bash', input: { command: 'seq 40' } }),
        ev('toolCallFinished', { toolUseId: 'c1', result: { text: lines(40) } }),
      ]
        .map(chatEvent)
        .filter((e): e is ChatEvent => e !== null),
    );
    const work = t.items.filter((i): i is WorkItem => i.kind === 'tool');
    const [step] = stepsOf(work);
    if (!step) throw new Error('no step');
    // Its first 14 lines fit; all 40 scroll.
    contentHeight = (el) => ((el.textContent ?? '').split('\n').length > 20 ? 900 : 300);
    mount(StepDetails, { step, cwd: 'C:\\p' });
    const at = await showAll();
    expect(at.hasAttribute('data-tool-output')).toBe(true);
    // Its own focus was for this once; the output that scrolls is a tab stop once it lets go.
    at.blur();
    await Promise.resolve();
    expect(at.getAttribute('tabindex')).toBe('0');
  });

  it('of a Read’s excerpt gives the keys to its lines, which stay a tab stop while they scroll', async () => {
    const text = Array.from({ length: 40 }, (_, i) => `${String(i + 1).padStart(6)}\tlet x${i} = ${i};`).join(
      '\n',
    );
    const facts: ReadFacts = {
      type: 'text',
      path: null,
      start: 1,
      lines: 40,
      total: 40,
      capped: false,
      width: null,
      height: null,
      bytes: null,
      mediaType: null,
      pages: null,
      firstPage: null,
      cells: null,
    };
    // Its 24 lines fit; all 40 scroll.
    contentHeight = (el) => (el.childElementCount > 30 ? 900 : 300);
    show(ReadCard, { text, facts, path: 'C:\\p\\src\\a.rs' });
    const at = await showAll();
    expect(at.textContent).toContain('let x39');
    // Its own focus was for this once; the region that scrolls is a tab stop again once it lets go.
    at.blur();
    await Promise.resolve();
    expect(at.getAttribute('tabindex')).toBe('0');
  });

  it('of a long code block gives the keys to the code', async () => {
    show(CodeFence, { lang: 'rust', text: lines(80, 'let') });
    const at = await showAll();
    expect(at.tagName).toBe('PRE');
    expect(at.textContent).toContain('let 80');
  });
});
