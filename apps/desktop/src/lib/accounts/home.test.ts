// W3-04 "Accept", the home composer's account chip over the dev mocks: the chip names the
// chosen account and why; a pick is this draft's only and never writes the global default;
// a signed-out account stays chosen and Send reads "Sign in to <account>"; a pick against a
// "warn" folder rule shows the contradiction line; the sidebar shows avatars with two
// accounts and hides them with one; each row's accessible name is "title, account, state".
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import ChatRow from '$lib/components/ChatRow.svelte';
import Composer from '$lib/components/Composer.svelte';
import { installDevMocks } from '$lib/dev/mocks';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { accounts, app, sessions, settings } from '$lib/stores';
import { chat } from '$lib/testing';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;
const chipLabel = (html: string) => /aria-label="(Account: [^"]*)"/u.exec(html)?.[1] ?? null;

describe('the home account chip (profiles.md 3.2)', () => {
  beforeAll(async () => {
    // Work (Team) and Personal (Max); folder rules C:\src\monolith\** -> Work (warn) and
    // C:\src\** -> Personal; the latest chat of "monolith" runs under Work.
    await installDevMocks('account-rules');
    await app.load();
    await accounts.load();
  });
  afterEach(() => {
    sessions.home.accountPick = null;
    sessions.home.keptPick = null;
    vi.restoreAllMocks();
  });

  it('names the chosen account and why', () => {
    const html = show(Composer);
    expect(chipLabel(html)).toBe('Account: Work, Folder rule C:\\src\\monolith\\**');
    expect(html).toContain('data-account-reason="rule"');
    expect(html).not.toContain('data-account-contradiction');
  });

  it('a pick is this draft’s only: it never writes the global default', async () => {
    const spy = vi.spyOn(settings, 'set');
    const before = settings.defaultProfile;
    sessions.home.pickAccount('mockhome');
    const html = show(Composer);
    expect(chipLabel(html)).toBe('Account: Personal, Picked for this chat');
    expect(settings.defaultProfile).toBe(before);
    expect(spy).not.toHaveBeenCalled();
    // The draft's start ends the pick; the next draft resolves again.
    const request = sessions.home.draftRequest('mockp1', 'mockhome', 'default');
    request.onStarted?.('s-new');
    expect(sessions.home.accountPick).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('starts in the mode of Settings, General, until the draft has its own', async () => {
    const modeOf = (html: string) => /aria-label="Permission mode: ([^"]*)"/u.exec(html)?.[1];
    expect(modeOf(show(Composer))).toBe('Manual');
    await settings.set('chat.defaultPermission', 'plan');
    expect(modeOf(show(Composer))).toBe('Plan');
    sessions.home.setOptions({ permissionMode: 'acceptEdits' });
    expect(modeOf(show(Composer))).toBe('Accept edits');
    // The chat starts in what the composer shows; the next draft starts over.
    const request = sessions.home.draftRequest('mockp1', 'mockhome', 'acceptEdits');
    expect(request.options.permissionMode).toBe('acceptEdits');
    request.onStarted?.('s-new');
    expect(modeOf(show(Composer))).toBe('Plan');
    await settings.set('chat.defaultPermission', 'default');
  });

  it('a pick against a "warn" rule shows the line, which changes nothing by itself', () => {
    sessions.home.pickAccount('mockhome');
    const html = show(Composer);
    expect(html).toContain('data-account-contradiction');
    expect(html).toContain(
      '“monolith” is set to use Work (folder rule C:\\src\\monolith\\**). This chat will run under Personal and its data terms.',
    );
    expect(html).toContain('Use Work');
    expect(html).toContain('Keep Personal');
    expect(chipLabel(html)).toBe('Account: Personal, Picked for this chat');
    sessions.home.keepPick('mockp1:mockhome');
    expect(show(Composer)).not.toContain('data-account-contradiction');
  });
});

describe('a signed-out choice stays (profiles.md 3.9)', () => {
  beforeAll(async () => {
    await installDevMocks('work-signedout');
    await app.load();
    await accounts.load();
  });

  it('stays chosen, is labelled, and Send reads "Sign in to <account>"', () => {
    const html = show(Composer);
    expect(chipLabel(html)).toBe('Account: Work, Last used in this project');
    expect(html).toContain('data-home-account="mockwork"');
    expect(html).toContain('<span class="sr-only">Sign in</span>');
    expect(html).toContain('data-send-action');
    expect(html).toContain('Sign in to Work');
    // Personal is signed in, and still not chosen.
    expect(html).not.toContain('data-home-account="mockhome"');
  });
});

describe('sidebar avatars (profiles.md 3.7)', () => {
  it('show with two accounts, and the row reads "title, account, state"', async () => {
    await installDevMocks('');
    await app.load();
    await accounts.load();
    const html = show(ChatRow, {
      item: chat('a1', 'mockp1', { profileId: 'mockhome' }, 0, { profileLabel: 'Personal' }),
    });
    expect(html).toContain('data-account-avatar="mockhome"');
    expect(html).toMatch(/class="sr-only">Chat a1, Personal, Idle</u);
    expect(html).toMatch(/aria-labelledby="[^"]+-name [^"]+-glyphs [^"]+-trailing"/u);
  });

  it('hide with one account', async () => {
    await installDevMocks('one-account');
    await app.load();
    await accounts.load();
    app.sessions = app.sessions.filter((c) => c.session.profileId === 'mockwork');
    expect(accounts.live.map((v) => v.profile.id)).toEqual(['mockwork']);
    const html = show(ChatRow, { item: chat('a1', 'mockp1', { profileId: 'mockwork' }) });
    expect(html).not.toContain('data-account-avatar');
    // The account still reaches a screen reader.
    expect(html).toMatch(/class="sr-only">Chat a1, Work, Idle</u);
  });
});
