// English UI strings for the folder trust dialog.

import { area } from './area';

// The key prefixes this area owns.
export const trust = area(['trust.'], {
  'trust.title': 'Trust this folder?',
  'trust.changedTitle': 'This folder changed since you trusted it',
  'trust.body':
    'Claude Code runs with this folder’s own settings. Check what it will run before you trust it; Dardanus never trusts a folder for you.',
  'trust.changedBody':
    'What this folder runs is different now. Check it again before Claude Code starts here.',
  'trust.changedNote': 'Trusting it again applies to exactly what is listed here.',
  'trust.loading': 'Reading the folder’s settings…',
  'trust.nothing': 'This folder runs nothing on its own: no hooks, MCP servers or plugins.',
  'trust.statusError': 'The folder’s settings could not be read: {message}',
  'trust.error': 'The trust could not be recorded: {message}',
  'trust.hooks': 'Hooks',
  'trust.hooksHint': 'Commands that run on their own at session events.',
  'trust.env': 'Environment variables',
  'trust.envHint': 'Names only; the values stay in the folder’s settings.',
  'trust.mcp': 'MCP servers',
  'trust.mcpHint': 'Programs Claude Code starts and talks to.',
  'trust.plugins': 'Plugins',
  'trust.helpers': 'Helper commands',
  'trust.helpersHint': 'Commands Claude Code runs to get or refresh credentials.',
  'trust.mcpSettings': 'MCP switches',
  'trust.instructions': 'Instructions',
  'trust.instructionsHint': 'Files Claude Code reads as instructions for this folder.',
  'trust.skills': 'Skills',
  'trust.agents': 'Agents',
  'trust.commands': 'Commands',
  'trust.unreadable': 'Could not be read',
  'trust.unreadableHint': 'Dardanus could not read these; check them yourself.',
  'trust.warning.sessionStart': 'runs at session start',
  'trust.warning.providerOverride': 'changes the provider',
  'trust.warning.credentials': 'handles credentials',
  'trust.blocks': 'blocks chats',
  'trust.blockingTitle': 'Chats cannot run in this folder',
  'trust.blockingBody':
    'This folder sets its own API key helper. Chats run only on the account’s own sign-in, so Dardanus does not start Claude Code here. Remove the helper from the folder’s settings to chat in it.',
  'trust.other': 'Other',
  'trust.accept': 'Trust this folder',
  'trust.then.start': 'Your message is sent once the chat starts.',
  'trust.then.send': 'Your message is sent right after.',
  'trust.then.retry': 'Your last message is sent again right after.',
});
