// The Permissions view's model (W3-07; docs/design/permissions.md): the rules a chat's CLI
// applies (`list_permission_rules`), grouped Allow, Ask and Deny, each by where the rule
// comes from, with why it cannot be changed here. Read-only (roadmap L2): nothing here
// writes a rule; a rule reaches a settings file only through the user's answer on a card,
// which Claude Code saves itself.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { PermissionRule, PermissionRules, RuleBehavior, RuleDescription } from '$lib/runtime/types';

export const BEHAVIORS: readonly RuleBehavior[] = ['allow', 'ask', 'deny'];

/** The scopes in the order the view lists them; any other source comes after them. */
export const SCOPE_ORDER: readonly string[] = [
  'session',
  'cliArg',
  'localSettings',
  'projectSettings',
  'userSettings',
  'policySettings',
  'flagSettings',
  'command',
];

export const BEHAVIOR_LABELS: Readonly<Record<RuleBehavior, MessageKey>> = {
  allow: 'permissions.behavior.allow',
  ask: 'permissions.behavior.ask',
  deny: 'permissions.behavior.deny',
};

/** Where a rule comes from, as the view names it (the CLI's source names). */
export const SOURCE_LABELS: Readonly<Record<string, MessageKey>> = {
  session: 'permissions.source.session',
  cliArg: 'permissions.source.cliArg',
  localSettings: 'permissions.source.localSettings',
  projectSettings: 'permissions.source.projectSettings',
  userSettings: 'permissions.source.userSettings',
  policySettings: 'permissions.source.policySettings',
  flagSettings: 'permissions.source.flagSettings',
  command: 'permissions.source.command',
  mcpMount: 'permissions.source.mcpMount',
  toolsNarrowing: 'permissions.source.toolsNarrowing',
  mcpServerPolicy: 'permissions.source.mcpServerPolicy',
  hostCredential: 'permissions.source.hostCredential',
};

/** The settings file a persistent rule lives in. */
export const SOURCE_FILES: Readonly<Record<string, MessageKey>> = {
  localSettings: 'permissions.file.localSettings',
  projectSettings: 'permissions.file.projectSettings',
  userSettings: 'permissions.file.userSettings',
};

/**
 * Why a rule is not changed here, by where it lives: `managed` (your organization's policy),
 * `session` (this chat only, until Claude Code restarts), `launch` (Monolith's launch
 * settings, which protect its own data), `file` (a settings file: it changes only there),
 * `command` (a command granted it), `other`.
 */
export type RuleWhere = 'managed' | 'session' | 'launch' | 'file' | 'command' | 'other';

export const WHERE_LABELS: Readonly<Record<RuleWhere, MessageKey>> = {
  managed: 'permissions.where.managed',
  session: 'permissions.where.session',
  launch: 'permissions.where.launch',
  file: 'permissions.where.file',
  command: 'permissions.where.command',
  other: 'permissions.where.other',
};

export function ruleWhere(rule: Pick<PermissionRule, 'source' | 'editability'>): RuleWhere {
  switch (rule.source) {
    case 'policySettings':
      return 'managed';
    case 'session':
    case 'cliArg':
      return 'session';
    case 'flagSettings':
      return 'launch';
    case 'localSettings':
    case 'projectSettings':
    case 'userSettings':
      return 'file';
    case 'command':
      return 'command';
    default:
      return rule.editability === 'persistent'
        ? 'file'
        : rule.editability === 'session'
          ? 'session'
          : 'other';
  }
}

/** The tool a rule names: `Bash(npm test:*)` -> `Bash`. */
export function ruleTool(rule: string): string {
  const open = rule.indexOf('(');
  return (open >= 0 ? rule.slice(0, open) : rule).trim();
}

/**
 * A rule's reading around its own words, as shown: the CLI's text with its own spaces (the
 * prefix ends with one, V1). A word that would touch the rule's words gets a space.
 */
export function readingParts(d: RuleDescription): { before: string; own: string; after: string } {
  const own = d.emphasis ?? '';
  const after = d.suffix ?? '';
  return {
    before: own !== '' && /\w$/u.test(d.prefix) ? `${d.prefix} ` : d.prefix,
    own,
    after: /^\w/u.test(after) ? ` ${after}` : after,
  };
}

/** A rule's reading as one line. */
export function ruleReading(d: RuleDescription): string {
  const { before, own, after } = readingParts(d);
  return `${before}${own}${after}`;
}

/**
 * Whether a rule matches the view's filter: a word anywhere in the rule or its reading
 * (case-insensitive), the rule's own tool, or an MCP tool of a server-wide rule
 * (`mcp__tracker` covers `mcp__tracker__search`). An empty filter matches every rule.
 */
export function matchesFilter(rule: Pick<PermissionRule, 'rule' | 'description'>, filter: string): boolean {
  const f = filter.trim().toLowerCase();
  if (f === '') return true;
  const text = rule.rule.toLowerCase();
  if (text.includes(f)) return true;
  const tool = ruleTool(rule.rule).toLowerCase();
  if (tool !== '' && f.startsWith(`${tool}__`)) return true;
  const d = rule.description;
  return d !== null && ruleReading(d).toLowerCase().includes(f);
}

export interface RuleGroup {
  source: string;
  rules: PermissionRule[];
}

export interface BehaviorSection {
  behavior: RuleBehavior;
  /** Rules of this behavior that match the filter. */
  count: number;
  groups: RuleGroup[];
}

function scopeRank(source: string): number {
  const i = SCOPE_ORDER.indexOf(source);
  return i < 0 ? SCOPE_ORDER.length : i;
}

/** Allow, Ask and Deny (always all three), each grouped by scope in SCOPE_ORDER. */
export function ruleSections(rules: PermissionRules | null, filter = ''): BehaviorSection[] {
  const shown = (rules?.rules ?? []).filter((r) => matchesFilter(r, filter));
  return BEHAVIORS.map((behavior) => {
    const of = shown.filter((r) => r.behavior === behavior);
    const sources = [...new Set(of.map((r) => r.source))].sort(
      (a, b) => scopeRank(a) - scopeRank(b) || a.localeCompare(b),
    );
    return {
      behavior,
      count: of.length,
      groups: sources.map((source) => ({ source, rules: of.filter((r) => r.source === source) })),
    };
  });
}

/** How many rules match the filter, and how many there are. */
export function ruleCounts(rules: PermissionRules | null, filter = ''): { shown: number; total: number } {
  const all = rules?.rules ?? [];
  return { shown: all.filter((r) => matchesFilter(r, filter)).length, total: all.length };
}

export interface FolderRow {
  path: string;
  /** Where the CLI says it comes from; null for a folder of the chat's list it did not report. */
  source: string | null;
  /** In the chat's Folders list (passed as `--add-dir` on every start). */
  listed: boolean;
}

const samePath = (a: string, b: string) =>
  a.replace(/[\\/]+$/u, '').toLowerCase() === b.replace(/[\\/]+$/u, '').toLowerCase();

/**
 * The folders of the chat's permission scope: what the CLI reports (with its source), then
 * the chat's own Folders list entries it does not report yet (they apply from the next start).
 */
export function folderRows(rules: PermissionRules | null, addDirs: readonly string[]): FolderRow[] {
  const reported = rules?.workspaceDirectories ?? [];
  const rows: FolderRow[] = reported.map((d) => ({
    path: d.path,
    source: d.source,
    listed: addDirs.some((f) => samePath(f, d.path)),
  }));
  for (const f of addDirs)
    if (!reported.some((d) => samePath(d.path, f))) rows.push({ path: f, source: null, listed: true });
  return rows;
}
