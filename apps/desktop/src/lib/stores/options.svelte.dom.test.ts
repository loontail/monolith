// An account's model catalog (docs/design/redesign/chat.md 2.10): read once where a view asks for it
// in an effect, also when the read finds nothing or fails; again only when the user asks.

import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { notConnected } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { ModelInfo, Result } from '$lib/runtime/types';
import { SessionsStore } from './sessions.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });

function store(models: Runtime['profiles']['models']) {
  const rt: Runtime = { ...notConnected, available: true, profiles: { ...notConnected.profiles, models } };
  return new SessionsStore(
    () => rt,
    { reloadSessions: vi.fn(async () => {}), patchSession: vi.fn(), projectOf: () => 'p1' },
    (run) => void run,
  );
}

/** Lets the reads end and the effects run again, a few times over. */
async function rounds(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await new Promise((done) => setTimeout(done, 0));
    flushSync();
  }
}

describe("an account's model catalog", () => {
  it('is read once by an effect that asks for it, whatever the read found', async () => {
    const models = vi.fn(async (): Promise<Result<ModelInfo[]>> => ok([]));
    const sessions = store(models);
    const stop = $effect.root(() => {
      $effect(() => void sessions.loadProfileModels('a1'));
    });
    flushSync();
    await rounds();
    expect(models).toHaveBeenCalledTimes(1);
    expect(sessions.options.catalogState('a1')).toBeNull();
    stop();
  });

  it('stays failed after a failed read until the user asks again', async () => {
    const models = vi.fn(async (): Promise<Result<ModelInfo[]>> => ({
      status: 'error',
      error: { kind: 'storage', code: 'readFailed', message: 'the catalog could not be read' },
    }));
    const sessions = store(models);
    const stop = $effect.root(() => {
      $effect(() => void sessions.loadProfileModels('a1'));
    });
    flushSync();
    await rounds();
    expect(models).toHaveBeenCalledTimes(1);
    expect(sessions.options.catalogState('a1')).toMatchObject({ message: 'the catalog could not be read' });
    // Try again.
    await sessions.loadProfileModels('a1');
    expect(models).toHaveBeenCalledTimes(2);
    stop();
  });
});
