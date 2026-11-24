// C5 (roadmap §2.1, W2-03): the profile cap's refusal, `profileBusy` and the changed sign-in
// of a chat render no other account and no account action; the cap's one action names the
// same account and carries the approvals sentence (L21). Rendered on the server: what the
// markup holds, without a browser.
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import RefusalCard from './RefusalCard.svelte';
import type { CommandError, IdleChat } from '$lib/runtime/types';

const error = (code: string, message = 'detail'): CommandError => ({ kind: 'refused', code, message });
const idle: IdleChat[] = [
  { sessionId: 's2', title: 'Fix flaky store migration test' },
  { sessionId: 's3', title: '' },
];
/** Words that would offer another account or an account action (C5, hard constraint 5). */
const ACCOUNT_ACTIONS =
  /another account|switch account|move to|continue in|use account|sign in|add an account/iu;

function html(props: Record<string, unknown>): string {
  return render(RefusalCard, { props: { onDismiss: () => {}, ...props } as never }).body;
}
const buttons = (markup: string): string[] =>
  [...markup.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map((m) =>
    (m[1] ?? '')
      .replace(/<[^>]+>/gu, '')
      .replace(/\s+/gu, ' ')
      .trim(),
  );

describe('cap and identity refusals (C5)', () => {
  it('the cap refusal lists the idle chats checked and stops only the same account', () => {
    const markup = html({ error: error('profileCap'), chat: 's1', account: 'Work', idle });
    expect(markup).toContain('This account runs as many chats as it may at once');
    expect(markup).toContain('These chats of Work are idle');
    expect(markup).toContain('Fix flaky store migration test');
    expect(markup).toContain('Untitled chat');
    expect(markup.match(/type="checkbox"/gu)).toHaveLength(2);
    expect(markup.match(/checked/gu)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(markup).toContain('Approvals you gave in these chats will be asked again.');
    expect(buttons(markup).filter((b) => b !== '')).toEqual(['Stop idle chats of Work']);
    expect(markup).not.toMatch(ACCOUNT_ACTIONS);
    expect(markup).not.toContain('Home');
  });

  it('profileBusy and a changed sign-in offer nothing but Dismiss', () => {
    for (const code of ['profileBusy', 'chatIdentityChanged']) {
      const markup = html({
        error: error(code, 'the runtime’s words'),
        chat: 's1',
        account: 'Work',
        idle: [],
      });
      expect(
        buttons(markup).filter((b) => b !== ''),
        code,
      ).toEqual([]);
      expect(markup, code).not.toMatch(ACCOUNT_ACTIONS);
      expect(markup, code).not.toContain('type="checkbox"');
    }
    expect(html({ error: error('profileBusy'), account: 'Work' })).not.toContain('Work');
    expect(html({ error: error('profileBusy') })).toContain('All chats of this account are busy');
    expect(html({ error: error('chatIdentityChanged') })).toContain(
      'This chat started under a different sign-in',
    );
  });

  it('a changed sign-in names only the chat’s own account (W3-04 wording)', () => {
    const markup = html({ error: error('chatIdentityChanged'), chat: 's1', account: 'Work', idle: [] });
    expect(markup).toContain('This chat started under another sign-in of Work');
    expect(markup).toContain('Work is signed in to a different account now than when this chat started');
    expect(markup).toContain('The chat stays readable.');
    expect(markup).not.toMatch(ACCOUNT_ACTIONS);
    expect(buttons(markup).filter((b) => b !== '')).toEqual([]);
  });
});
