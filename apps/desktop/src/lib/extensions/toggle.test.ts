// A server's Turn off / Turn on in a chat on the adopted default login asks once more (D5, W4-07):
// the switch goes to the running Claude Code, which may remember it in the user's own setup.

import { describe, expect, it, vi } from 'vitest';
import { EMPTY_CHOICES } from '$lib/chat/events';
import { READ_MS } from '$lib/gate.svelte';
import type { ChoiceAnswer } from '$lib/runtime/ports';
import type { Result } from '$lib/runtime/types';
import { ExtensionsStore, SessionExtensions } from '$lib/stores/extensions.svelte';
import type { SessionsContext } from '$lib/stores/sessionParts';
import type { LiveSession } from '$lib/stores/sessions.svelte';

const SOURCES = import.meta.glob<string>('../components/extensions/*.svelte', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const DONE: ChoiceAnswer = {
  applied: 'now',
  choices: EMPTY_CHOICES,
  pending: false,
  cacheImpact: null,
  skipped: [],
  mcp: { asked: true, nextInMs: 2_000 },
};

function setup(ownSetup: boolean, refusal: string | null = null) {
  let now = 10_000;
  const sent: [string, boolean, boolean][] = [];
  const toggle = vi.fn(
    async (
      _session: string,
      server: string,
      enabled: boolean,
      confirmed: boolean,
    ): Promise<Result<ChoiceAnswer>> => {
      sent.push([server, enabled, confirmed]);
      const code = ownSetup && !confirmed ? 'ownSetupConfirm' : refusal;
      if (code) return { status: 'error', error: { kind: 'refused', code, message: code } };
      return { status: 'ok', data: DONE };
    },
  );
  const ctx = { rt: () => ({ extensions: { toggle } }) } as unknown as SessionsContext;
  const store = new ExtensionsStore(ctx, () => now);
  const part = new SessionExtensions();
  const session = { id: 's1', parts: { extensions: part } } as unknown as LiveSession;
  return { store, session, part, sent, pass: (ms: number) => (now += ms) };
}

describe('a server’s switch on the default login (D5)', () => {
  it('changes nothing before the question was answered, and nothing when it is closed', async () => {
    const { store, session, part, sent, pass } = setup(true);
    expect(await store.toggle(session, 'docs', false)).toBeNull();
    expect(part.toggleAsk).toMatchObject({ server: 'docs', enabled: false });
    // A question, not an error, and the row is free again.
    expect(part.errors.size).toBe(0);
    expect(part.busy.size).toBe(0);
    store.closeToggle(session);
    expect(part.toggleAsk).toBeNull();
    pass(READ_MS);
    expect(await store.confirmToggle(session, { isTrusted: true, detail: 1 })).toBeNull();
    expect(sent).toEqual([['docs', false, false]]);
  });

  it('a click on the question runs exactly what was asked, once, and the next one asks again', async () => {
    const { store, session, part, sent, pass } = setup(true);
    await store.toggle(session, 'docs', false);
    pass(READ_MS);
    expect(await store.confirmToggle(session, { isTrusted: true, detail: 1 })).toEqual(DONE.mcp);
    expect(part.toggleAsk).toBeNull();
    await store.confirmToggle(session, { isTrusted: true, detail: 1 });
    expect(sent).toEqual([
      ['docs', false, false],
      ['docs', false, true],
    ]);
    await store.toggle(session, 'docs', true);
    expect(part.toggleAsk).toMatchObject({ server: 'docs', enabled: true });
    expect(sent.at(-1)).toEqual(['docs', true, false]);
  });

  it('takes no double-click, no early click and no script’s click', async () => {
    const { store, session, part, sent, pass } = setup(true);
    await store.toggle(session, 'docs', false);
    await store.confirmToggle(session, { isTrusted: true, detail: 2 });
    pass(READ_MS - 1);
    await store.confirmToggle(session, { isTrusted: true, detail: 1 });
    pass(1);
    await store.confirmToggle(session, { isTrusted: true, detail: 2 });
    await store.confirmToggle(session, { isTrusted: false, detail: 1 });
    expect(sent).toEqual([['docs', false, false]]);
    expect(part.toggleAsk).not.toBeNull();
    // The row's button again (the second half of its own double-click) starts the wait anew.
    await store.toggle(session, 'docs', false);
    await store.confirmToggle(session, { isTrusted: true, detail: 1 });
    expect(sent.filter((s) => s[2])).toEqual([]);
  });

  it('never asks on a Monolith account, and another refusal stays an error', async () => {
    const work = setup(false);
    expect(await work.store.toggle(work.session, 'docs', false)).toEqual(DONE.mcp);
    expect(work.part.toggleAsk).toBeNull();
    expect(work.sent).toEqual([['docs', false, false]]);
    const locked = setup(false, 'policyLocked');
    await locked.store.toggle(locked.session, 'docs', false);
    expect(locked.part.toggleAsk).toBeNull();
    expect(locked.part.errors.get('docs')?.code).toBe('policyLocked');
  });

  it('only the question’s button confirms, disabled until it was there, with the focus on Cancel', () => {
    for (const [file, source] of Object.entries(SOURCES))
      expect(source.includes('confirmToggle('), file).toBe(file.endsWith('/McpToggleDialog.svelte'));
    const dialog = SOURCES['../components/extensions/McpToggleDialog.svelte'] ?? '';
    expect(dialog).toContain('use:safeFocus');
    expect(dialog.match(/data-safe/gu)).toHaveLength(1);
    expect(dialog).toMatch(/disabled=\{!ask\.gate\.armed\}\s+onclick=\{\(e\) => void change\(e\)\}/u);
  });
});
