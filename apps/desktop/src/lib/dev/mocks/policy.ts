// DEV ONLY. Managed policy in the dev mocks (docs/design/policy.md): the views
// `policy_view` returns for a fixture. Machine-wide managed keys apply to every account;
// the account's own settings to that account. Paths use placeholders.

import type { PolicyKey, PolicyNote, PolicyView } from '$lib/runtime/types';
import { ACCOUNT } from './reference';
import { ok, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

const MANAGED = 'C:\\Program Files\\ClaudeCode';
const WORK_SETTINGS =
  'C:\\Users\\<user>\\AppData\\Local\\Monolith\\profiles\\mockwork\\claude\\settings.json';

const key = (
  k: string,
  kind: PolicyKey['source']['kind'],
  location: string,
  effect: PolicyKey['effect'],
) => ({
  key: k,
  source: { kind, location },
  effect,
});

/** The managed keys of the machine and the account's own keys, for the flags given. */
function fixture(
  world: MockWorld,
  profileId: string,
): { keys: PolicyKey[]; notes: PolicyNote[]; unknown: boolean } {
  const keys: PolicyKey[] = [];
  const notes: PolicyNote[] = [];
  let unknown = false;
  if (world.flags.has('policy')) {
    keys.push(
      key('disableAutoMode', 'managedFile', `${MANAGED}\\managed-settings.json`, 'autoUnavailable'),
      key(
        'allowManagedPermissionRulesOnly',
        'managedFile',
        `${MANAGED}\\managed-settings.json`,
        'noRememberRules',
      ),
      key('allowedMcpServers', 'managedFile', `${MANAGED}\\managed-settings.d\\20-mcp.json`, 'mcpRestricted'),
      key('managed-mcp.json', 'managedMcp', `${MANAGED}\\managed-mcp.json`, 'mcpRestricted'),
    );
    if (profileId === 'mockwork')
      keys.push(
        key('permissions.disableBypassPermissionsMode', 'userSettings', WORK_SETTINGS, 'bypassUnavailable'),
      );
  }
  // The picture's work account: its organization turned both modes off.
  if (world.flags.has('ref') && profileId === ACCOUNT.W)
    keys.push(
      key('disableAutoMode', 'managedFile', `${MANAGED}\\managed-settings.json`, 'autoUnavailable'),
      key(
        'permissions.disableBypassPermissionsMode',
        'managedFile',
        `${MANAGED}\\managed-settings.json`,
        'bypassUnavailable',
      ),
    );
  // W3-02a (mocks/extensions.ts `ext-policy`): managed MCP servers and plugin-only customization.
  if (world.flags.has('ext-policy'))
    keys.push(
      key('managedMcpServers', 'managedFile', `${MANAGED}\\managed-settings.json`, 'mcpRestricted'),
      key(
        'strictPluginOnlyCustomization',
        'managedFile',
        `${MANAGED}\\managed-settings.json`,
        'extensionsReadOnly',
      ),
    );
  if (world.flags.has('policy-unknown')) {
    keys.push(key('policyHelper', 'managedFile', `${MANAGED}\\managed-settings.json`, 'unknownManaged'));
    notes.push({
      source: { kind: 'machineRegistry', location: 'HKLM\\SOFTWARE\\Policies\\ClaudeCode\\Settings' },
      problem: 'tooLarge',
    });
    unknown = true;
  }
  if (world.flags.has('policy-blocked'))
    keys.push(
      key(
        'requiredMaximumVersion',
        'machineRegistry',
        'HKLM\\SOFTWARE\\Policies\\ClaudeCode\\Settings',
        'versionBlocked',
      ),
    );
  return { keys, notes, unknown };
}

function view(world: MockWorld, profileId: string, projectId: string | null): PolicyView {
  const { keys, notes, unknown } = fixture(world, profileId);
  return { profileId, projectId, keys, notes, mayApplyUnknown: unknown };
}

export const policy: MockArea = {
  flags: {
    policy:
      'managed settings turn Auto and rule saving off (and more); the Work account also turns bypass off',
    'policy-unknown': 'a policy helper and an unreadable registry value: policy may apply',
    'policy-blocked': 'a managed version ceiling the installed CLI is above: no chats start',
  },
  gate: (world) =>
    world.flags.has('policy-blocked')
      ? {
          status: 'error',
          error: {
            kind: 'refused',
            code: 'policyVersionBlocked',
            message:
              'the organization’s policy (requiredMaximumVersion) allows a Claude Code version range the installed CLI is outside of',
          },
        }
      : null,
  runtime: (world) => ({
    policy: {
      view: async (profileId, projectId) => {
        await wait(60);
        return ok(view(world, profileId, projectId));
      },
      onChanged: () => () => {},
    },
  }),
};
