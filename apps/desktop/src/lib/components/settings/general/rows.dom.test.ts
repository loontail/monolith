// The rows "Window" in a DOM: the switch of "Open when Windows starts" keeps its focus while a change
// is on its way, shows what the system has, and says why a change was refused (ADR 0027).

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { notConnected, useRuntime } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { AutostartView, CommandError, Result } from '$lib/runtime/types';
import WindowRows from './WindowRows.svelte';

/** What the core answers to the next change. */
let answer: (result: Result<AutostartView>) => void;
let asked: boolean[];
let mounted: Record<string, unknown>;

const settle = async (): Promise<void> => {
  await new Promise((done) => setTimeout(done));
  flushSync();
};
const row = (): HTMLElement | null => document.querySelector('[data-setting-row="open-with-windows"]');
function control(): HTMLElement {
  const el = row()?.querySelector<HTMLElement>('[role="switch"]');
  if (!el) throw new Error('the row has no switch');
  return el;
}
/** The text an ARIA reference of the switch points at. */
const said = (by: 'aria-labelledby' | 'aria-describedby'): string | undefined =>
  document.getElementById(control().getAttribute(by) ?? '')?.textContent?.trim();

beforeEach(async () => {
  asked = [];
  const rt: Runtime = {
    ...notConnected,
    lifetime: {
      ...notConnected.lifetime,
      autostart: async () => ({ status: 'ok', data: { on: false, blocked: null } }),
      setAutostart: (on) => {
        asked.push(on);
        return new Promise((resolve) => (answer = resolve));
      },
    },
  };
  useRuntime(rt);
  mounted = mount(WindowRows, { target: document.body });
  await settle();
});
afterEach(async () => {
  await unmount(mounted);
  useRuntime(notConnected);
  document.body.innerHTML = '';
});

describe('"Open when Windows starts"', () => {
  it('waits for the system in its place, and moves when the system did', async () => {
    expect(control().getAttribute('aria-checked')).toBe('false');
    expect(said('aria-labelledby')).toBe('Open when Windows starts');
    control().focus();
    control().click();
    flushSync();
    expect(asked).toEqual([true]);
    expect(control().getAttribute('aria-busy')).toBe('true');
    expect(control().getAttribute('aria-checked')).toBe('false');
    expect(document.activeElement).toBe(control());
    control().click();
    expect(asked).toEqual([true]);

    answer({ status: 'ok', data: { on: true, blocked: null } });
    await settle();
    expect(control().getAttribute('aria-checked')).toBe('true');
    expect(control().hasAttribute('aria-busy')).toBe(false);
    expect(document.activeElement).toBe(control());
  });

  it('stays as it was when Windows refuses, and says why', async () => {
    control().click();
    flushSync();
    const error: CommandError = { kind: 'platform', code: null, message: 'Access is denied.' };
    answer({ status: 'error', error });
    await settle();
    expect(control().getAttribute('aria-checked')).toBe('false');
    expect(said('aria-describedby')).toBe('Windows refused: Access is denied.');
    expect(row()?.querySelector('[role="alert"]')).not.toBeNull();
  });
});
