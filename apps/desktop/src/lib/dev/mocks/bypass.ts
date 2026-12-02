// DEV ONLY. Bypass permissions in a chat, in any folder, in the dev mocks: the opt-in
// command with the runtime's refusal (policy), the pick of
// Bypass (refused before the opt-in; a quiet process without the flag restarts on the click,
// one at work once its work is done), and a seeded bypass chat. The texts
// follow the adapter's.

import { BYPASS_MODE, type BypassResult } from '$lib/runtime/types';
import { fail, later, ok, wait, type MockArea } from './registry';
import { Script } from './script';
import type { MockSession, MockWorld } from './world';

const POLICY = 'Bypass permissions is turned off by policy (permissions.disableBypassPermissionsMode)';
const APPROVALS = 'Approvals you gave in this chat will be asked again.';
// shape: the CLI's refusal text is unverified; fake-claude uses one like it.
const CLI_REFUSAL =
  'Cannot set permission mode to bypassPermissions: bypass permissions mode is disabled by settings (permissions.disableBypassPermissionsMode)';

/** The policy mock turns bypass off for the Work account (mocks/policy.ts). */
export const bypassPolicyOff = (world: MockWorld, profileId: string) =>
  world.flags.has('policy') && profileId === 'mockwork';
const policyOff = (world: MockWorld, s: MockSession) => bypassPolicyOff(world, s.chat.profileId);

/** A new chat's Bypass (its dialog's opt-in) where the policy turns it off, as the core refuses it. */
export const bypassStartRefusal = () => fail('bypassUnavailable', POLICY);

/** Why the runtime refuses the opt-in (`optIn`) or the pick of Bypass (`pick`); null passes. */
export function bypassRefusal(world: MockWorld, s: MockSession, what: 'optIn' | 'pick') {
  if (what === 'pick' && !s.bypassOptIn)
    return fail(
      'bypassNotOptedIn',
      'turn on Bypass permissions for this chat first (its confirmation dialog)',
    );
  if (policyOff(world, s)) return fail('bypassUnavailable', POLICY);
  if (what === 'pick' && s.running && s.bypassFlag && world.flags.has('bypass-cli-refusal'))
    return fail('modeRefused', CLI_REFUSAL);
  return null;
}

const notice = (code: string, message: string) => ({
  message,
  level: 'notice',
  source: 'monolith',
  code,
});

/** A running process that nothing would lose by closing (the runtime's close predicate). */
export const quiet = (s: MockSession) => s.running && s.state === 'idle' && s.cards.length === 0;

/**
 * As the runtime restarts a quiet chat on the click that needs Bypass now (adapter
 * `restart_for_bypass`): its process ends and a new one starts with the opt-in's flag, idle.
 */
export function restartForBypass(s: MockSession): void {
  s.emit(
    'notification',
    notice('bypassRestart', `Restarting this chat: Bypass permissions was turned on. ${APPROVALS}`),
  );
  s.exit(0, true);
  s.boot();
  later(300, () => {
    if (s.state === 'starting') s.emit('statusChanged', { state: 'idle' });
  });
}

export const bypass: MockArea = {
  flags: {
    bypass: 'with worktree: the worktree chat mw1 is opted in to Bypass permissions and in Bypass',
    'bypass-cli-refusal': 'the running CLI refuses the switch to Bypass with its own text',
  },
  init: (world) => {
    if (!world.flags.has('bypass')) return;
    world.chats = world.chats.map((c) => (c.id === 'mw1' ? { ...c, bypass: true } : c));
  },
  seed: (world) => {
    if (!world.flags.has('bypass') || !world.chats.some((c) => c.id === 'mw1')) return;
    const s = world.session(world.chat('mw1'));
    s.bypassOptIn = true;
    s.options = { ...s.options, permissionMode: BYPASS_MODE };
    const script = new Script('mw1-bypass');
    script
      .add('bypassChanged', { optIn: true, restartAtNextMessage: false }, 30_000)
      .add(
        'notification',
        notice('bypassOn', 'Bypass permissions is on for this chat from its next launch.'),
        10,
      );
    s.record(script);
  },
  runtime: (world) => ({
    sessions: {
      setBypassOptIn: async (sessionId, on) => {
        await wait(200);
        const s = world.sessions.get(sessionId);
        if (!s) return fail('notFound', 'No such chat.', 'notFound');
        if (on) {
          const refused = bypassRefusal(world, s, 'optIn');
          if (refused) return refused;
        }
        s.bypassOptIn = on;
        const restart = s.running && s.bypassFlag !== on;
        const now = on && restart && quiet(s);
        s.emit('bypassChanged', { optIn: on, restartAtNextMessage: restart && !now });
        s.emit(
          'notification',
          notice(
            on ? 'bypassOn' : 'bypassOff',
            now
              ? 'Bypass permissions is on for this chat.'
              : restart && on
                ? `Bypass permissions is on for this chat. The chat restarts once its work is done. ${APPROVALS}`
                : restart
                  ? `Bypass permissions is off for this chat. The chat restarts at your next message. ${APPROVALS}`
                  : on
                    ? 'Bypass permissions is on for this chat from its next launch.'
                    : 'Bypass permissions is off for this chat.',
          ),
        );
        if (now) restartForBypass(s);
        // At work: the restart waits for its work to end (adapter `restart.rs`).
        s.afterWork = on && restart && !now ? () => restartForBypass(s) : null;
        if (!on && s.options.permissionMode === BYPASS_MODE) {
          s.options = { ...s.options, permissionMode: 'default' };
          if (s.running) s.emit('permissionModeChanged', { permissionMode: 'default', applied: 'now' });
        }
        s.chat.bypass = s.bypassOptIn && s.options.permissionMode === BYPASS_MODE;
        return ok<BypassResult>({
          optIn: on,
          restartAtNextMessage: restart && !now,
          permissionMode: s.options.permissionMode ?? 'default',
        });
      },
    },
  }),
};
