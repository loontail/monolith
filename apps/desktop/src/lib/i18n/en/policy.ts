// English UI strings for managed policy (docs/design/policy.md): the organization's rules at an
// account, where each was found, and the options they turn off. Nothing here offers another account
// (C5).

import { area } from './area';

// The key prefixes this area owns.
export const policy = area(['policy.'], {
  'policy.org.autoAndBypass': 'Auto mode and bypass are off',
  'policy.org.auto': 'Auto mode is off',
  'policy.org.bypass': 'Bypass is off',
  'policy.org.noRememberRules': 'Approvals cannot be remembered',
  'policy.org.noPrompts': '{program} denies instead of asking',
  'policy.org.noHookRoute': 'Only the organization’s hooks run',
  'policy.org.extensionsReadOnly': 'Plugins are set by the organization',
  'policy.org.mcpRestricted': 'MCP servers are limited',
  'policy.org.browserRestricted': 'The browser stays off external pages',
  'policy.org.versionRestricted': '{program} versions are limited',
  'policy.org.versionBlocked': 'This {program} version is not allowed',
  'policy.org.signInEnforced': 'The sign-in is set by the organization',
  'policy.org.unknown': 'Rules may apply that Monolith cannot read',

  'policy.source.machineRegistry': 'Windows registry (machine policy)',
  'policy.source.managedFile': 'Managed settings file',
  'policy.source.managedMcp': 'Managed MCP file',
  'policy.source.userRegistry': 'Windows registry (user policy)',
  'policy.source.userSettings': 'This account’s settings',
  'policy.source.projectSettings': 'The project’s shared settings',
  'policy.source.localSettings': 'The project’s local settings',

  'policy.mode.autoOff': 'Turned off by policy',
  'policy.card.rulesOff': 'Options that save rules are turned off by policy.',
  'policy.refusal.title': 'Blocked by your organization’s policy',
  'policy.refusal.body':
    'The policy allows only some Claude Code versions, and the installed one is not among them. Monolith never installs another version.',
});
