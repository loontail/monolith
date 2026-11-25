// English UI strings of Settings, Permissions (docs/design/redesign/context-tools.md 2.9). What it
// shares with the other pages over settings files is tools.ts.

import { area } from './area';

// The key prefixes this area owns.
export const permissions = area(['permissions.'], {
  'permissions.allow': 'Allow',
  'permissions.ask': 'Ask',
  'permissions.deny': 'Deny',
  'permissions.organization': 'Organization',
  'permissions.reading': 'Reading the settings files',
  'permissions.none': 'No rules',
  // The rules, where there are more than are listed.
  'permissions.truncated': 'There are more rules than are listed here',
  'permissions.notRead': 'The rules could not be read: {reason}',
  'permissions.remove': 'Remove {rule}',
  'permissions.removed': 'Removed',
  'permissions.undo': 'Undo',
  'permissions.undoOf': 'Undo the removal of {rule}',
  'permissions.notUsed': 'Not used',
  'permissions.notUsed.why': 'Your organization allows only its own rules',
  'permissions.noAccounts': 'No AI accounts',
  'permissions.addAccount': 'Add an account',
  // The command of Search that opens this page.
  'permissions.command': 'Settings: Permissions',
});
