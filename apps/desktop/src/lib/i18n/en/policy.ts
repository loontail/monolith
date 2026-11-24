// English UI strings for managed policy (docs/design/policy.md): the Policy badge, what each
// key turns off, where it was found, and the options it turns off. Nothing here offers
// another account (C5).

import { area } from './area';

// The key prefixes this area owns.
export const policy = area(['policy.'], {
  'policy.badge': 'Policy',
  'policy.badge.label': 'Limited by policy: {keys}',
  'policy.badge.labelUnknown': 'Policy may apply',
  'policy.badge.labelBlocked': 'Blocked by policy: {keys}',
  'policy.title.limited': 'Limited by policy',
  'policy.title.unknown': 'Policy may apply',
  'policy.title.blocked': 'Blocked by policy',
  'policy.intro.chat':
    'Settings for this chat’s account and folder turn these features off. Monolith follows them.',
  'policy.intro.account': 'Settings for {label} turn these features off. Monolith follows them.',
  'policy.managed': 'Managed by your organization',
  'policy.own': 'Your settings',
  'policy.change': 'Change a key where it is set; Monolith never edits these settings.',
  'policy.unknown':
    'Managed settings may apply that Monolith cannot read (a policy helper, a server-managed policy, or a source it could not read). Claude Code applies them and says so when it refuses something.',
  'policy.unreadable': 'Could not be read',

  'policy.effect.bypassUnavailable': 'Bypass permissions is unavailable',
  'policy.effect.autoUnavailable': 'Auto mode is turned off',
  'policy.effect.noRememberRules': 'Cards offer no options that save rules',
  'policy.effect.noPrompts': 'Claude Code denies instead of asking: no cards, questions or plan approvals',
  'policy.effect.noHookRoute': 'Only managed hooks run',
  'policy.effect.extensionsReadOnly': 'Plugins and extensions are set by the organization',
  'policy.effect.mcpRestricted': 'MCP servers are limited by the organization',
  'policy.effect.browserRestricted': 'The browser stays off external pages',
  'policy.effect.versionRestricted': 'Claude Code versions are restricted',
  'policy.effect.versionBlocked': 'The installed Claude Code version is not allowed: no chats start',
  'policy.effect.signInEnforced': 'Sign-in is enforced by the organization',
  'policy.effect.unknownManaged': 'A policy helper decides the managed settings',

  'policy.source.machineRegistry': 'Windows registry (machine policy)',
  'policy.source.managedFile': 'Managed settings file',
  'policy.source.managedMcp': 'Managed MCP file',
  'policy.source.userRegistry': 'Windows registry (user policy)',
  'policy.source.userSettings': 'This account’s settings',
  'policy.source.projectSettings': 'The project’s shared settings',
  'policy.source.localSettings': 'The project’s local settings',

  'policy.problem.tooLarge': 'too large to read',
  'policy.problem.invalid': 'not valid JSON',
  'policy.problem.notAnObject': 'not a settings object',
  'policy.problem.unreadable': 'could not be opened',
  'policy.problem.tooMany': 'too many files',

  'policy.mode.autoOff': 'Turned off by policy',
  'policy.card.rulesOff': 'Options that save rules are turned off by policy.',
  'policy.refusal.title': 'Blocked by your organization’s policy',
  'policy.refusal.body':
    'The policy allows only some Claude Code versions, and the installed one is not among them. Monolith never installs another version.',
});
