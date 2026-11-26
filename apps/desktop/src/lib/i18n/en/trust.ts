// English UI strings for the folder trust dialog.

import { area } from './area';

// The key prefixes this area owns.
export const trust = area(['trust.'], {
  'trust.title': 'Trust this folder?',
  'trust.changedTitle': 'This folder changed since you trusted it',
  'trust.gateUpdatedTitle': 'Check this folder once more',
  'trust.body':
    'Claude Code runs with this folder’s own settings and extensions. Check what it will run before you trust it; Monolith never trusts a folder for you.',
  'trust.changedBody':
    'What this folder runs is different now. Check it again before Claude Code starts here.',
  'trust.gateUpdatedBody':
    'Monolith checks more of what a folder runs than when you trusted this one. Check it again before Claude Code starts here.',
  'trust.changedNote': 'Trusting it again applies to exactly what is listed here.',
  'trust.gateUpdatedNote':
    'What this folder runs is now checked in full: skills, commands and agents (their hooks, pre-approved tools and injected commands), the parent folders up to the repository root, and skills in subfolders. Monolith asks once for each folder; after that only a change asks again.',
  'trust.loading': 'Reading the folder’s settings…',
  'trust.nothing':
    'Monolith found nothing this folder runs or loads: no hooks, MCP servers, plugins, skills, commands or agents, here, in its subfolders or in its parent folders up to the repository root.',
  'trust.statusError': 'The folder’s settings could not be read: {message}',
  'trust.error': 'The trust could not be recorded: {message}',
  'trust.section.now': 'Runs in chats now',
  'trust.section.nowHint':
    'Claude Code runs or loads these in every chat in this folder once you trust it here.',
  'trust.section.nowHintTrusted': 'Claude Code runs or loads these in every chat in this folder.',
  'trust.section.cliTrust': 'Applies once Claude Code trusts this folder',
  'trust.section.cliTrustHint':
    'Chats skip these until the folder is trusted in Claude Code itself, for example from a terminal session. Monolith never answers that question for you.',
  'trust.hooks': 'Hooks',
  'trust.hooksHint': 'Commands that run on their own at session and tool events.',
  'trust.injected': 'Injected commands',
  'trust.injectedHint':
    'Shell commands a skill or command runs while it loads, without asking. Claude can use a skill on its own.',
  'trust.env': 'Environment variables',
  'trust.envHint': 'Names only; the values stay in the folder’s settings.',
  'trust.mcp': 'MCP servers',
  'trust.mcpHint': 'Programs Claude Code starts and talks to.',
  'trust.plugins': 'Plugins',
  'trust.helpers': 'Helper commands',
  'trust.helpersHint': 'Commands Claude Code runs for credentials, the status line or file suggestions.',
  'trust.mcpSettings': 'MCP switches',
  'trust.instructions': 'Instructions',
  'trust.instructionsHint': 'Files Claude Code reads as instructions for this folder.',
  'trust.skills': 'Skills',
  'trust.skillsHint': 'Their hooks and pre-approved tools apply in chats; Claude can use a skill on its own.',
  'trust.agents': 'Agents',
  'trust.commands': 'Commands',
  'trust.outputStyles': 'Output styles',
  'trust.rules': 'Rules',
  'trust.workflows': 'Saved workflows',
  'trust.sessionMods': 'Mods of this chat',
  'trust.sessionModsHint':
    'Mods in this chat’s own mods folder load when it continues, without asking; Claude can write them.',
  'trust.unreadable': 'Could not be read',
  'trust.unreadableHint': 'Monolith could not read these; check them yourself.',
  'trust.warning.sessionStart': 'runs at session start',
  'trust.warning.providerOverride': 'changes the provider',
  'trust.warning.credentials': 'handles credentials',
  'trust.flag.tooLarge': 'too large to inspect',
  'trust.flag.badHeader': 'header not readable',
  'trust.flag.unreadable': 'not readable',
  'trust.flag.protected': 'not opened: protected name',
  'trust.flag.truncated': 'list cut short',
  'trust.flag.injected': 'runs commands',
  'trust.flag.allowedTools': 'pre-approves tools',
  'trust.flag.hooks': 'has hooks',
  'trust.flag.permissionMode': 'sets a permission mode',
  'trust.flag.mcpServers': 'own MCP servers',
  'trust.flag.contextFork': 'runs in its own context',
  'trust.flag.symlink': 'linked',
  'trust.flag.headersHelper': 'header helper',
  'trust.flag.off': 'switched off',
  'trust.flag.parent': 'parent folder',
  'trust.flag.nested': 'subfolder',
  'trust.blocks': 'blocks chats',
  'trust.blockingTitle': 'Chats cannot run in this folder',
  'trust.blockingBody':
    'This folder sets its own API key helper. Chats run only on the account’s own sign-in, so Monolith does not start Claude Code here. Remove the helper from the folder’s settings to chat in it.',
  'trust.other': 'Other',
  'trust.accept': 'Trust this folder',
  'trust.trustedTitle': 'You trust this folder',
  'trust.trustedBody': 'Chats and language servers run here with what is listed.',
  'trust.revoke': 'Stop trusting',
  'trust.revokeError': 'The trust could not be taken back: {message}',
  'trust.then.start': 'Your message is sent once the chat starts.',
  'trust.then.send': 'Your message is sent right after.',
  'trust.then.retry': 'Your last message is sent again right after.',
  'trust.then.worktree': 'Nothing runs yet: you go back to the worktree dialog.',
  'trust.then.branch': 'The new chat starts right after.',
  'trust.worktreeNote':
    'This is a Monolith worktree’s own folder: it is trusted on its own, apart from the project.',
});
