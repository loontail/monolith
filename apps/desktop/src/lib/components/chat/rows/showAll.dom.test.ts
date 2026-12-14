// "Show all" goes with its own click: the keys go to what it opened, never to the page. A long
// message has one. A step opened in place cuts a long output (to its end) or diff inside it and shows
// it whole on its own button; a Read's excerpt in a box comes in pieces; a code block of an answer
// shows as long as it is.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXCERPT_LINES, type ReadFacts } from '$lib/chat/cards';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { ChatTimeline, UserItem } from '$lib/chat/timeline.svelte';
import { stepOf } from '$lib/chat/steps';
import { $, cleanup, click, settle, show } from '@monolith/design-system/dom';
import CodeFence from '$lib/components/markdown/CodeFence.svelte';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import ReadCard from './cards/ReadCard.svelte';
import StepBody from './StepBody.svelte';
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
});

describe('A step opened in place shows its content whole on its own "Show all"', { timeout: 20_000 }, () => {
  const windowOf = (t: ChatTimeline, key: string) => {
    const item = t.get(key);
    const step = item ? stepOf(item) : null;
    if (!step) throw new Error('no step');
    return step;
  };

  it('a command’s output: its last lines, then all of it', async () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      [
        ev('toolCallStarted', { toolUseId: 'c1', name: 'Bash', kind: 'bash', input: { command: 'seq 400' } }),
        ev('toolCallFinished', { toolUseId: 'c1', result: { text: `${lines(400)}\r\n` } }),
      ]
        .map(chatEvent)
        .filter((e): e is ChatEvent => e !== null),
    );
    mount(StepBody, { step: windowOf(t, 'c1'), cwd: 'C:\\p', whole: false, onWhole: () => {} });
    await settle();
    expect($('[data-tool-output]').textContent?.startsWith('line 389')).toBe(true);
    expect($('[data-tool-output]').textContent?.endsWith('line 400')).toBe(true);
    expect($('[data-step-more]').textContent).toContain('388 earlier lines');
    await cleanup();
    mount(StepBody, { step: windowOf(t, 'c1'), cwd: 'C:\\p', whole: true, onWhole: () => {} });
    await settle();
    expect($('[data-tool-output]').textContent?.startsWith('line 1\n')).toBe(true);
    expect($('[data-tool-output]').textContent?.endsWith('line 400')).toBe(true);
    expect($('[data-step-more]').getAttribute('aria-expanded')).toBe('true');
  });

  it('a big Write’s diff: its first rows, then all of them piece by piece', async () => {
    const path = 'C:\\p\\src\\a.rs';
    const before = 300;
    const after = 320;
    const marked = (n: number, mark: string, word: string) =>
      Array.from({ length: n }, (_, i) => `${mark}${word} ${i + 1}`);
    const t = new ChatTimeline((run) => run());
    t.apply(
      [
        ev('toolCallStarted', {
          toolUseId: 'w1',
          name: 'Write',
          kind: 'write',
          input: { file_path: path, content: lines(after, 'new') },
        }),
        ev('toolCallFinished', {
          toolUseId: 'w1',
          result: { text: `The file ${path} has been updated.` },
          structured: {
            v: 1,
            kind: 'write',
            tool: 'Write',
            filePath: path,
            patch: [
              {
                oldStart: 1,
                oldLines: before,
                newStart: 1,
                newLines: after,
                lines: [...marked(before, '-', 'old'), ...marked(after, '+', 'new')],
              },
            ],
          },
        }),
      ]
        .map(chatEvent)
        .filter((e): e is ChatEvent => e !== null),
    );
    const list = () => $('[data-step-body="diff"] [role="group"] > div');
    mount(StepBody, { step: windowOf(t, 'w1'), cwd: 'C:\\p', whole: false, onWhole: () => {} });
    await settle();
    expect(list().childElementCount).toBe(12);
    expect($('[data-step-more]').textContent).toContain(`${before + after - 12} more lines`);
    await cleanup();
    mount(StepBody, { step: windowOf(t, 'w1'), cwd: 'C:\\p', whole: true, onWhole: () => {} });
    const rows = before + after;
    await vi.waitFor(() => expect(list().childElementCount).toBe(rows), { timeout: 10_000 });
    expect(list().lastElementChild?.textContent).toContain(`new ${after}`);
  });

  it('a Read’s excerpt, its first lines at once and the rest in the frames after them', async () => {
    const count = 600;
    const text = Array.from(
      { length: count },
      (_, i) => `${String(i + 1).padStart(6)}\tlet x${i} = ${i};`,
    ).join('\n');
    const facts: ReadFacts = {
      type: 'text',
      path: null,
      start: 1,
      lines: count,
      total: count,
      capped: false,
      width: null,
      height: null,
      bytes: null,
      mediaType: null,
      pages: null,
      firstPage: null,
      cells: null,
    };
    show(ReadCard, { text, facts, path: 'C:\\p\\src\\a.rs' });
    const box = $('[data-read-card] [class*="overflow-auto"]');
    expect(box.childElementCount).toBe(EXCERPT_LINES);
    await vi.waitFor(() => expect(box.childElementCount).toBe(count), { timeout: 10_000 });
    expect(box.textContent).toContain(`let x${count - 1}`);
    expect(document.querySelector('[data-show-all]')).toBeNull();
    expect(box.getAttribute('tabindex')).toBe('0');
  });

  it('a long code block of an answer, with its copy button', async () => {
    show(CodeFence, { lang: 'rust', text: lines(400, 'let') });
    await settle();
    expect($('.md-code pre').textContent).toContain('let 400');
    expect(document.querySelector('[data-show-all]')).toBeNull();
    expect(document.querySelector('.md-code [aria-label="Copy"]')).not.toBeNull();
  });
});
