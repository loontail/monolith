// Settings, Tools as plain functions: the groups and their
// rows, the words of a row's scope and menu, why a switch cannot move. Nothing here calls anything.

import { visibleLine } from '@monolith/design-system/visibleText';
import { CONNECTOR_SETTINGS_URL } from '$lib/extensions/model';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { ProjectId } from '$lib/runtime/types';
import type { LibraryScope, ToolGroup, ToolMenu, ToolRow, ToolsView } from './port';

type Translate = (key: MessageKey, params?: Params) => string;

export const GROUPS: readonly ToolGroup[] = ['server', 'skill', 'plugin', 'hook'];

export const GROUP_LABEL: Readonly<Record<ToolGroup, MessageKey>> = {
  server: 'tools.group.server',
  skill: 'tools.group.skill',
  plugin: 'tools.group.plugin',
  hook: 'tools.group.hook',
};

export const GROUP_EMPTY: Readonly<Record<ToolGroup, MessageKey>> = {
  server: 'tools.empty.server',
  skill: 'tools.empty.skill',
  plugin: 'tools.empty.plugin',
  hook: 'tools.empty.hook',
};

const MENU_LABEL: Readonly<Record<ToolMenu, MessageKey>> = {
  signIn: 'tools.menu.signIn',
  options: 'tools.menu.options',
  update: 'tools.menu.update',
  edit: 'tools.menu.edit',
  remove: 'tools.menu.removeItem',
  accountSettings: 'tools.menu.accountSettings',
};

export function menuLabel(item: ToolMenu): MessageKey {
  return MENU_LABEL[item];
}

/** What a row's menu button is called: what its menu holds, and the row ("Edit, remove pdf",
 * "Options, update, remove issue-kit", "Open account settings: brand"). */
export function menuName(items: readonly ToolMenu[], name: string, t: Translate): string {
  if (items.length === 1 && items[0] === 'accountSettings') return t('tools.menu.accountOf', { name });
  // A word of a menu that asks first ends in an ellipsis; the button's name says the word.
  const word = (item: ToolMenu) => t(MENU_LABEL[item]).replace(/…$/u, '');
  const words = items.map((item, i) => (i === 0 ? word(item) : word(item).toLowerCase()));
  return t('tools.menu.of', { items: words.join(', '), name });
}

/** The rows of each group, in the core's order (by name, then whose). */
export function grouped(view: ToolsView | null): Record<ToolGroup, ToolRow[]> {
  const out: Record<ToolGroup, ToolRow[]> = { server: [], skill: [], plugin: [], hook: [] };
  for (const row of view?.rows ?? []) out[row.group].push(row);
  return out;
}

/** A row's name: a hook without a script's name is its kind. */
export function rowName(row: ToolRow, t: Translate): string {
  if (row.name !== '') return visibleLine(row.name);
  switch (row.hook?.kind) {
    case 'prompt':
      return t('tools.hook.prompt');
    case 'agent':
      return t('tools.hook.agent');
    default:
      return row.hook?.event ?? '';
  }
}

/** Whose it is, as the row's value says: the project, every project, or the organization. */
export function scopeText(row: Pick<ToolRow, 'scope'>, t: Translate): string {
  if (row.scope.kind === 'managed') return t('tools.scope.organization');
  if (row.scope.kind === 'user') return t('tools.scope.all');
  return visibleLine(row.scope.label);
}

/** What a removal takes it from: "atlas", "all projects", "atlas, shared in the repository". */
export function removalScope(row: ToolRow, t: Translate): string {
  if (row.scope.kind === 'user' || row.scope.kind === 'managed') return t('tools.scope.allLower');
  const project = visibleLine(row.scope.label);
  const shared = row.server === 'shared' || (row.group === 'plugin' && row.scope.kind === 'project');
  return shared ? t('tools.scope.shared', { project }) : project;
}

/** A hook's tooltip: its event, matcher and command's name, one per line. */
export function hookTip(row: ToolRow, t: Translate): string | undefined {
  if (!row.hook) return undefined;
  const parts = [row.hook.event, row.hook.matcher, row.name].filter((p): p is string => !!p);
  return parts.length > 0 ? parts.map((p) => visibleLine(p)).join('\n') || t('tools.group.hook') : undefined;
}

/** Why a switch stays where it is; undefined: it moves. */
export function lockWhy(row: ToolRow, t: Translate): string | undefined {
  return row.locked === 'managed' || row.locked === 'policy' ? t('tools.locked') : undefined;
}

/** The CLI's scope of a plugin or server row. */
export function cliScope(row: ToolRow): LibraryScope {
  if (row.scope.kind === 'local') return 'local';
  if (row.scope.kind === 'project') {
    if (row.group === 'server') return row.server === 'shared' ? 'project' : 'local';
    return 'project';
  }
  return 'user';
}

/** The project a row's CLI command runs in. */
export function rowProject(row: ToolRow): ProjectId | null {
  return row.scope.kind === 'user' || row.scope.kind === 'managed' ? null : row.scope.projectId;
}

/** Two rows that show the same name in the same group: their tooltips say which file is which. */
export function twins(rows: readonly ToolRow[], row: ToolRow): boolean {
  return rows.some((r) => r.id !== row.id && r.name === row.name && r.scope.label === row.scope.label);
}

/** The account website's page where a connector or a synced skill is switched: a link-out after the
 * whole address is shown. */
export function accountSettingsUrl(row: Pick<ToolRow, 'group'>): string {
  return row.group === 'skill' ? SKILLS_SETTINGS_URL : CONNECTOR_SETTINGS_URL;
}

const SKILLS_SETTINGS_URL = 'https://claude.ai/customize/skills';
