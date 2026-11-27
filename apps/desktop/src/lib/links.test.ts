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
    // In Monolith's browser too, once the core said it would show the page.
    prompt.pane = { open: vi.fn(), check: async () => true };
    prompt.request('https://tracker.example.com/connect', { then });
    await Promise.resolve();
    await Promise.resolve();
    expect(prompt.here).toBe('yes');
    expect(prompt.confirmPane()).toBe(true);
    expect(then).toHaveBeenCalledTimes(2);
    // A link put aside while its open ran: what it would have gone on to do never runs.
    let opened: () => void = () => {};
    openExternalUrl.mockImplementationOnce(
      () => new Promise((done) => (opened = () => done({ status: 'ok', data: null }))),
    );
    prompt.request('https://tracker.example.com/connect', { then });
    const late = prompt.confirm();
    prompt.cancel();
    opened();
    expect(await late).toBe(true);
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

  it('offers Monolith’s browser only once the core said it would show the page', async () => {
    const { api, openExternalUrl } = fakeApi();
    const prompt = new LinkPrompt(api);
    const shown: string[] = [];
    const asked: string[] = [];
    let answer: (shows: boolean) => void = () => {};
    prompt.pane = {
      open: (url) => shown.push(url),
      check: (url) => {
        asked.push(url);
        return new Promise((done) => (answer = done));
      },
    };
    prompt.request('https://git-scm.com/downloads');
    expect([prompt.here, asked]).toEqual(['checking', ['https://git-scm.com/downloads']]);
    // Not before the answer.
    expect(prompt.confirmPane()).toBe(false);
    answer(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(prompt.here).toBe('yes');
    expect(prompt.confirmPane()).toBe(true);
    expect([shown, prompt.pending, prompt.here]).toEqual([['https://git-scm.com/downloads'], null, 'no']);

    // An AI vendor's site, the policy, a port of the app, no engine: the system browser alone.
    prompt.request('https://code.claude.com/docs/en/setup');
    answer(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(prompt.here).toBe('no');
    expect(prompt.confirmPane()).toBe(false);
    expect(await prompt.confirm()).toBe(true);
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith('https://code.claude.com/docs/en/setup');
    expect(shown).toHaveLength(1);
  });

  it('asks nothing for a link a page’s own menu sends to the system browser', async () => {
    const { api } = fakeApi();
    const prompt = new LinkPrompt(api);
    const check = vi.fn(async () => true);
    prompt.pane = { open: () => {}, check };
    prompt.request('https://example.com/', { pane: false });
    expect([prompt.pending?.pane, prompt.here]).toEqual([false, 'no']);
    expect(prompt.confirmPane()).toBe(false);
    expect(check).not.toHaveBeenCalled();
  });

  it('takes no late answer about a link that is no longer shown', async () => {
    const { api } = fakeApi();
    const prompt = new LinkPrompt(api);
    const answers: ((shows: boolean) => void)[] = [];
    prompt.pane = { open: () => {}, check: () => new Promise((done) => answers.push(done)) };
    prompt.request('https://a.example/');
    prompt.request('https://b.example/');
    answers[0]?.(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(prompt.here).toBe('checking');
    prompt.cancel();
    answers[1]?.(true);
    await Promise.resolve();
    await Promise.resolve();
    expect([prompt.pending, prompt.here]).toEqual([null, 'no']);
  });

  it('takes no late answer of the system browser for a dialog that went', async () => {
    type Answer = Awaited<ReturnType<LinkApi['openExternalUrl']>>;
    const answers: ((result: Answer) => void)[] = [];
    const openExternalUrl = vi.fn<LinkApi['openExternalUrl']>(
      () => new Promise<Answer>((done) => answers.push(done)),
    );
    const prompt = new LinkPrompt({ openExternalUrl });
    // Cancelled while the system browser is asked: its failure is nobody's.
    prompt.request('https://a.example/');
    const a = prompt.confirm();
    expect(prompt.busy).toBe(true);
    prompt.cancel();
    expect([prompt.pending, prompt.busy]).toEqual([null, false]);
    answers[0]?.({ status: 'error', error: { kind: 'platform', message: 'no browser' } });
    expect(await a).toBe(false);
    expect([prompt.pending, prompt.problem, prompt.busy]).toEqual([null, null, false]);

    // Another link shown meanwhile: it is not busy with the first, and the first's end leaves it open.
    prompt.request('https://a.example/');
    const first = prompt.confirm();
    prompt.request('https://b.example/');
    expect(prompt.busy).toBe(false);
    answers[1]?.({ status: 'ok', data: null });
    expect(await first).toBe(true);
    expect([prompt.pending?.url, prompt.problem, prompt.busy]).toEqual(['https://b.example/', null, false]);
    const second = prompt.confirm();
    expect(prompt.busy).toBe(true);
    answers[2]?.({ status: 'ok', data: null });
    expect(await second).toBe(true);
    expect(openExternalUrl.mock.calls).toEqual([
      ['https://a.example/'],
      ['https://a.example/'],
      ['https://b.example/'],
    ]);
    expect([prompt.pending, prompt.busy]).toEqual([null, false]);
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
