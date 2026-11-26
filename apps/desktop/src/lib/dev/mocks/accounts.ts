// DEV ONLY. Accounts of the dev mocks: in every sign-in state, what they do on screen (rename, sign
// out, remove, sign in again), linking a new one in every way that can go, and "Continue in a
// terminal". Nothing here is real data; paths use placeholders.

import type { Profile_Serialize } from '$lib/ipc/bindings';
import type { LinkRun, SignInHandler, SignInMode, SignInRun } from '$lib/runtime/ports';
import { BufferedTerminal } from '$lib/runtime/terminal';
import type { AccountPlan, LinkEnd, ProfileView, ShellCommand, SignInState } from '$lib/runtime/types';
import { encode, loginScreen } from '../sampleAnsi';
import { fail, later, ok, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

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
    envAllowlist: [],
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
    continueTo: [],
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
    mockView(mockProfile('mockgone', 'Retired', '#3d4450', false, now), 'signedOut', now, { removed: true }),
  ];
}

/** What the `acc-` flags make of the first account (Claude Personal in the world `ref`). */
function flagged(views: ProfileView[], flags: ReadonlySet<string>, now: number): ProfileView[] {
  if (flags.has('acc-none')) return [];
  const list = flags.has('acc-one') ? views.slice(0, 1) : views;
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

/** "Continue in a terminal" for a mock chat: as `session_terminal_command` builds it. */
function terminalLines(dir: string | null, id: string): ShellCommand[] {
  const resume = `claude --resume ${id}`;
  if (!dir) return (['powershell', 'cmd', 'posix'] as const).map((shell) => ({ shell, line: resume }));
  return [
    { shell: 'powershell', line: `$env:CLAUDE_CONFIG_DIR = '${dir}'; ${resume}` },
    { shell: 'cmd', line: `set "CLAUDE_CONFIG_DIR=${dir}" && ${resume}` },
    { shell: 'posix', line: `CLAUDE_CONFIG_DIR='${dir}' ${resume}` },
  ];
}

function terminalCommand(world: MockWorld, sessionId: string) {
  const chat = world.chats.find((c) => c.id === sessionId);
  if (!chat) return fail('notFound', `no session ${sessionId}`, 'notFound');
  const view = world.viewOf(chat.profileId);
  const dir = view?.profile.homeDir ?? null;
  const index = world.chats.indexOf(chat) + 1;
  const id = `0e7c5b8e-4c61-4f6a-9a0b-${String(index).padStart(12, '0')}`;
  const removed = view?.removed === true;
  return ok({
    conversationId: id,
    configDir: dir,
    commands: removed ? [] : terminalLines(dir, id),
    lockHeld: world.sessions.get(sessionId)?.running === true,
    profileRemoved: removed,
  });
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
      const { label, color } = world.viewOf(id)?.profile ?? { label: '', color: '' };
      return {
        signIn: 'signedIn',
        wrongKind: false,
        message: null,
        pendingIdentity: null,
        loginExpiresAt: world.now + 33 * DAY,
        profile: mockProfile(id, label, color, true, world.now),
      };
    };
    /** The link in progress. */
    let link: { id: string; label: string; run: SignInRun | null } | null = null;

    const runLink = (id: string, label: string, mode: SignInMode, on: SignInHandler): LinkRun => {
      link?.run?.cancel();
      const signIn = new MockSignIn(world.flags, on, () => {
        const profileId = `mocknew${world.nextId()}`;
        const colors = ['#3d4450', '#b03f8e', '#5a5fd0'];
        const color = colors[world.views.length % colors.length] ?? '#3d4450';
        const view = mockView(mockProfile(profileId, label, color, true, world.now), 'signedIn', world.now, {
          plan: PLAN.pro,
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
      link = { id, label, run };
      return { ...run, linkId: id };
    };

    return {
      sessions: {
        terminalCommand: async (sessionId) => terminalCommand(world, sessionId),
      },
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
        linkStart: async (label, mode, on) => {
          await wait(200);
          if (world.flags.has('link-taken')) return fail('labelTaken', 'another account has this name');
          if (link) return fail('linkRunning', 'another account is being linked');
          return ok(runLink(`link-${world.nextId()}`, label, mode, on));
        },
        linkRetry: async (linkId, mode, on) => {
          await wait(200);
          if (link?.id !== linkId) return fail('noLink', 'this link is not in progress any more');
          return ok(runLink(linkId, link.label, mode, on));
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
