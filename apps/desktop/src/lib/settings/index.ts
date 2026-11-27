// What Search finds in Settings (docs/design/redesign/accounts-settings.md 5.1): the sections, and the
// rows that can be opened at (`data-setting-row`), by their labels and by other words. An area that
// draws its page adds its rows.

import { SETTINGS } from '$lib/components/settings/sections';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { BINDABLE_ACTIONS } from '$lib/keys/actions';
import { LANGUAGE_NAMES } from '$lib/lsp/languages';
import { ABOUT_PROGRAMS } from './about';
import { CHAT_ROWS, GIT_ROWS, NOTIFY_ROWS } from './general';
import type { SettingsSection } from './sections';

export interface SettingsHit {
  readonly section: SettingsSection;
  readonly row?: string;
  readonly label: MessageKey;
  /** Its name where that is a proper name, not words to translate (a language); else its label. */
  readonly name?: string;
  /** Where Search says it is, where its section says too little: "Languages" for a language. */
  readonly place?: MessageKey;
  /** Other words it is found by. */
  readonly words?: string;
}

/** What Search shows for a hit. */
export function hitText(hit: SettingsHit, t: (key: MessageKey) => string): string {
  return hit.name ?? t(hit.label);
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
    ...(r.words ? { words: r.words } : {}),
  })),
  { section: 'appearance', row: 'theme', label: 'settings.look.theme', words: 'black fog dark light' },
  { section: 'appearance', row: 'text-size', label: 'settings.look.size', words: 'text font' },
  { section: 'appearance', row: 'code-font', label: 'settings.look.font', words: 'mono' },
  ...BINDABLE_ACTIONS.map((action): SettingsHit => ({
    section: 'keyboard',
    row: `key-${action.id}`,
    label: action.label,
    words: 'shortcut keys',
  })),
  { section: 'tools', row: 'tools-server', label: 'tools.group.server', words: 'mcp' },
  { section: 'tools', row: 'tools-skill', label: 'tools.group.skill', words: 'commands' },
  { section: 'tools', row: 'tools-plugin', label: 'tools.group.plugin', words: 'marketplaces' },
  { section: 'tools', row: 'tools-hook', label: 'tools.group.hook' },
  { section: 'editor', row: 'autosave', label: 'settings.editor.autosave', words: 'autosave files' },
  { section: 'editor', row: 'format-on-save', label: 'settings.editor.format', words: 'formatter' },
  // Every language of the catalog: a row each, by its language id.
  ...Object.entries(LANGUAGE_NAMES).map(([id, name]): SettingsHit => ({
    section: 'editor',
    row: id,
    label: 'settings.editor.languages',
    name,
    place: 'settings.editor.languages',
    words: 'language server',
  })),
  {
    section: 'editor',
    row: 'terminal-shell',
    label: 'settings.editor.shell',
    words: 'terminal powershell bash wsl',
  },
  {
    section: 'browser',
    row: 'browser-search',
    label: 'browser.settings.searchWith',
    words: 'engine duckduckgo google bing',
  },
  { section: 'browser', row: 'browser-smartScreen', label: 'browser.settings.smart', words: 'microsoft' },
  { section: 'browser', row: 'browser-lists', label: 'browser.settings.lists', words: 'microsoft tracking' },
  ...ABOUT_PROGRAMS.map((program): SettingsHit => ({
    section: 'about',
    row: `program-${program.id}`,
    label: program.label,
    words: 'program version install',
  })),
  { section: 'about', row: 'folder-data', label: 'settings.about.folder.data', words: 'folder' },
  { section: 'about', row: 'folder-logs', label: 'settings.about.folder.logs', words: 'folder' },
  {
    section: 'about',
    row: 'folder-licenses',
    label: 'settings.about.folder.licenses',
    words: 'licences notices',
  },
];

export const SETTINGS_INDEX: readonly SettingsHit[] = SETTINGS.flatMap(({ id, label }): SettingsHit[] => [
  { section: id, label, ...(WORDS[id] ? { words: WORDS[id] } : {}) },
  ...ROWS.filter((row) => row.section === id),
]);
