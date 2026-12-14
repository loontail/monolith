// DEV ONLY. Accounts of the dev mocks: in every sign-in state, what they do on screen (rename, sign
// out, remove, sign in again), linking a new one in every way that can go. Nothing here is real
// data; paths use placeholders.

import { AVATAR_COLORS, checkedSign, paletteColor, PLAIN_SIGN } from '@monolith/design-system/identity';
import type { Profile_Serialize } from '$lib/ipc/bindings';
import type { LinkRun, SignInHandler, SignInMode, SignInRun } from '$lib/runtime/ports';
import { BufferedTerminal } from '$lib/runtime/terminal';
import type { AccountLook, AccountPlan, LinkEnd, ProfileView, SignInState } from '$lib/runtime/types';
import { encode, loginScreen } from '../sampleAnsi';
import { fail, later, ok, okData, wait, type MockArea } from './registry';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The plans the mocks use, as the core maps them. */
export const PLAN = {
  max: { word: 'max', label: 'Max', kind: 'personal' },
  pro: { word: 'pro', label: 'Pro', kind: 'personal' },
  team: { word: 'team', label: 'Team', kind: 'organization' },
} as const satisfies Record<string, AccountPlan>;

export function mockProfile(
  id: string,
  label: string,
  color: string,
  pinned: boolean,
  now: number,
): Profile_Serialize {
  return {
    id,
    providerId: 'claude',
    label,
    color,
    homeDir:
      id === 'default' ? null : `C:\\Users\\<user>\\AppData\\Local\\Monolith-dev\\profiles\\${id}\\claude`,
    identityPin: pinned
      ? {
          authMethod: 'claude.ai',
          configDirectory: `C:\\Users\\<user>\\AppData\\Local\\Monolith-dev\\profiles\\${id}\\claude`,
          organizationId: null,
          emailHash: null,
          pinnedAt: now - 3 * DAY,
        }
      : null,
    createdAt: now - 10 * DAY,
  };
}

export function mockView(
  profile: Profile_Serialize,
  signIn: SignInState,
  now: number,
  extra: Partial<ProfileView> = {},
): ProfileView {
  return {
    profile,
    signIn,
    message: null,
    wrongKind: false,
    loginExpiresAt: signIn === 'signedIn' ? now + 40 * DAY : null,
    checkedAt: now - 5 * MINUTE,
    sameAccountAs: [],
    removed: false,
    runningSessions: 0,
    loginTerminal: null,
    pendingIdentity: null,
    plan: null,
    glyph: 'initial',
    emoji: null,
    letters: null,
    continueTo: [],
    email: null,
    organization: null,
    ...extra,
  };
}

export function baseViews(
  now: number,
  accounts: boolean,
  flags: ReadonlySet<string> = new Set(),
): ProfileView[] {
  const views = [
    mockView(
      mockProfile('mockwork', 'Work', '#2f6fd0', true, now),
      flags.has('work-signedout') ? 'signedOut' : 'signedIn',
      now,
      { plan: PLAN.team },
    ),
    mockView(mockProfile('mockhome', 'Personal', '#b03f8e', true, now), 'signedIn', now, { plan: PLAN.max }),
  ];
  if (flags.has('one-account')) return views.slice(0, 1);
  if (!accounts) return views;
  return [
    ...views,
    mockView(mockProfile('mockold1', 'Old laptop', '#8457c9', true, now), 'signedOut', now),
    mockView(mockProfile('mockapi1', 'Console', '#5a5fd0', true, now), 'mismatch', now, {
      wrongKind: true,
      message: 'the CLI reports sign-in method "api_key"',
    }),
    mockView(mockProfile('mockgone', 'Retired', '#677181', false, now), 'signedOut', now, { removed: true }),
  ];
}

