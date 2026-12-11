// A chat's plates while a pick of theirs is on its way: they keep the keyboard's focus. A mode picked
// by keys, and Bypass's "Turn on", leave it on the mode plate, which waits (it says why, and opens
// nothing) until the CLI answered; so does the model plate, and the menus' rows wait too.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, press, settle, show, trusted } from '@monolith/design-system/dom';
import { READ_MS } from '@monolith/design-system/gate';
import { i18n } from '$lib/i18n/index.svelte';
import { notConnected, runtime, useRuntime } from '$lib/runtime';
import type { ApplyOutcome, BypassResult, Result } from '$lib/runtime/types';
import { app, sessions } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { chat, project } from '$lib/testing';
import ChatComposer from './ChatComposer.svelte';

const t = i18n.t;
const before = runtime();
const wait = async (ms: number) => {
  await new Promise((done) => setTimeout(done, ms));
  await settle();
};
const plate = (name: 'mode' | 'model') => $(`[data-chip="${name}"]`);
const rows = () => all('[role="menuitemradio"]');
const row = (name: string) => {
  const el = rows().find((r) => r.textContent?.trim().startsWith(name));
  if (!el) throw new Error(`no row ${name}`);
  return el;
};

/** What the runtime answers once the test lets it. */
let release: (() => void) | null = null;
function held<T>(data: T): () => Promise<Result<T>> {
  return () => new Promise((done) => (release = () => done({ status: 'ok', data })));
}
const setMode = vi.fn(held<ApplyOutcome>({ applied: 'now', options: null }));
const setOptIn = vi.fn(
  held<BypassResult>({ optIn: true, restartAtNextMessage: false, permissionMode: 'default' }),
);

beforeEach(() => {
  useRuntime({
    ...notConnected,
    available: true,
    sessions: { ...notConnected.sessions, setPermissionMode: setMode, setBypassOptIn: setOptIn },
  });
  app.projects = [project('p1', 'atlas')];
  app.sessions = [chat('s1', 'p1')];
});

afterEach(async () => {
  release?.();
  await cleanup();
  sessions.bypass.cancel();
  sessions.live.delete('s1');
  app.sessions = [];
  app.projects = [];
  release = null;
  vi.clearAllMocks();
  useRuntime(before);
});

async function mount(): Promise<LiveSession> {
  const session = new LiveSession('s1');
  sessions.live.set('s1', session);
  show(SlotHarness, { component: ChatComposer, props: { session, autofocus: false } });
  await settle();
  return session;
}

describe("a chat's plates while a pick is on its way", { timeout: 20_000 }, () => {
  it('a mode picked by keys leaves the focus on the mode plate, which waits until the answer', async () => {
    const session = await mount();
    plate('mode').focus();
    await press('Enter');
    expect(document.activeElement).toBe(row(t('mode.default')));
    await press('ArrowDown');
    expect(document.activeElement).toBe(row(t('mode.acceptEdits')));
    await press('Enter');
    expect(setMode).toHaveBeenCalledWith('s1', 'acceptEdits');
    expect(session.pending).not.toBeNull();
    // On its way: the plate has the focus, says why it waits, and opens nothing.
    expect(rows()).toEqual([]);
    expect(document.activeElement).toBe(plate('mode'));
    expect(plate('mode').hasAttribute('disabled')).toBe(false);
    expect(plate('mode').getAttribute('aria-disabled')).toBe('true');
    expect(plate('mode').getAttribute('aria-description')).toBe(t('composer.why.wait'));
    expect(plate('model').getAttribute('aria-disabled')).toBe('true');
    expect(plate('model').hasAttribute('disabled')).toBe(false);
    await press('Enter');
    expect(rows()).toEqual([]);
    // The answer: the plate is a plate again, the focus still on it.
    release?.();
    await settle();
    expect(session.pending).toBeNull();
    expect(document.activeElement).toBe(plate('mode'));
    expect(plate('mode').getAttribute('aria-disabled')).toBeNull();
    await press('Enter');
    expect(rows().length).toBeGreaterThan(0);
  });

  it('"Turn on" in Bypass\'s question gives the focus back to the mode plate', async () => {
    await mount();
    plate('mode').focus();
    await press('Enter');
    await press('End');
    expect(document.activeElement).toBe(row(t('mode.bypass')));
    await press('Enter');
    const turnOn = $('[data-bypass-confirm]');
    await wait(READ_MS + 50);
    turnOn.focus();
    await trusted(turnOn);
    expect(setOptIn).toHaveBeenCalledWith('s1', true);
    expect(document.querySelector('[data-bypass-confirm]')).toBeNull();
    expect(document.activeElement).toBe(plate('mode'));
    // The opt-in, then the pick of Bypass: the focus stays on the plate through both.
    release?.();
    await settle();
    expect(setMode).toHaveBeenCalledWith('s1', 'bypassPermissions');
    expect(document.activeElement).toBe(plate('mode'));
    release?.();
    await settle();
    expect(document.activeElement).toBe(plate('mode'));
  });

  it("an open menu's rows wait while another pick of the chat is on its way", async () => {
    const session = await mount();
    plate('mode').focus();
    await press('Enter');
    session.pending = 'interrupt';
    await settle();
    const other = row(t('mode.plan'));
    expect(other.getAttribute('aria-disabled')).toBe('true');
    expect(other.getAttribute('aria-description')).toBe(t('composer.why.wait'));
    // The mode that runs is no pick of its own: it says nothing of the wait.
    expect(row(t('mode.default')).getAttribute('aria-description')).toBeNull();
    session.pending = null;
  });
});
