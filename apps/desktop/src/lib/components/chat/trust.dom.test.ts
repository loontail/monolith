// The trust gate in a DOM (docs/design/redesign/chat.md 2.16): "Trust" takes a click only once the
// list it applies to was on screen 700 ms: a list that arrives after the dialog opened, and one that
// changed while it was open, settle again from there.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, cleanup, settle, show, trusted } from '$lib/components/ui/dom';
import { notConnected, runtime, useRuntime } from '$lib/runtime';
import type { Result, TrustStatus } from '$lib/runtime/types';
import { app, sessions } from '$lib/stores';
import { project } from '$lib/testing';
import TrustDialog from './TrustDialog.svelte';

const before = runtime();
const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const wait = async (ms: number) => {
  await new Promise((done) => setTimeout(done, ms));
  await settle();
};
const status = (fingerprint: string, hook: string): TrustStatus => ({
  trusted: false,
  fingerprint,
  items: [
    {
      kind: 'hook',
      name: 'PreToolUse',
      detail: `command: ${hook}`,
      source: '.claude\\settings.json',
      warning: null,
      blocking: false,
      applies: 'now',
      flags: [],
    },
  ],
  blocking: false,
  changed: false,
  folder: 'C:\\src\\atlas',
});
const accept = () => $('[data-trust-accept]') as HTMLButtonElement;

/** The status the next read gives, once the test lets it go. */
let release: ((s: Result<TrustStatus>) => void) | null = null;
let accepted: ReturnType<typeof vi.fn<(p: string, f: string) => Promise<Result<TrustStatus>>>>;

beforeEach(() => {
  accepted = vi.fn(async (_p: string, f: string) => ok({ ...status(f, 'lint.cmd'), trusted: true }));
  useRuntime({
    ...notConnected,
    available: true,
    trust: {
      status: () => new Promise((done) => (release = done)),
      accept: accepted,
      revoke: vi.fn(async () => ok(null)),
    },
  } as typeof notConnected);
  app.projects = [project('p1', 'atlas')];
  show(TrustDialog, {});
});

afterEach(async () => {
  sessions.cancelTrust();
  await cleanup();
  release = null;
  app.projects = [];
  useRuntime(before);
});

describe('the trust gate', { timeout: 20_000 }, () => {
  it('settles from the moment its list is on screen, not from when it opened', async () => {
    sessions.askTrust('p1', 'start', async () => {});
    await settle();
    expect($('[data-trust-dialog]').textContent).toContain('Trust atlas?');
    expect(accept().disabled).toBe(true);
    // The folder took long to read: the dialog stood open, loading, longer than the settle time.
    await wait(800);
    release?.(ok(status('fp1', 'lint.cmd')));
    await settle();
    expect($('[data-trust-dialog]').textContent).toContain('lint.cmd');
    // A trust starts the language servers that are on too, and the dialog says so (ADR 0020).
    expect($('[data-trust-servers]').textContent).toContain('can run this folder’s code');
    expect(accept().disabled).toBe(true);
    await trusted(accept());
    expect(accepted).not.toHaveBeenCalled();
    await wait(750);
    expect(accept().disabled).toBe(false);
    await trusted(accept());
    expect(accepted.mock.calls.map((c) => c[1])).toEqual(['fp1']);
  });

  it('settles again when what the folder runs changed while it was open', async () => {
    sessions.askTrust('p1', 'start', async () => {});
    await settle();
    release?.(ok(status('fp1', 'lint.cmd')));
    await wait(750);
    // The first Trust is refused: the folder runs something else now, and the dialog shows it.
    accepted.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'trustChanged', message: 'The folder changed' },
    });
    await trusted(accept());
    release?.(ok(status('fp2', 'deploy.cmd')));
    await settle();
    expect($('[data-trust-dialog]').textContent).toContain('deploy.cmd');
    expect(accept().disabled).toBe(true);
    await trusted(accept());
    expect(accepted.mock.calls.map((c) => c[1])).toEqual(['fp1']);
    await wait(750);
    await trusted(accept());
    expect(accepted.mock.calls.map((c) => c[1])).toEqual(['fp1', 'fp2']);
  });
});
