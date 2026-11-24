// DEV ONLY (and the `/` menu's tests, W3-02c). A chat's command list as the runtime sends it
// in `commandsChanged` ({name, description, argumentHint?, aliases?, builtin, origin};
// docs/design/extensions.md), shaped like the real chat of the extensions research (96
// commands from built-ins, the user's and the project's skills, plugins, the account's
// synced skills and MCP prompts), plus the four terminal-only built-ins that init's
// `terminalSlashCommands` names and the menu hides. Names and descriptions are the fixture's
// own; nothing here is real data.

import type { Value } from '$lib/ipc/client';

type Row = { [key: string]: Value };

const row = (
  origin: string,
  name: string,
  description: string,
  argumentHint = '',
  aliases: string[] = [],
): Row => ({
  name,
  description,
  argumentHint,
  ...(aliases.length > 0 ? { aliases } : {}),
  builtin: origin === 'builtin',
  origin,
});

const builtin = (name: string, description: string, hint = '', aliases: string[] = []) =>
  row('builtin', name, description, hint, aliases);

/** Claude Code's own commands that work in a chat (36). */
const BUILTIN: Row[] = [
  builtin('add-dir', 'Add a working directory for this session', '<path>'),
  builtin('agents', 'List the agents this chat can use'),
  builtin('bashes', 'List and manage background shell tasks'),
  builtin('clear', 'Clear the conversation history and free up context', '', ['reset', 'new']),
  builtin('compact', 'Clear the history but keep a summary in context', '[instructions]'),
  builtin('context', 'Show what fills the context window'),
  builtin('cost', 'Show the cost and duration of this session'),
  builtin('doctor', 'Check the installation and its settings'),
  builtin('effort', 'Set how hard the model thinks', '[low|medium|high|xhigh|max]'),
  builtin('export', 'Export the conversation to a file', '[filename]'),
  builtin('fast', 'Turn fast mode on or off', '[on|off]'),
  builtin('feedback', 'Send feedback about Claude Code', '[report]', ['bug']),
  builtin('help', 'Show help and the available commands'),
  builtin('hooks', 'Show the hooks configured for tool events'),
  builtin('ide', 'Show the editor integrations and their status'),
  builtin('init', 'Write a memory file that documents this codebase'),
  builtin('loop', 'Run a prompt again on an interval', '[interval] [prompt]'),
  builtin('mcp', 'Show the MCP servers and their status'),
  builtin('memory', 'Edit the memory files'),
  builtin('model', 'Set the model for this session', '[model]'),
  builtin('output-style', 'Set the output style', '[style]'),
  builtin('permissions', 'Show the allow and deny rules for tools', '', ['allowed-tools']),
  builtin('plan', 'Plan before making changes', '[task]'),
  builtin('pr-comments', 'Get the comments of a pull request', '[pr]'),
  builtin('privacy-settings', 'View and change the privacy settings'),
  builtin('release-notes', 'Show what changed in this version'),
  builtin('resume', 'Resume an earlier conversation', '[id]', ['continue']),
  builtin('review', 'Review a pull request', '[pr]'),
  builtin('rewind', 'Restore the code and the conversation to an earlier point', '', ['checkpoint']),
  builtin('security-review', 'Review the pending changes on this branch for security issues'),
  builtin('skills', 'List the skills this chat can use'),
  builtin('status', 'Show the version, model and connectivity'),
  builtin('statusline', 'Set up the status line'),
  builtin('todos', 'List the current todo items'),
  builtin('usage', 'Show the plan’s usage limits'),
  builtin('workflows', 'List the saved workflows'),
];

/** Skills and command files of the user and of the project (10). */
const CUSTOM: Row[] = [
  row('custom', 'bench', 'Run the benchmarks and compare them with the last run'),
  row('custom', 'changelog', 'Update the changelog from merged pull requests'),
  row('custom', 'dep-audit', 'Audit dependencies for licenses and advisories'),
  row('custom', 'deploy-check', 'Walk through the deployment checklist before shipping'),
  row('custom', 'explain', 'Explain a file or a function in plain words', '<path>'),
  row('custom', 'fix-flaky', 'Find and fix a flaky test', '[test name]'),
  row('custom', 'pr-summary', 'Summarize the pending changes for a pull request description'),
  row('custom', 'release-draft', 'Draft the release notes for the next version', '[version]'),
  row('custom', 'standup', 'Write a standup note from yesterday’s commits'),
  row('custom', 'triage', 'Triage the new issues of this repository'),
];

