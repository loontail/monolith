import { describe, expect, it, vi } from 'vitest';
import { checkExternalUrl, MAX_URL_LEN } from './links';
import { LinkPrompt, type LinkApi } from './stores/links.svelte';

describe('checkExternalUrl', () => {
  it('accepts http and https and normalizes the address', () => {
    expect(checkExternalUrl('https://tauri.app')).toEqual({
      ok: true,
      url: 'https://tauri.app/',
      host: 'tauri.app',
      secure: true,
    });
    expect(checkExternalUrl('http://example.com/a?b=c#d')).toMatchObject({ ok: true, secure: false });
  });

  it('shows internationalized hosts in punycode', () => {
    expect(checkExternalUrl('https://пример.рф/')).toMatchObject({ ok: true, host: 'xn--e1afmkfd.xn--p1ai' });
  });

  it.each([
    ['javascript:alert(1)', 'scheme'],
    ['file:///C:/Windows/System32/calc.exe', 'scheme'],
    ['data:text/html,<b>x</b>', 'scheme'],
    ['ms-settings:privacy', 'scheme'],
    ['tauri://localhost/', 'scheme'],
    ['https://user:pw@example.com/', 'credentials'],
    ['https://example.com@evil.example/', 'credentials'],
    ['https://exa mple.com/', 'badCharacters'],
    ['https://example.com/\u202etxt', 'badCharacters'],
    ['https://exa\u200bmple.com/', 'badCharacters'],
    ['https://example.com/\n', 'badCharacters'],
    ['relative/path', 'malformed'],
    ['', 'malformed'],
  ] as const)('refuses %j (%s)', (raw, reason) => {
    expect(checkExternalUrl(raw)).toEqual({ ok: false, reason });
  });

  it('refuses overlong links', () => {
    expect(checkExternalUrl(`https://example.com/${'a'.repeat(MAX_URL_LEN)}`)).toEqual({
      ok: false,
      reason: 'tooLong',
    });
  });
});

function fakeApi(result: Awaited<ReturnType<LinkApi['openExternalUrl']>> = { status: 'ok', data: null }) {
  const openExternalUrl = vi.fn<LinkApi['openExternalUrl']>(async () => result);
  return { api: { openExternalUrl }, openExternalUrl };
}

describe('LinkPrompt', () => {
  it('runs what opening goes on to do only once the address opened, never on Cancel', async () => {
    const { api, openExternalUrl } = fakeApi();
    const prompt = new LinkPrompt(api);
    const then = vi.fn();
    prompt.request('https://tracker.example.com/connect', { then });
    prompt.cancel();
    expect(then).not.toHaveBeenCalled();
    // A failed open does nothing either; the next request without `then` forgets it.
    const failing = new LinkPrompt(
      fakeApi({ status: 'error', error: { kind: 'platform', message: 'no' } }).api,
    );
    failing.request('https://tracker.example.com/connect', { then });
    expect(await failing.confirm()).toBe(false);
    expect(then).not.toHaveBeenCalled();
    prompt.request('https://tracker.example.com/connect', { then });
    prompt.request('https://other.example.com/');
    await prompt.confirm();
    expect(then).not.toHaveBeenCalled();
    prompt.request('https://tracker.example.com/connect', { then });
    expect(await prompt.confirm()).toBe(true);
    expect(openExternalUrl).toHaveBeenCalledWith('https://tracker.example.com/connect');
    expect(then).toHaveBeenCalledTimes(1);
    // In Monolith's browser too.
    prompt.pane = { open: vi.fn() };
    prompt.request('https://tracker.example.com/connect', { then });
    expect(prompt.confirmPane()).toBe(true);
    expect(then).toHaveBeenCalledTimes(2);
  });

  it('opens nothing until the user confirms, then exactly the shown address', async () => {
    const { api, openExternalUrl } = fakeApi();
    const prompt = new LinkPrompt(api);
    expect(prompt.request('https://Example.com/Path?q=1')).toBe(true);
    expect(openExternalUrl).not.toHaveBeenCalled();
    expect(prompt.pending).toEqual({
      url: 'https://example.com/Path?q=1',
      host: 'example.com',
      secure: true,
      pane: true,
    });
    expect(await prompt.confirm()).toBe(true);
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith('https://example.com/Path?q=1');
    expect(prompt.pending).toBeNull();
  });

  it('cancel drops the link without opening it', async () => {
    const { api, openExternalUrl } = fakeApi();
    const prompt = new LinkPrompt(api);
    prompt.request('https://example.com/');
    prompt.cancel();
    expect(await prompt.confirm()).toBe(false);
    expect(openExternalUrl).not.toHaveBeenCalled();
  });

  it('refused links never reach the core', async () => {
    const { api, openExternalUrl } = fakeApi();
    const prompt = new LinkPrompt(api);
    expect(prompt.request('javascript:alert(1)')).toBe(false);
    expect(prompt.pending).toBeNull();
    expect(prompt.problem).toEqual({ kind: 'refused', reason: 'scheme' });
    expect(await prompt.confirm()).toBe(false);
    expect(openExternalUrl).not.toHaveBeenCalled();
  });

  it('a page that Monolith refuses to show opens in the system browser only', async () => {
    const { api, openExternalUrl } = fakeApi();
    const prompt = new LinkPrompt(api);
    const shown: string[] = [];
    prompt.pane = { open: (url) => shown.push(url) };
    prompt.request('https://code.claude.com/docs/en/setup', { pane: false });
    expect(prompt.pending?.pane).toBe(false);
    expect(prompt.confirmPane()).toBe(false);
    expect(shown).toEqual([]);
    expect(prompt.pending).not.toBeNull();
    expect(await prompt.confirm()).toBe(true);
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith('https://code.claude.com/docs/en/setup');
    prompt.request('https://git-scm.com/downloads');
    expect(prompt.confirmPane()).toBe(true);
    expect(shown).toEqual(['https://git-scm.com/downloads']);
  });

  it('keeps the dialog open and reports a failure from the core', async () => {
    const { api } = fakeApi({ status: 'error', error: { kind: 'platform', message: 'no browser' } });
    const prompt = new LinkPrompt(api);
    prompt.request('https://example.com/');
    expect(await prompt.confirm()).toBe(false);
    expect(prompt.pending).not.toBeNull();
    expect(prompt.problem).toEqual({ kind: 'openFailed', message: 'no browser' });
  });
});
