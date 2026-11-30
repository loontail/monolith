// A server's sign-in "In a console" in a DOM: the dialog has a way out
// for the keyboard (its Cancel, Esc) while the CLI runs, and once the CLI ended the focus leaves the
// console for Close.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverViewOf } from '$lib/chat/events/extensions';
import { $, all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { ContextReads } from '$lib/context/reads';
import { notConnected, useRuntime } from '$lib/runtime';
import type { TerminalSource } from '$lib/runtime/ports';
import type { TerminalEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { layout } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat } from '$lib/testing';
import LoadedPage from './LoadedPage.svelte';

const reads = new ContextReads({ files: () => {}, mcp: async () => null, usage: () => {} });

/** The console's source: what the dialog's terminal attached to, and whether it was closed. */
let events: ((event: TerminalEvent) => void) | null;
let closed: number;

beforeEach(() => {
  // xterm.js in happy-dom: boxes with a size, a canvas that draws nothing.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(256);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(16);
  const nothing = new Proxy({} as Record<string, unknown>, {
    get: (_t, name: string) =>
      name === 'measureText'
        ? () => ({ width: 8, fontBoundingBoxAscent: 12, fontBoundingBoxDescent: 4 })
        : () => ({}),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(nothing as never);
  events = null;
  closed = 0;
  const source = {
    id: 't1',
    attach: (_out: unknown, onEvent?: (event: TerminalEvent) => void) => {
      events = onEvent ?? null;
      return () => {};
    },
    write: () => {},
    resize: () => {},
    close: () => void (closed += 1),
  } as unknown as TerminalSource;
  useRuntime({
    ...notConnected,
    extensions: {
      ...notConnected.extensions,
      signInConsole: async () => ({ status: 'ok', data: source }),
    },
  });
});

afterEach(async () => {
  useRuntime(notConnected);
  await cleanup();
  vi.restoreAllMocks();
});

/** A chat whose server `docs` needs a sign-in that failed in the browser: "In a console" is offered. */
function failedSignIn(): LiveSession {
  const s = new LiveSession('s1', (run) => run());
  s.running = true;
  s.state = 'idle';
  const docs = serverViewOf({
    name: 'docs',
    status: 'needs-auth',
    source: 'project',
    envNames: [],
    headerNames: [],
    tools: [],
  });
  if (!docs) throw new Error('no view');
  s.parts.extensions.servers = [docs];
  s.parts.extensions.serversAt = 1;
  s.parts.extensions.signIn = { server: 'docs', phase: 'failed', exitCode: 1, error: null };
  s.parts.context.openItem = 'server:docs';
  layout.setContext({ open: ['mcp'] });
  show(SlotHarness, {
    component: LoadedPage,
    props: { session: s, chat: chat('s1', 'p1'), reads, onback: () => {} },
  });
  return s;
}

const dialog = () => all('[data-sign-in-dialog]');
const closeButton = () => $('[data-sign-in-close]');

/** "In a console", until the dialog's terminal (a module it loads when it opens) attached. */
async function inConsole(): Promise<void> {
  await click('[data-sign-in-console]');
  await vi.waitFor(() => expect(events).not.toBeNull(), { timeout: 5000 });
  await settle();
}

describe('the sign-in console', () => {
  it('Cancel ends the sign-in while its CLI runs', async () => {
    const s = failedSignIn();
    await click('[data-sign-in-console]');
    await settle();
    expect(dialog()).toHaveLength(1);
    expect(s.parts.extensions.signIn?.phase).toBe('console');
    expect(closeButton().textContent?.trim()).toBe('Cancel');
    await click(closeButton());
    expect(dialog()).toHaveLength(0);
    expect(s.parts.extensions.signIn).toBeNull();
    expect(closed).toBe(1);
  });

  it('Esc in the console ends it too: the key is the dialog’s, not the program’s', async () => {
    const s = failedSignIn();
    await inConsole();
    const console = await vi.waitFor(() => $('.xterm-helper-textarea'), { timeout: 5000 });
    console.focus();
    const esc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true });
    console.dispatchEvent(esc);
    await settle();
    expect(dialog()).toHaveLength(0);
    expect(s.parts.extensions.signIn).toBeNull();
  });

  it('once its CLI ended, the focus leaves the console for Close; what it said stays with the row', async () => {
    const s = failedSignIn();
    await inConsole();
    events?.({ type: 'exited', exitCode: 2 });
    await settle();
    expect(closeButton().textContent?.trim()).toBe('Close');
    expect(document.activeElement).toBe(closeButton());
    await click(closeButton());
    expect(dialog()).toHaveLength(0);
    expect(s.parts.extensions.signIn).toMatchObject({ phase: 'failed', exitCode: 2 });
    expect($('[data-sign-in="failed"]').textContent).toContain('exit code 2');
  });

  it('after a 0 the chat reconnects the server and the console closes', async () => {
    const s = failedSignIn();
    await inConsole();
    events?.({ type: 'exited', exitCode: 0 });
    events?.({ type: 'mcpReconnected', status: 'connected', nextInMs: null });
    await settle();
    expect(dialog()).toHaveLength(0);
    expect(s.parts.extensions.signIn).toBeNull();
    expect(closed).toBe(1);
  });
});
