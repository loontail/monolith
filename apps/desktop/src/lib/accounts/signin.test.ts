import { describe, expect, it } from 'vitest';
import type { ProfileView } from '$lib/runtime/types';
import { EARLY_MS, signedIn, signedInUntil, signedOut, signInRow, WARN_MS } from './signin';

const DAY = 24 * 60 * 60 * 1000;
const EXPIRES = new Date(2026, 11, 27, 12, 0).getTime();

const view = (over: Partial<ProfileView> = {}) =>
  ({
    signIn: 'signedIn',
    removed: false,
    loginExpiresAt: EXPIRES,
    message: null,
    wrongKind: false,
    pendingIdentity: null,
    plan: { word: 'max', label: 'Max', kind: 'personal' },
    ...over,
  }) as ProfileView;

describe('the sign-in of an account', () => {
  it('lasts until the earlier of the two dates the CLI means', () => {
    expect(EARLY_MS).toBe(3 * DAY);
    expect(signedInUntil(view())).toBe(EXPIRES - 3 * DAY);
    expect(signedInUntil(view({ loginExpiresAt: null }))).toBeNull();
    expect(signedInUntil(view({ signIn: 'signedOut' }))).toBeNull();
    const row = signInRow(view(), EXPIRES - 30 * DAY);
    expect(row).toMatchObject({ text: 'account.signIn.until', params: { date: 'Dec 24' }, tone: 'fg' });
    expect(row.action).toBe('signInAgain');
  });

  it('says how it is signed in: by which plan, through which program', () => {
    expect(signInRow(view(), 0).how).toEqual({
      text: 'account.signIn.how',
      params: { plan: 'Max', program: 'Claude Code' },
    });
    expect(signInRow(view({ loginExpiresAt: null, plan: null }), 0).how).toEqual({
      text: 'account.signIn.howUnknown',
      params: { program: 'Claude Code' },
    });
    for (const signIn of ['signedOut', 'mismatch', 'identityChanged'] as const)
      expect(signInRow(view({ signIn }), 0).how).toBeNull();
  });

  it('names the year of a date in another year: a sign-in that lasts a year never reads as passed', () => {
    const now = new Date(2026, 10, 27, 19, 30).getTime();
    const later = new Date(2027, 10, 27, 12, 0).getTime();
    expect(signInRow(view({ loginExpiresAt: later }), now).params).toEqual({ date: 'Nov 24, 2027' });
    expect(signInRow(view(), now).params).toEqual({ date: 'Dec 24' });
  });

  it('points at the date from ten days before it', () => {
    const until = EXPIRES - EARLY_MS;
    expect(signInRow(view(), until - WARN_MS - 1).tone).toBe('fg');
    expect(signInRow(view(), until - WARN_MS).tone).toBe('attention');
    expect(signInRow(view(), until + DAY).tone).toBe('attention');
  });

  it('says what is the matter otherwise, and offers what helps', () => {
    expect(signInRow(view({ loginExpiresAt: null }), 0)).toMatchObject({
      text: 'account.signIn.in',
      tone: 'fg',
    });
    for (const signIn of ['signedOut', 'needsSignIn'] as const)
      expect(signInRow(view({ signIn }), 0)).toMatchObject({ text: 'account.signIn.out', action: 'signIn' });
    expect(signInRow(view({ signIn: 'mismatch', wrongKind: true }), 0)).toMatchObject({
      text: 'account.signIn.apiKey',
      tone: 'attention',
      detail: null,
    });
    expect(signInRow(view({ signIn: 'mismatch', message: 'redirected by policy' }), 0)).toMatchObject({
      text: 'account.signIn.unusable',
      detail: 'redirected by policy',
    });
    expect(signInRow(view({ signIn: 'identityChanged', pendingIdentity: 'fp' }), 0)).toMatchObject({
      text: 'account.signIn.other',
      action: 'useIt',
    });
  });

  it('is usable only while signed in and not removed', () => {
    expect(signedIn(view())).toBe(true);
    expect(signedIn(view({ removed: true }))).toBe(false);
    expect(signedOut(view({ signIn: 'identityChanged' }))).toBe(true);
    expect(signedOut(view({ removed: true, signIn: 'signedOut' }))).toBe(false);
  });
});
