// A chat's MCP sign-in on the adopted default login asks once more (D5, W4-07): the core refuses
// it until the user's own, single click on a question that was there to be read.

import { describe, expect, it, vi } from 'vitest';
import { READ_MS } from '$lib/gate.svelte';
import type { McpSignInEvent, SignInHandle } from '$lib/runtime/ports';
import type { Result } from '$lib/runtime/types';
import { ExtensionsStore, SessionExtensions } from '$lib/stores/extensions.svelte';
import type { SessionsContext } from '$lib/stores/sessionParts';
import type { LiveSession } from '$lib/stores/sessions.svelte';

const SOURCES = import.meta.glob<string>('../components/extensions/*.svelte', {
  query: '?raw',
  import: 'default',
  eager: true,
});

function setup(ownSetup: boolean) {
  let now = 10_000;
  let emit: ((e: McpSignInEvent) => void) | null = null;
  const signIn = vi.fn(
    async (
      _session: string,
      _server: string,
      confirmed: boolean,
      onEvent: (e: McpSignInEvent) => void,
    ): Promise<Result<SignInHandle>> => {
      if (ownSetup && !confirmed)
        return {
          status: 'error',
          error: { kind: 'refused', code: 'ownSetupConfirm', message: 'confirm it first' },
        };
      emit = onEvent;
      return { status: 'ok', data: { cancel: () => {} } };
    },
  );
  const ctx = { rt: () => ({ extensions: { signIn } }) } as unknown as SessionsContext;
  const store = new ExtensionsStore(ctx, () => now);
  const part = new SessionExtensions();
  const session = { id: 's1', parts: { extensions: part } } as unknown as LiveSession;
  return {
    store,
    session,
    part,
    signIn,
    confirmed: () => signIn.mock.calls.map((c) => c[2]),
    pass: (ms: number) => (now += ms),
    emit: (e: McpSignInEvent) => emit?.(e),
  };
}

describe('a chat’s MCP sign-in on the default login (D5)', () => {
  it('starts nothing before the question was answered', async () => {
    const s = setup(true);
    await s.store.signIn(s.session, 'docs');
    expect(s.part.signIn).toMatchObject({ server: 'docs', phase: 'ownSetup', confirmed: false });
    expect(s.confirmed()).toEqual([false]);
    s.pass(READ_MS);
    await s.store.confirmSignIn(s.session, { isTrusted: true, detail: 1 });
    expect(s.confirmed()).toEqual([false, true]);
    expect(s.part.signIn).toMatchObject({ phase: 'browser', confirmed: true });
    s.emit({ type: 'exited', exitCode: 0 });
    expect(s.part.signIn?.phase).toBe('ended');
  });

  it('takes no double-click, no early click and no script’s click', async () => {
    const s = setup(true);
    await s.store.signIn(s.session, 'docs');
    const { store, session } = s;
    // The rest of a click sequence that began on the row: at once, and as a slow double-click.
    await store.confirmSignIn(session, { isTrusted: true, detail: 2 });
    s.pass(READ_MS - 1);
    await store.confirmSignIn(session, { isTrusted: true, detail: 1 });
    s.pass(1);
    await store.confirmSignIn(session, { isTrusted: true, detail: 2 });
    await store.confirmSignIn(session, { isTrusted: false, detail: 1 });
    expect(s.confirmed()).toEqual([false]);
    expect(s.part.signIn?.phase).toBe('ownSetup');
    // Closed: the question is gone, and a late click answers nothing.
    store.closeSignIn(session);
    await store.confirmSignIn(session, { isTrusted: true, detail: 1 });
    expect(s.confirmed()).toEqual([false]);
  });

  it('asks again for the next sign-in, and never on a Dardanus account', async () => {
    const own = setup(true);
    await own.store.signIn(own.session, 'docs');
    own.pass(READ_MS);
    await own.store.confirmSignIn(own.session, { isTrusted: true });
    own.store.closeSignIn(own.session);
    await own.store.signIn(own.session, 'other');
    expect(own.part.signIn).toMatchObject({ server: 'other', phase: 'ownSetup' });
    expect(own.confirmed()).toEqual([false, true, false]);
    const work = setup(false);
    await work.store.signIn(work.session, 'docs');
    expect(work.part.signIn?.phase).toBe('browser');
    expect(work.confirmed()).toEqual([false]);
  });

  it('the console carries the same answer, and only the question’s button confirms', () => {
    const dialog = SOURCES['../components/extensions/McpSignInDialog.svelte'] ?? '';
    expect(dialog).toContain('signInConsole(session.id, server, confirmed, size)');
    for (const [file, source] of Object.entries(SOURCES))
      expect(source.includes('confirmSignIn('), file).toBe(file.endsWith('/McpSignInDialog.svelte'));
    expect(dialog).toMatch(/onclick=\{\(e\) => void sessions\.extensions\.confirmSignIn\(session, e\)\}/u);
  });
});
