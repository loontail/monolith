// DEV ONLY. Accounts of the dev mocks: profiles in every sign-in state, Add account, the
// browser sign-in and the login console; per-chat accounts (W3-04): plans and kinds, the
// folder rules and project defaults, and "Continue in a terminal". Nothing here is real
// data; paths use placeholders.

import type { Profile_Serialize } from '$lib/ipc/bindings';
import type { SignInHandle } from '$lib/runtime/ports';
import { BufferedTerminal } from '$lib/runtime/terminal';
import {
  NO_ACCOUNT_META,
  NO_PROFILE_FEATURES,
  type AccountSettings,
  type ProfileView,
  type ShellCommand,
  type SignInState,
} from '$lib/runtime/types';
import { encode, loginScreen } from '../sampleAnsi';
import { fail, later, ok, okData, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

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
    policyFlags: {
      managedKeys: [],
      noSideloadFlags: false,
      noMods: false,
      noHttpHooks: false,
      terminalOnly: false,
      noOtel: false,
      noBypass: false,
      noAgentView: false,
      retentionDays: null,
    },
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
    isDefault: profile.id === 'default',
    signIn,
    message: null,
    loginExpiresAt: signIn === 'signedIn' ? now + 40 * DAY : null,
    checkedAt: now - 5 * MINUTE,
    sameAccountAs: [],
    removed: false,
    runningSessions: 0,
    loginTerminal: null,
    pendingIdentity: null,
    reloginReplacesSystemLogin: profile.id === 'default',
    account: NO_ACCOUNT_META,
    features: NO_PROFILE_FEATURES,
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
      { account: { plan: 'team', planAt: now - DAY, kind: 'organization', zdr: false, hipaa: false } },
    ),
    mockView(mockProfile('mockhome', 'Personal', '#b03f8e', true, now), 'signedIn', now, {
      // W3-11: in the warning range; with `login-urgent` past "sign in again by".
      loginExpiresAt: now + (flags.has('login-urgent') ? 2 : 6) * DAY,
      account: { plan: 'max', planAt: now - DAY, kind: null, zdr: null, hipaa: null },
    }),
  ];
  if (flags.has('one-account')) return views.slice(0, 1);
  if (!accounts) return views;
  return [
    ...views,
    mockView(mockProfile('default', 'Claude Code (existing)', '#108178', true, now), 'signedIn', now),
    mockView(mockProfile('mockcli1', 'Client project', '#9c3f6f', false, now), 'needsSignIn', now),
    mockView(mockProfile('mockold1', 'Old laptop', '#8457c9', true, now), 'signedOut', now, {
      message: 'Not logged in. Run the sign-in again.',
    }),
    mockView(mockProfile('mockapi1', 'Console', '#5a5fd0', true, now), 'mismatch', now, {
      message:
        'The CLI reports a Console (API key) sign-in; sessions start only with a claude.ai subscription sign-in.',
    }),
    mockView(mockProfile('mockgone', 'Retired', '#3d4450', false, now), 'signedOut', now, { removed: true }),
  ];
}

