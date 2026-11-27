// What Search finds in Settings (docs/design/redesign/accounts-settings.md 5.1): the sections, and the
// rows that can be opened at (`data-setting-row`), by their labels and by other words. An area that
// draws its page adds its rows.

import { SETTINGS } from '$lib/components/settings/sections';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { CHAT_ROWS, GIT_ROWS, NOTIFY_ROWS } from './general';
import type { SettingsSection } from './sections';

export interface SettingsHit {
  readonly section: SettingsSection;
  readonly row?: string;
  readonly label: MessageKey;
  /** Other words it is found by. */
  readonly words?: string;
}

/** Other words for the sections. */
const WORDS: Readonly<Partial<Record<SettingsSection, string>>> = {
  appearance: 'theme colours look',
  keyboard: 'keys shortcuts hotkeys chords',
  aiAccounts: 'sign in claude link',
  gitProfiles: 'identity author email commit sign hosts github gitlab ssh keys',
  tools: 'extensions plugins mcp servers skills hooks',
  permissions: 'rules allow deny',
  projects: 'folders trust worktrees',
  editor: 'languages servers shell code',
  browserProfiles: 'browser cookies sign in signed private colour',
  browser: 'web pages search smartscreen microsoft camera microphone location clipboard',
  about: 'version updates programs logs licenses problems',
};

const ROWS: readonly SettingsHit[] = [
  {
    section: 'general',
    row: 'open-with-windows',
    label: 'lifetime.autostart',
    words: 'autostart sign in start',
  },
  { section: 'general', row: 'keep-in-tray', label: 'lifetime.keepInTray', words: 'close background' },
  ...[...NOTIFY_ROWS, ...CHAT_ROWS, ...GIT_ROWS].map((r): SettingsHit => ({
    section: 'general',
    row: r.row,
    label: r.label,
    ...(NOTIFY_ROWS.some((n) => n.row === r.row) ? { words: 'notifications notify' } : {}),
    ...(GIT_ROWS.some((g) => g.row === r.row) ? { words: 'git remote rebase merge' } : {}),
  })),
  { section: 'appearance', row: 'theme', label: 'settings.look.theme', words: 'black fog dark light' },
  { section: 'appearance', row: 'text-size', label: 'settings.look.size', words: 'text font' },
  { section: 'appearance', row: 'code-font', label: 'settings.look.font', words: 'mono' },
  { section: 'tools', row: 'tools-server', label: 'tools.group.server', words: 'mcp' },
  { section: 'tools', row: 'tools-skill', label: 'tools.group.skill', words: 'commands' },
  { section: 'tools', row: 'tools-plugin', label: 'tools.group.plugin', words: 'marketplaces' },
  { section: 'tools', row: 'tools-hook', label: 'tools.group.hook' },
  { section: 'editor', row: 'autosave', label: 'settings.editor.autosave', words: 'autosave files' },
  { section: 'editor', row: 'format-on-save', label: 'settings.editor.format', words: 'formatter' },
  { section: 'editor', row: 'shell', label: 'settings.editor.shell', words: 'terminal powershell bash wsl' },
  {
    section: 'browser',
    row: 'browser-search',
    label: 'browser.settings.searchWith',
    words: 'engine duckduckgo google bing',
  },
  { section: 'browser', row: 'browser-smartScreen', label: 'browser.settings.smart', words: 'microsoft' },
  { section: 'browser', row: 'browser-lists', label: 'browser.settings.lists', words: 'microsoft tracking' },
  { section: 'about', row: 'folder-data', label: 'settings.about.folder.data', words: 'folder' },
  { section: 'about', row: 'folder-logs', label: 'settings.about.folder.logs', words: 'folder' },
];

export const SETTINGS_INDEX: readonly SettingsHit[] = SETTINGS.flatMap(({ id, label }): SettingsHit[] => [
  { section: id, label, ...(WORDS[id] ? { words: WORDS[id] } : {}) },
  ...ROWS.filter((row) => row.section === id),
]);
