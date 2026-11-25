// English UI strings for what a chat loaded (W3-02a; docs/design/extensions.md): the
// Extensions tab, the Session popover's section, the composer chip and the MCP sign-in;
// W3-02b's per-chat choices and their dialogs.
// Neutral words for sources (C6); nothing offers another account (C5).

import { area } from './area';

// The key prefixes this area owns.
export const extensions = area(['extensions.'], {
  'extensions.status.connected': 'Connected',
  'extensions.status.pending': 'Connecting…',
  'extensions.status.needsAuth': 'Needs sign-in',
  'extensions.status.failed': 'Failed',
  'extensions.status.disabled': 'Off',
  'extensions.source.project': 'This project (shared)',
  'extensions.source.local': 'This project (yours)',
  'extensions.source.user': 'Your settings',
  'extensions.source.plugin': 'Plugin',
  'extensions.source.connector': 'Account connector',
  'extensions.source.organization': 'Organization',
  'extensions.source.chat': 'This chat',
  'extensions.source.agent': 'Agent',
  'extensions.tools': '{count} tools',
  'extensions.tools.one': '1 tool',
  'extensions.signIn.body':
    'Claude Code opens your browser to sign in to this server. The sign-in and its token stay with Claude Code; Monolith never sees them.',
  'extensions.signIn.starting': 'Starting…',
  'extensions.signIn.browser': 'Continue in your browser…',
  'extensions.signIn.failed': 'The sign-in did not finish (exit code {code}).',
  'extensions.signIn.failedNoCode': 'The sign-in did not finish.',
  'extensions.signIn.refused': '{message}',
  'extensions.signIn.console': 'Use a console instead',
  'extensions.signIn.consoleHint':
    'If the browser does not open, the console shows Claude Code’s own sign-in, with the address and a place for the code.',
  'extensions.signIn.consoleLabel': 'Claude Code sign-in for {server}',
  // W3-02b: per-chat choices (docs/design/extensions.md "Per-chat choices").
  // D5: the switch of a chat on the adopted default login.
  // W3-02c: the `/` menu's groups and the timeline's source chips.
  'extensions.menu.recent': 'Recent',
  'extensions.menu.custom': 'Yours and this project’s',
  'extensions.menu.plugin': 'Plugins',
  'extensions.menu.account': 'From your account',
  'extensions.menu.mcpPrompt': 'MCP prompts',
  'extensions.menu.builtin': 'Built-in',
  'extensions.menu.other': 'Other commands',
  'extensions.menu.aliases': 'also {names}',
  'extensions.menu.alias': 'as /{alias}',
  'extensions.chip.plugin': 'Plugin {name}',
  'extensions.chip.builtin': 'Built-in',
  'extensions.chip.project': 'This project',
  'extensions.chip.user': 'Yours',
  'extensions.chip.organization': 'Organization',
  'extensions.chip.chat': 'This chat',
  'extensions.chip.server': 'MCP server {name}',
  'extensions.chip.serverFrom': 'MCP server {name}, from {source}',
  'extensions.chip.agentFrom': 'Agent {name}, from {source}',
  'extensions.chip.skill.plugin': '({name})',
  'extensions.chip.skill.account': '(your account)',
  'extensions.chip.skill.project': '(this project)',
  'extensions.chip.skill.user': '(yours)',
  'extensions.chip.skill.organization': '(your organization)',
});
