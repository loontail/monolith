// The CLI's sign-in in a console (docs/design/redesign/accounts-settings.md 2.6) in a DOM: the console
// has the focus and every key but Esc is the CLI's; Esc is the dialog's, which it cancels as Cancel
// does, so the keyboard is never caught in it. Linking leaves no account then.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ACCOUNT } from '$lib/dev/mocks/reference';
import { accounts, link } from '$lib/stores';
import { $, all, cleanup, settle, show } from '../ui/dom';
import LinkAccountDialog from './LinkAccountDialog.svelte';
import SignInDialog from './SignInDialog.svelte';

beforeAll(async () => {
  await installDevMocks('ref');
  await accounts.load();
}, 60_000);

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
});

afterEach(async () => {
  link.cancel();
  await cleanup();
  vi.restoreAllMocks();
});

/** "Use a console", until its terminal is there; what the CLI is sent. */
async function inConsole(): Promise<{ console: HTMLElement; typed: string[] }> {
  link.askConsole();
  await vi.waitFor(() => expect(link.terminal).not.toBeNull(), { timeout: 5000 });
  const typed: string[] = [];
  const source = link.terminal;
  if (!source) throw new Error('no console');
  const write = source.write.bind(source);
  vi.spyOn(source, 'write').mockImplementation((data: string) => {
    typed.push(data);
    write(data);
  });
  const console = await vi.waitFor(() => $('.xterm-helper-textarea'), { timeout: 5000 });
  await settle();
  return { console, typed };
}

const key = (target: HTMLElement, name: string, code: string, keyCode: number) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, code, keyCode, bubbles: true }));

describe('the console of a sign-in', () => {
  it('of Link an AI account: Tab is the CLI’s, Esc cancels and leaves no account', async () => {
    const before = accounts.live.length;
    show(LinkAccountDialog, {});
    link.open();
    await settle();
    expect(all('[data-link-account]')).toHaveLength(1);
    const { console, typed } = await inConsole();
    expect(document.activeElement).toBe(console);
    key(console, 'Tab', 'Tab', 9);
    await settle();
    expect(typed).toContain('\t');
    expect(all('[data-link-account]')).toHaveLength(1);
    key(console, 'Escape', 'Escape', 27);
    await settle();
    expect(typed).not.toContain('\x1b');
    expect([link.kind, all('[data-link-account]').length]).toEqual([null, 0]);
    await accounts.reload();
    expect(accounts.live).toHaveLength(before);
  });

  it('of Sign in again: Esc ends the sign-in, as Cancel does', async () => {
    show(SignInDialog, {});
    link.again(ACCOUNT.P);
    await settle();
    expect(all(`[data-sign-in-again="${ACCOUNT.P}"]`)).toHaveLength(1);
    const { console } = await inConsole();
    key(console, 'Escape', 'Escape', 27);
    await settle();
    expect([link.kind, all('[data-sign-in-again]').length]).toEqual([null, 0]);
  });
});