/** What the `acc-` flags make of the first account (Claude Personal in the world `ref`). */
function flagged(views: ProfileView[], flags: ReadonlySet<string>, now: number): ProfileView[] {
  if (flags.has('acc-none')) return [];
  const some = flags.has('acc-one') ? views.slice(0, 1) : views;
  // As the recorded 2.1.331 sessions report an account: no e-mail and no organization.
  const list = flags.has('acc-real') ? some.map((v) => ({ ...v, email: null, organization: null })) : some;
  const first = list[0];
  if (!first) return list;
  const over: Partial<ProfileView> = {};
  if (flags.has('acc-signedout')) Object.assign(over, { signIn: 'signedOut', loginExpiresAt: null });
  if (flags.has('acc-apikey'))
    Object.assign(over, { signIn: 'mismatch', wrongKind: true, loginExpiresAt: null });
  if (flags.has('acc-changed'))
    Object.assign(over, { signIn: 'identityChanged', pendingIdentity: 'mock-fingerprint' });
  if (flags.has('acc-expiring')) Object.assign(over, { loginExpiresAt: now + 8 * DAY });
  if (flags.has('acc-nodate')) Object.assign(over, { loginExpiresAt: null });
  if (flags.has('acc-noplan')) Object.assign(over, { plan: null });
  if (flags.has('acc-nofacts')) Object.assign(over, { email: null, organization: null });
  if (flags.has('acc-running')) Object.assign(over, { runningSessions: 2 });
  if (flags.has('acc-same') && list[1]) Object.assign(over, { sameAccountAs: [list[1].profile.id] });
  let profile = first.profile;
  if (flags.has('acc-long')) profile = { ...profile, label: 'Claude account of the western office' };
  // As the core sees it (extcli::is_own_setup): an account without a folder of its own.
  if (flags.has('acc-own-setup')) profile = { ...profile, homeDir: null };
  if (profile !== first.profile) Object.assign(over, { profile });
  if (flags.has('acc-removed'))
    Object.assign(over, { removed: true, signIn: 'signedOut', loginExpiresAt: null, runningSessions: 0 });
  return [{ ...first, ...over }, ...list.slice(1)];
}

/** The CLI's sign-in of the mocks: what it says, and when. */
class MockSignIn {
  #live = true;

  constructor(
    readonly flags: ReadonlySet<string>,
    readonly on: SignInHandler,
    /** It worked. */
    readonly works: () => void,
  ) {}

