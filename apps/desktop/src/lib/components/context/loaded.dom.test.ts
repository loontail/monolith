// Context, Loaded in a DOM (context-tools.md 2.1, 2.2, 2.7, 2.11): "Manage tools" opens Settings,
// Tools on the chat's account; a server's sign-in in place, from the click to the reconnect; the
// focus after a click that changes what a detail offers.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { serverViewOf, type McpServerView } from '$lib/chat/events/extensions';
import { $, all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { ContextReads } from '$lib/context/reads';
import type { Value } from '$lib/ipc/client';
import { notConnected, useRuntime } from '$lib/runtime';
import type { ChoiceAnswer, McpSignInEvent, Runtime } from '$lib/runtime/ports';
import type { Result } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { layout, sessions, ui } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat } from '$lib/testing';
import { toolsPort, useToolsPort, type ToolsPort } from '$lib/tools/port';
import ContextView from './ContextView.svelte';
import LoadedTab from './LoadedTab.svelte';

const reads = new ContextReads({ files: () => {}, mcp: async () => null, usage: () => {} });

afterEach(async () => {
  ui.closeSettings();
  useRuntime(notConnected);
  await cleanup();
});

function server(row: Record<string, Value>): McpServerView {
  const v = serverViewOf({ envNames: [], headerNames: [], tools: [], source: 'project', ...row });
  if (!v) throw new Error('no view');
  return v;
}

/** A running chat whose init named `servers`, with the detail of `open` shown. */
function running(servers: McpServerView[], open: string): LiveSession {
  const s = new LiveSession('s1', (run) => run());
  s.running = true;
  s.state = 'idle';
  s.init = {
    model: null,
    permissionMode: null,
    cwd: null,
    commands: [],
    tools: [],
    mcpServers: servers.map((v) => ({ name: v.name, status: v.status, source: v.source })),
    effort: null,
  };
  const ext = s.parts.extensions;
  ext.loaded = {
    plugins: [],
    pluginErrors: [],
    skills: [],
    agents: [],
    terminalCommands: [],
    outputStyle: null,
    fastModeState: null,
  };
  ext.servers = servers;
  ext.serversAt = 1;
  s.parts.context.openItem = open;
  layout.setContext({ open: ['mcp'] });
  return s;
}

function runtime(extensions: Partial<Runtime['extensions']>): void {
  useRuntime({ ...notConnected, extensions: { ...notConnected.extensions, ...extensions } });
}

const focusedAction = () => document.activeElement?.getAttribute('data-server-action') ?? null;

describe('Manage tools', () => {
  it('opens Settings, Tools on the chat’s account', async () => {
    const session = new LiveSession('s1', (run) => run());
    show(SlotHarness, {
      component: LoadedTab,
      props: { session, chat: chat('s1', 'p1', { profileId: 'home5678' }), reads },
    });
    expect(ui.settings.open).toBe(false);
    await click($('[data-manage-tools]'));
    expect(ui.settings.open).toBe(true);
    expect(ui.settings.section).toBe('tools');
    expect(ui.settings.focus).toEqual({ account: 'home5678' });
  });
});

describe('the settings files (2.4)', () => {
  it('are read again when Tools or Permissions changed one of the shown chat’s, and only then', async () => {
    const files = vi.fn<Runtime['extensions']['files']>(async () => ({
      status: 'ok',
      data: { hooks: [], skillsOff: [], serversOff: [], plugins: [], allHooksOff: null, problems: [] },
    }));
    runtime({ files });
    let changed: Parameters<ToolsPort['onChanged']>[0] | null = null;
    const port = toolsPort();
    useToolsPort({
      ...port,
      onChanged: (handler) => {
        changed = handler;
        return () => (changed = null);
      },
    });
    const session = new LiveSession('s1', (run) => run());
    sessions.live.set('s1', session);
    layout.setContext({ tab: 'loaded' });
    try {
      const item = chat('s1', 'p1', { profileId: 'a1' });
      show(SlotHarness, {
        component: ContextView,
        props: { context: { projectId: 'p1', chat: item, session } },
      });
      await vi.waitFor(() => expect(files).toHaveBeenCalledTimes(1));
      await settle();
      const tell = (profileId: string, projectId: string | null) => {
        if (!changed) throw new Error('the panel does not listen');
        changed(profileId, projectId);
      };
      // Settings stands over the window, which keeps the focus: the change itself reads them.
      tell('a1', 'p1');
      await vi.waitFor(() => expect(files).toHaveBeenCalledTimes(2));
      tell('a2', null);
      tell('a1', 'p2');
      await settle();
      expect(files.mock.calls).toEqual([['s1'], ['s1']]);
      await cleanup();
      expect(changed).toBeNull();
    } finally {
      sessions.live.delete('s1');
      useToolsPort(port);
    }
  });
});

