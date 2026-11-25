// W3-04 "Accept", the home composer's account chip over the dev mocks: the chip names the
// chosen account and why; a pick is this draft's only and never writes the global default;
// a signed-out account stays chosen and Send reads "Sign in to <account>"; a pick against a
// "warn" folder rule shows the contradiction line.
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { rowSignIn } from '$lib/accounts/model';
import Composer from '$lib/components/Composer.svelte';
import Home from '$lib/components/Home.svelte';
import { installDevMocks } from '$lib/dev/mocks';
import type { ProfileView } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { accounts, app, sessions, settings } from '$lib/stores';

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
    expect(settings.defaultProfile).toBe(before);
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

describe('honest accounts (profiles.md T2-T4)', () => {
  let views: ProfileView[] = [];
  beforeAll(async () => {
    // The dev mocks' accounts in every sign-in state, removed "Retired" included; their
    // `list_profiles` lists the removed account too, as the real one does.
    await installDevMocks('accounts');
    await app.load();
    await accounts.load();
    views = accounts.views;
  });

  it('never lists a removed account or makes it the default', async () => {
    expect(app.profiles.some((p) => p.id === 'mockgone')).toBe(true);
    expect(accounts.live.map((v) => v.profile.id)).not.toContain('mockgone');
    expect(accounts.defaultView('mockgone')?.profile.id).toBe('mockwork');
    const before = settings.defaultProfile;
    await settings.set('ui.defaultProfile', 'mockgone');
    expect(show(Composer)).not.toContain(views.find((v) => v.profile.id === 'mockgone')?.profile.label);
    await settings.set('ui.defaultProfile', before);
  });

  it('reads an expired or signed-out account as "Sign in", from the live view', () => {
    // The pinned "Old laptop" is signed out now: its pin does not make it "Signed in".
    const old = views.find((v) => v.profile.id === 'mockold1');
    expect(old?.profile.identityPin).not.toBeNull();
    for (const state of ['needsSignIn', 'signedOut', 'mismatch', 'identityChanged'] as const)
      expect(rowSignIn({ signIn: state, removed: false })).toBe('signIn');
    expect(rowSignIn({ signIn: 'signedIn', removed: false })).toBe('signedIn');
  });

  it('shows "Add an account" when only removed accounts remain', () => {
    expect(show(Home)).not.toContain('Add an account to start');
    accounts.views = views.map((v) => ({ ...v, removed: true }));
    try {
      expect(show(Home)).toContain('Add an account to start');
    } finally {
      accounts.views = views;
    }
  });
});