  /** The browser's: it ends as the flags say, by itself; `link-wait`: never. */
  run(mode: SignInMode): SignInRun {
    const terminal = mode.mode === 'console' ? this.#console() : null;
    if (!terminal && !this.flags.has('link-wait')) later(900, () => this.#end());
    return { terminal, cancel: () => (this.#live = false) };
  }

  #end(): void {
    if (!this.#live) return;
    this.on({ type: 'exited', exitCode: 0 });
    if (this.flags.has('link-checking')) return;
    later(500, () => {
      if (!this.#live) return;
      const ends: [flag: string, code: LinkEnd, message: string | null][] = [
        ['link-notfinished', 'notFinished', null],
        ['link-apikey', 'wrongKind', null],
        ['link-refused', 'refused', null],
        ['link-fail', 'failed', 'Claude Code printed no readable JSON.'],
      ];
      const end = ends.find(([flag]) => this.flags.has(flag));
      if (end) this.on({ type: 'linkEnded', code: end[1], message: end[2] });
      else this.works();
    });
  }

  /** The console: Enter in it signs in. */
  #console(): BufferedTerminal {
    const terminal: BufferedTerminal = new BufferedTerminal(
      {
        write: (data) => {
          if (!data.includes('\r')) terminal.push(encode(data));
          else {
            terminal.push(encode('\r\n\x1b[32mSigned in (mock).\x1b[0m\r\n'));
            later(300, () => this.#end());
          }
        },
        resize: () => {},
        close: () => (this.#live = false),
      },
      'mock-login',
    );
    later(300, () => terminal.push(encode(loginScreen())));
    return terminal;
  }
}

export const accounts: MockArea = {
  flags: {
    accounts: 'accounts in every sign-in state',
    'one-account': 'a single account',
    'work-signedout': 'Work, the account of most projects, is signed out',
    'acc-none': 'no account',
    'acc-one': 'the first account alone',
    'acc-signedout': 'the first account is signed out',
    'acc-apikey': 'the first account is signed in with an API key',
    'acc-changed': 'the first account is signed in as another one now',
    'acc-expiring': "the first account's sign-in ends soon",
    'acc-nodate': "no date of the first account's sign-in is known",
    'acc-noplan': "the first account's plan is not known",
    'acc-nofacts': "the first account's e-mail and organization are not known in this run",
    'acc-real':
      'every account as the recorded 2.1.331 sessions report it: no e-mail or organization (a check names none either), the Week window alone',
    'acc-folder-fails': "an account's folder cannot be opened",
    'acc-running': 'two chats of the first account run',
    'acc-same': 'the first two accounts are one sign-in',
    'acc-long': 'the first account has a long name',
    'acc-own-setup': "the first account has no folder of its own: it uses the user's own setup",
    'acc-removed': 'the first account was removed; its chats stay',
    'acc-loading': 'the accounts are never read',
    'acc-failed': 'the accounts cannot be read',
    'acc-refused': 'signing out and removing are refused',
    'link-wait': 'the sign-in waits in the browser for ever',
    'link-checking': 'the check after the sign-in never ends',
    'link-notfinished': 'the sign-in ends without one',
    'link-apikey': 'the sign-in is an API key',
    'link-refused': 'the organization does not allow the sign-in',
    'link-fail': 'the sign-in cannot be checked',
    'link-taken': 'the core says that the name is taken',
    'link-later': 'a cancelled link cannot be signed out now',
    memory: 'the first project was used with the last account',
  },
  init: (world) => {
    world.views = world.flags.has('empty')
      ? []
      : flagged(baseViews(world.now, world.flags.has('accounts'), world.flags), world.flags, world.now);
  },
  // With one account, every chat is that account's (after the areas added theirs).
  seed: (world) => {
    if (world.flags.has('one-account')) for (const c of world.chats) c.profileId = 'mockwork';
  },
  reference: (world) => {
    world.views = flagged(world.views, world.flags, world.now);
  },
  api: (world) => ({
    // The file manager opens beside the app; nothing of the folder is read.
    profileOpenFolder: async (profileId) => {
      await wait(150);
      const view = world.viewOf(profileId);
      const error = (kind: 'notFound' | 'platform', code: string | null, message: string) => ({
        status: 'error' as const,
        error: { kind, code, message },
      });
      if (!view) return error('notFound', null, 'No such account.');
      if (world.flags.has('acc-folder-fails'))
        return error('platform', 'notShown', 'the folder could not be opened');
      return okData(null);
    },
  }),
  runtime: (world) => {
    const handlers = new Set<(id: string) => void>();
    const changed = (id: string) => handlers.forEach((handler) => handler(id));
    const put = (id: string, over: Partial<ProfileView>) => {
      const view = world.viewOf(id);
      if (!view) return fail('notFound', 'No such account.', 'notFound');
      const next = { ...view, ...over };
      world.views = world.views.map((v) => (v.profile.id === id ? next : v));
      changed(id);
      return ok(next);
    };
    const refuse = () =>
      world.flags.has('acc-refused')
        ? fail('stillSignedIn', 'Claude Code still reports a sign-in after signing out')
        : null;
    const signedIn = (id: string): Partial<ProfileView> => {
      const view = world.viewOf(id);
      const { label, color } = view?.profile ?? { label: '', color: '' };
      // What the CLI's `auth status` says of it; with `acc-nofacts` or `acc-real` it says nothing.
      const none = world.flags.has('acc-nofacts') || world.flags.has('acc-real');
      const name = label
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, '.')
        .replace(/^\.|\.$/gu, '');
      return {
        signIn: 'signedIn',
        wrongKind: false,
        message: null,
        pendingIdentity: null,
        // With `acc-real` the CLI names no end of the login: the core keeps the date it knew.
        loginExpiresAt: world.flags.has('acc-real') ? (view?.loginExpiresAt ?? null) : world.now + 33 * DAY,
        profile: mockProfile(id, label, color, true, world.now),
        email: view?.email ?? (none ? null : `${name || 'account'}@example.com`),
        organization: view?.organization ?? null,
      };
    };
    /** The link in progress. */
    let link: { id: string; label: string; look: AccountLook; run: SignInRun | null } | null = null;

    /** As the core checks a look: one of the accounts' colours and one of the signs. */
    const lookOk = (look: AccountLook) =>
      paletteColor(look.color) !== undefined && checkedSign(look.glyph, look.emoji, look.letters) !== null;

    const runLink = (
      id: string,
      label: string,
      look: AccountLook,
      mode: SignInMode,
      on: SignInHandler,
    ): LinkRun => {
      link?.run?.cancel();
      const signIn = new MockSignIn(world.flags, on, () => {
        const profileId = `mocknew${world.nextId()}`;
        const profile = mockProfile(profileId, label, look.color.toLowerCase(), true, world.now);
        const view = mockView(profile, 'signedIn', world.now, {
          plan: PLAN.pro,
          ...(checkedSign(look.glyph, look.emoji, look.letters) ?? PLAIN_SIGN),
          ...(world.flags.has('link-same') && world.views[0]
            ? { sameAccountAs: [world.views[0].profile.id] }
            : {}),
        });
        world.views = [...world.views, view];
        link = null;
        on({ type: 'linked', profile: view });
        changed(profileId);
      });
      const run = signIn.run(mode);
      link = { id, label, look, run };
      return { ...run, linkId: id };
    };

    return {
      profiles: {
        list: async () => {
          if (world.flags.has('acc-loading')) await new Promise(() => {});
          return world.flags.has('acc-failed')
            ? fail('storage', 'the database is locked', 'storage')
            : ok(world.views);
        },
        projectAccounts: async () => {
          const project = world.projects[0];
          const account = world.views.at(-1);
          return ok(
            world.flags.has('memory') && project && account ? { [project.id]: account.profile.id } : {},
          );
        },
        onChanged: (handler) => {
          handlers.add(handler);
          return () => handlers.delete(handler);
        },
        linkStart: async (label, look, mode, on) => {
          await wait(200);
          if (world.flags.has('link-taken')) return fail('labelTaken', 'another account has this name');
          if (!lookOk(look)) return fail('lookInvalid', 'no colour or sign of an account', 'invalidValue');
          if (link) return fail('linkRunning', 'another account is being linked');
          return ok(runLink(`link-${world.nextId()}`, label, look, mode, on));
        },
        linkRetry: async (linkId, mode, on) => {
          await wait(200);
          if (link?.id !== linkId) return fail('noLink', 'this link is not in progress any more');
          return ok(runLink(linkId, link.label, link.look, mode, on));
        },
        linkCancel: async () => {
          link?.run?.cancel();
          link = null;
          return world.flags.has('link-later')
            ? fail('linkCleanupLater', 'Claude Code did not answer in time')
            : ok(null);
        },
        linkStatus: async () => ok(null),
        signIn: async (profileId, mode, stopChats, on) => {
          await wait(200);
          if (stopChats) put(profileId, { runningSessions: 0 });
          const signIn = new MockSignIn(world.flags, on, () => {
            const next = put(profileId, signedIn(profileId));
            if (next.status === 'ok') on({ type: 'signIn', profile: next.data });
          });
          return ok(signIn.run(mode));
        },
        signInAttach: async () => fail('terminalClosed', 'No such terminal.', 'notFound'),
        checkSignIn: async (profileId) => {
          await wait(300);
          return put(profileId, signedIn(profileId));
        },
        rename: async (profileId, label) => {
          const view = world.viewOf(profileId);
          return put(profileId, view ? { profile: { ...view.profile, label } } : {});
        },
        setLook: async (profileId, look) => {
          const view = world.viewOf(profileId);
          // The colour it has is one, also where the list has it no more.
          const own = { ...look, color: AVATAR_COLORS[0] ?? look.color };
          const same = view?.profile.color.toLowerCase() === look.color.toLowerCase();
          if (!lookOk(same ? own : look))
            return fail('lookInvalid', 'no colour or sign of an account', 'invalidValue');
          if (view?.removed) return fail('profileRemoved', 'the account was removed');
          const color = look.color.toLowerCase();
          const sign = checkedSign(look.glyph, look.emoji, look.letters) ?? PLAIN_SIGN;
          return put(profileId, view ? { profile: { ...view.profile, color }, ...sign } : {});
        },
        logout: async (profileId) => {
          await wait(300);
          return (
            refuse() ?? put(profileId, { signIn: 'signedOut', loginExpiresAt: null, runningSessions: 0 })
          );
        },
        remove: async (profileId) => {
          await wait(300);
          const refused = refuse();
          if (refused) return refused;
          world.views = world.views.filter((v) => v.profile.id !== profileId);
          changed(profileId);
          return ok(null);
        },
      },
    };
  },
};