describe('a server’s sign-in in place (2.2)', () => {
  it('browser, the reconnect as part of the click, then the connected server’s own buttons', async () => {
    let emit: (e: McpSignInEvent) => void = () => {};
    runtime({
      signIn: async (_id, _server, _confirmed, onEvent) => {
        emit = onEvent;
        return { status: 'ok', data: { cancel: () => {} } };
      },
    });
    const s = running([server({ name: 'docs', status: 'needs-auth' })], 'server:docs');
    show(SlotHarness, { component: LoadedTab, props: { session: s, chat: chat('s1', 'p1'), reads } });

    await click('[data-server-action="signIn"]');
    expect($('[data-sign-in]').dataset['signIn']).toBe('browser');
    expect(all('[data-server-action="signIn"]')).toHaveLength(0);
    // The pressed button went; Cancel stands in its place, and has the focus.
    expect(document.activeElement?.hasAttribute('data-sign-in-cancel')).toBe(true);

    // The CLI ended with 0: the chat reconnects the server, the click is still running.
    emit({ type: 'exited', exitCode: 0 });
    await settle();
    expect(all('[data-sign-in]')).toHaveLength(0);
    expect($('[data-server-action="signIn"]').getAttribute('aria-busy')).toBe('true');
    expect(focusedAction()).toBe('signIn');

    // Connected: the sign-in is over, the detail offers what a connected server does.
    s.parts.extensions.servers = [server({ name: 'docs', status: 'connected', connectedAt: 2 })];
    emit({ type: 'reconnected', status: 'connected', nextInMs: null });
    await settle();
    expect(s.parts.extensions.signIn).toBeNull();
    const reconnect = $('[data-server-action="reconnect"]');
    expect(reconnect.getAttribute('aria-busy')).toBeNull();
    expect(focusedAction()).toBe('reconnect');
    expect($('[data-detail="server:docs"]').textContent).toContain('Connected');
  });

  it('refused after the browser: Sign in is offered again, with In a console', async () => {
    let emit: (e: McpSignInEvent) => void = () => {};
    runtime({
      signIn: async (_id, _server, _confirmed, onEvent) => {
        emit = onEvent;
        return { status: 'ok', data: { cancel: () => {} } };
      },
    });
    const s = running([server({ name: 'docs', status: 'needs-auth' })], 'server:docs');
    show(SlotHarness, { component: LoadedTab, props: { session: s, chat: chat('s1', 'p1'), reads } });
    await click('[data-server-action="signIn"]');
    emit({ type: 'exited', exitCode: 1 });
    await settle();
    expect($('[data-sign-in="failed"]').textContent).toContain('exit code 1');
    expect(document.activeElement?.hasAttribute('data-sign-in-again')).toBe(true);
    expect(all('[data-sign-in-console]')).toHaveLength(1);
    // Sign in again starts it over.
    await click('[data-sign-in-again]');
    expect($('[data-sign-in]').dataset['signIn']).toBe('browser');
  });
});

describe('the focus after a choice (2.11)', () => {
  it('Turn off here keeps it while it runs, then gives it to Turn on here where the row went', async () => {
    let answer: (r: Result<ChoiceAnswer>) => void = () => {};
    runtime({ choose: () => new Promise<Result<ChoiceAnswer>>((done) => (answer = done)) });
    const s = running(
      [
        server({ name: 'issue-tracker', status: 'connected', connectedAt: 1 }),
        server({ name: 'docs', status: 'connected', connectedAt: 1 }),
      ],
      'server:issue-tracker',
    );
    show(SlotHarness, { component: LoadedTab, props: { session: s, chat: chat('s1', 'p1'), reads } });
    expect(all('[data-item]').map((r) => r.dataset['item'])).toEqual(['server:issue-tracker', 'server:docs']);

    await click('[data-server-action="turnOffHere"]');
    const off = $('[data-server-action="turnOffHere"]');
    expect(off.getAttribute('aria-busy')).toBe('true');
    expect(focusedAction()).toBe('turnOffHere');
    expect($('[data-server-action="reconnect"]').hasAttribute('disabled')).toBe(true);

    answer({
      status: 'ok',
      data: {
        choices: { pluginsOff: [], skillsOff: [], serversOff: { 'issue-tracker': false } },
        pending: true,
      },
    });
    await settle();
    // Off from the next message: last in the list, and the focus on what turns it on again.
    expect(all('[data-item]').map((r) => r.dataset['item'])).toEqual(['server:docs', 'server:issue-tracker']);
    expect(focusedAction()).toBe('turnOnHere');
  });
});