/** Commands and skills of eleven plugins (30). */
const PLUGIN: Row[] = [
  row('plugin', 'issue-kit:triage', 'Triage open issues', '[label]'),
  row('plugin', 'issue-kit:triage-plus', 'Triage open issues and suggest owners'),
  row('plugin', 'issue-kit:link', 'Link an issue to the current branch', '<issue>'),
  row('plugin', 'issue-kit:close-stale', 'Close issues without activity'),
  row('plugin', 'ship:release', 'Cut a release from the main branch', '<version>'),
  row('plugin', 'ship:tag', 'Tag the current commit', '<tag>'),
  row('plugin', 'ship:notes', 'Collect notes for the release'),
  row('plugin', 'ship:rollback', 'Roll back the last deployment'),
  row('plugin', 'code-review:review-pr', 'Review a pull request line by line', '<pr>'),
  row('plugin', 'code-review:nitpick', 'Point out style issues in the diff'),
  row('plugin', 'code-review:summarize-diff', 'Summarize the working tree diff'),
  row('plugin', 'docs-kit:api-docs', 'Generate API reference pages'),
  row('plugin', 'docs-kit:readme', 'Refresh the README from the code'),
  row('plugin', 'docs-kit:adr', 'Write an architecture decision record', '<title>'),
  row('plugin', 'test-kit:coverage', 'Report test coverage by module'),
  row('plugin', 'test-kit:gen-tests', 'Write tests for a function', '<path>'),
  row('plugin', 'test-kit:mutate', 'Run mutation testing on a module', '<path>'),
  row('plugin', 'git-flow:rebase-help', 'Walk through an interactive rebase plan'),
  row('plugin', 'git-flow:squash-plan', 'Suggest which commits to squash'),
  row('plugin', 'git-flow:branch-clean', 'List merged branches that can go'),
  row('plugin', 'perf-kit:profile', 'Profile a command and show the hot paths', '<command>'),
  row('plugin', 'perf-kit:flamegraph', 'Draw a flame graph of a profile'),
  row('plugin', 'i18n-kit:extract', 'Extract the user-facing strings'),
  row('plugin', 'i18n-kit:check-keys', 'Check that every locale has every key'),
  row('plugin', 'db-kit:migration', 'Write a database migration', '<change>'),
  row('plugin', 'db-kit:schema-diff', 'Compare the schema with the last release'),
  row('plugin', 'ui-kit:screenshot-diff', 'Compare screenshots with the baseline'),
  row('plugin', 'ui-kit:a11y-audit', 'Audit a page for accessibility problems'),
  row('plugin', 'sec-kit:secrets-scan', 'Scan the repository for committed secrets'),
  row('plugin', 'sec-kit:threat-model', 'Draft a threat model for a feature', '<feature>'),
];

/** Skills synced from the account (12). */
const ACCOUNT: Row[] = [
  row('account', 'anthropic-skills:algorithmic-art', 'Make generative art with code'),
  row('account', 'anthropic-skills:canvas-design', 'Design posters and visual pieces'),
  row('account', 'anthropic-skills:doc-coauthoring', 'Write a document together, section by section'),
  row('account', 'anthropic-skills:docx', 'Create and edit word-processor documents'),
  row('account', 'anthropic-skills:frontend-design', 'Build distinctive web pages and components'),
  row('account', 'anthropic-skills:internal-comms', 'Write status reports and newsletters'),
  row('account', 'anthropic-skills:mcp-builder', 'Build an MCP server step by step'),
  row('account', 'anthropic-skills:pdf', 'Read, fill and merge PDF files'),
  row('account', 'anthropic-skills:pptx', 'Create and edit slide decks'),
  row('account', 'anthropic-skills:skill-creator', 'Create and improve skills'),
  row('account', 'anthropic-skills:webapp-testing', 'Test a local web app in a browser'),
  row('account', 'anthropic-skills:xlsx', 'Create, edit and analyze spreadsheet files'),
];

/** Prompts of MCP servers (8). */
const MCP_PROMPTS: Row[] = [
  row('mcpPrompt', 'mcp__issues__summarize', 'Summarize an issue (MCP)', '<id>'),
  row('mcpPrompt', 'mcp__issues__weekly-report', 'Report the week’s issue activity (MCP)'),
  row('mcpPrompt', 'mcp__docs__lookup', 'Look up a documentation page (MCP)', '<topic>'),
  row('mcpPrompt', 'mcp__docs__whats-new', 'List the latest documentation changes (MCP)'),
  row('mcpPrompt', 'mcp__plugin_issue-kit_tracker__board', 'Show the tracker’s board (MCP)'),
  row('mcpPrompt', 'mcp__plugin_issue-kit_tracker__sprint', 'Plan the next sprint (MCP)', '[weeks]'),
  row('mcpPrompt', 'mcp__calendar__agenda', 'Show today’s agenda (MCP)'),
  row('mcpPrompt', 'mcp__calendar__find-slot', 'Find a free meeting slot (MCP)', '<length>'),
];

/** The built-ins that need the terminal (init `terminalSlashCommands`; the menu hides them). */
export const TERMINAL_ONLY: readonly string[] = ['config', 'login', 'theme', 'vim'];

const TERMINAL: Row[] = [
  builtin('config', 'Open the settings panel'),
  builtin('login', 'Sign in'),
  builtin('theme', 'Change the color theme'),
  builtin('vim', 'Toggle vim editing mode'),
];

/** How many commands of each origin the menu lists. */
export const COMMAND_COUNTS = {
  builtin: BUILTIN.length,
  custom: CUSTOM.length,
  plugin: PLUGIN.length,
  account: ACCOUNT.length,
  mcpPrompt: MCP_PROMPTS.length,
} as const;

/** The 96 commands the menu lists. */
export const MENU_COMMANDS: readonly Row[] = [...BUILTIN, ...CUSTOM, ...PLUGIN, ...ACCOUNT, ...MCP_PROMPTS];

/** The `commandsChanged` payload's list: the 96, with the terminal-only ones among them. */
export const COMMANDS_96: Value = [
  ...BUILTIN.slice(0, 10),
  ...TERMINAL.slice(0, 2),
  ...BUILTIN.slice(10),
  ...CUSTOM,
  ...PLUGIN,
  ...TERMINAL.slice(2),
  ...ACCOUNT,
  ...MCP_PROMPTS,
];

/** Init's skills for this list (the user's and the project's, a plugin's, the account's). */
export const FIXTURE_SKILLS: readonly string[] = [
  'bench',
  'changelog',
  'dep-audit',
  'deploy-check',
  'explain',
  'fix-flaky',
  'pr-summary',
  'release-draft',
  'standup',
  'triage',
  'issue-kit:triage-plus',
  'anthropic-skills:pdf',
];