/** The folder rules and project defaults the flags seed (W3-04). */
function seededSettings(flags: ReadonlySet<string>): AccountSettings {
  return {
    rules: flags.has('account-rules')
      ? [
          { pattern: 'C:\\src\\monolith\\**', profileId: 'mockwork', warn: true },
          { pattern: 'C:\\src\\**', profileId: 'mockhome', warn: false },
        ]
      : [],
    projectDefaults: flags.has('project-default') ? [{ projectId: 'mockp2', profileId: 'mockhome' }] : [],
  };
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

export const accounts: MockArea = {
  flags: {
    accounts: 'accounts in every sign-in state',
    'one-account': 'a single account (no avatars in the sidebar)',
    'work-signedout': 'Work, the default account, is signed out',
    'login-urgent': "Personal's sign-in may end any time (past its earlier end date; W3-11)",
    'account-rules': 'folder rules: C:\\src\\monolith\\** to Work (warn), C:\\src\\** to Personal',
    'project-default': 'loontail-launcher uses Personal for every new chat',
    'no-existing': 'no existing CLI sign-in to adopt',
    'signin-mismatch': 'Check sign-in finds a Console sign-in',
    'signin-changed': 'Check sign-in finds another account than the pin',
    'signin-notyet': 'Check sign-in finds no sign-in yet',
    'signin-auto': 'the browser sign-in finishes by itself after a moment',
    'signin-console': 'the CLI asks for a console during the browser sign-in',
    'signin-nobrowser': 'the runtime has no browser sign-in',
  },
  init: (world) => {
    world.views = world.flags.has('empty')
      ? []
      : baseViews(world.now, world.flags.has('accounts'), world.flags);
  },
  // With one account, every chat is that account's (after the areas added theirs).
  seed: (world) => {
    if (world.flags.has('one-account')) for (const c of world.chats) c.profileId = 'mockwork';
  },
  api: (world) => ({
    // As the real `list_profiles`: a removed account with chats stays in the store's list
    // (only the runtime's views mark it removed, profiles.md T2).
    listProfiles: async () => okData(world.views.map((v) => v.profile as Profile_Serialize)),
  }),
  runtime: (world) => {
    let settings = seededSettings(world.flags);
    return {
      sessions: {
        terminalCommand: async (sessionId) => terminalCommand(world, sessionId),
      },
      profiles: {
        list: async () => ok(world.views),
        accountSettings: async () => ok(settings),
        setProjectDefault: async (projectId, profileId) => {
          const rest = settings.projectDefaults.filter((d) => d.projectId !== projectId);
          settings = {
            ...settings,
            projectDefaults: profileId ? [...rest, { projectId, profileId }] : rest,
          };
          return ok(settings);
        },
        setRules: async (rules) => {
          const seen = new Set<string>();
          for (const rule of rules) {
            const key = rule.pattern.toLowerCase();
            if (seen.has(key))
              return fail('duplicatePattern', `${rule.pattern} has two rules`, 'invalidValue');
            seen.add(key);
          }
          settings = { ...settings, rules: rules.map((r) => ({ ...r, warn: r.warn ?? false })) };
          return ok(settings);
        },
        setKind: async (profileId, kind, zdr, hipaa) => {
          const view = world.viewOf(profileId);
          if (!view) return fail('notFound', 'No such profile.', 'notFound');
          const organization = kind === 'organization';
          const next: ProfileView = {
            ...view,
            account: {
              ...view.account,
              kind,
              zdr: organization ? zdr : null,
              hipaa: organization ? hipaa : null,
            },
          };
          world.views = world.views.map((v) => (v.profile.id === profileId ? next : v));
          return ok(next);
        },
        setFeature: async (profileId, feature, on) => {
          const view = world.viewOf(profileId);
          if (!view) return fail('notFound', 'No such profile.', 'notFound');
          if (view.removed) return fail('profileRemoved', 'the profile was removed');
          const next: ProfileView = { ...view, features: { ...view.features, [feature]: on } };
          world.views = world.views.map((v) => (v.profile.id === profileId ? next : v));
          return ok(next);
        },
        create: async (label, color) => {
          const id = `mocknew${world.nextId()}`;
          const view = mockView(mockProfile(id, label, color, false, world.now), 'needsSignIn', world.now);
          world.views = [...world.views, view];
          return ok(view);
        },
        signIn: async (profileId, onEvent) => {
          await wait(350);
          if (world.flags.has('signin-nobrowser'))
            return fail('notSupported', 'This runtime has no browser sign-in.', 'unavailable');
          let live = true;
          // The CLI wanted a console: the login ends without a sign-in.
          if (world.flags.has('signin-console'))
            later(700, () => {
              if (!live) return;
              const view = world.viewOf(profileId);
              onEvent({ type: 'exited', exitCode: 1 });
              if (view) onEvent({ type: 'signIn', profile: { ...view, signIn: 'needsSignIn' } });
            });
          if (world.flags.has('signin-auto'))
            later(1800, () => {
              if (!live) return;
              const view = world.viewOf(profileId);
              if (!view) return;
              const next: ProfileView = {
                ...view,
                signIn: 'signedIn',
                loginExpiresAt: world.now + 30 * 24 * 60 * 60_000,
                profile: mockProfile(
                  view.profile.id,
                  view.profile.label,
                  view.profile.color,
                  true,
                  world.now,
                ),
              };
              world.views = world.views.map((v) => (v.profile.id === profileId ? next : v));
              onEvent({ type: 'exited', exitCode: 0 });
              onEvent({ type: 'signIn', profile: next });
            });
          const handle: SignInHandle = { cancel: () => (live = false) };
          return ok(handle);
        },
        signInAttach: async () => fail('terminalClosed', 'No such terminal.', 'notFound'),
        loginMode: async () => ok(null),
        loginStart: async (profileId) => {
          const terminal = new BufferedTerminal(
            {
              write: (data) => {
                // The mock "signs in" when the user presses Enter in it.
                if (data.includes('\r')) {
                  terminal.push(encode('\r\n\x1b[32mSigned in (mock).\x1b[0m Press Check sign-in.\r\n'));
                  const view = world.viewOf(profileId);
                  if (view) view.signIn = 'signedIn';
                } else terminal.push(encode(data));
              },
              resize: () => {},
              close: () => {},
            },
            `login-${profileId}`,
          );
          later(300, () => terminal.push(encode(loginScreen())));
          return ok(terminal);
        },
        loginAttach: async () => fail('terminalClosed', 'No such terminal.', 'notFound'),
        checkSignIn: async (profileId, confirm) => {
          const view = world.viewOf(profileId);
          if (!view) return fail('notFound', 'No such profile.', 'notFound');
          await wait(300);
          let next: ProfileView;
          if (world.flags.has('signin-mismatch'))
            next = {
              ...view,
              signIn: 'mismatch',
              message:
                'The CLI reports a Console (API key) sign-in; sessions start only with a claude.ai subscription sign-in.',
            };
          else if (world.flags.has('signin-changed') && !confirm)
            next = {
              ...view,
              signIn: 'identityChanged',
              message:
                'This profile was pinned to another organization; the CLI now reports a different one.',
              pendingIdentity: 'mock-fingerprint',
            };
          else if (world.flags.has('signin-notyet') && view.signIn !== 'signedIn')
            next = { ...view, signIn: 'needsSignIn' };
          else
            next = {
              ...view,
              signIn: 'signedIn',
              message: null,
              loginExpiresAt: world.now + 30 * 24 * 60 * 60_000,
              profile: {
                ...mockProfile(view.profile.id, view.profile.label, view.profile.color, true, world.now),
              },
            };
          world.views = world.views.map((v) => (v.profile.id === profileId ? next : v));
          return ok(next);
        },
        adoptDefaultDetect: async () => {
          await wait(250);
          return ok({
            signIn: world.flags.has('no-existing') ? 'signedOut' : 'signedIn',
            message: null,
            loginExpiresAt: world.now + 20 * 24 * 60 * 60_000,
            configDirectory: 'C:\\Users\\<user>\\.claude',
            alreadyAdopted: world.views.some((v) => v.isDefault),
          });
        },
        adoptDefault: async (label, color) => {
          const view = mockView(mockProfile('default', label, color, true, world.now), 'signedIn', world.now);
          world.views = [...world.views, view];
          return ok(view);
        },
        update: async (profileId, label, color) => {
          const view = world.viewOf(profileId);
          if (!view) return fail('notFound', 'No such profile.', 'notFound');
          const next = { ...view, profile: { ...view.profile, label, color } };
          world.views = world.views.map((v) => (v.profile.id === profileId ? next : v));
          return ok(next);
        },
        logout: async (profileId) => {
          const view = world.viewOf(profileId);
          if (!view) return fail('notFound', 'No such profile.', 'notFound');
          const next: ProfileView = { ...view, signIn: 'signedOut', loginExpiresAt: null };
          world.views = world.views.map((v) => (v.profile.id === profileId ? next : v));
          return ok(next);
        },
        remove: async (profileId) => {
          world.views = world.views.filter((v) => v.profile.id !== profileId);
          return ok(null);
        },
      },
    };
  },
};
