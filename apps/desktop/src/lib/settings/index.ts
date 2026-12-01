// What Search finds in Settings: the sections, and the
// rows that can be opened at (`data-setting-row`), by their labels and by other words. An area that
// draws its page adds its rows. A row that depends on what there is (a language the manager reports,
// a card of an account or a project) is found only while some page has it: the page opens at a thing
// that has it (`accountWith`, `projectHas`).

import { SETTINGS } from '$lib/components/settings/sections';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { BINDABLE_ACTIONS } from '$lib/keys/actions';
import { languageName } from '$lib/lsp/languages';
import type { ProfileView } from '$lib/runtime/types';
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

/** Other words for the sections: also the words of their heads' menus and of cards that come and go. */
const WORDS: Readonly<Partial<Record<SettingsSection, string>>> = {
  appearance: 'theme colours look',
  keyboard: 'keys shortcuts hotkeys chords',
  aiAccounts: 'sign in claude link plan rename sign out remove organization rules policy program',
  gitProfiles: 'identity author email commit sign hosts github gitlab ssh keys',
  tools: 'extensions plugins mcp servers skills hooks',
  permissions: 'rules allow deny',
  projects: 'folders add folder trust worktrees open folder rename remove locate',
  editor: 'languages servers shell code',
  browserProfiles: 'browser cookies sign in signed private colour color icon avatar',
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
  { section: 'appearance', row: 'theme', label: 'settings.look.theme', words: 'dusk fog dark light colours' },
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
  { section: 'editor', row: 'wrap-lines', label: 'settings.editor.wrap', words: 'word wrap long lines' },
  {
    section: 'editor',
    row: 'show-spaces',
    label: 'settings.editor.spaces',
    words: 'whitespace tabs invisible',
  },
  {
    section: 'editor',
    row: 'lsp-auto-update',
    label: 'settings.editor.autoUpdate',
    words: 'language servers updates',
  },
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
  {
    section: 'about',
    row: 'updates-automatic',
    label: 'settings.about.automatic',
    words: 'updates version new',
  },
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

// ---- Rows that some things have ----

/** What of an account its page's cards depend on. */
export interface AccountFacts {
  /** Signed in: its limits show. */
  readonly signedIn: boolean;
  /** An organization's: where its chats may continue shows. */
  readonly organization: boolean;
}

export const accountFacts = (view: ProfileView): AccountFacts => ({
  signedIn: view.signIn === 'signedIn',
  organization: view.plan?.kind === 'organization',
});

/** What of a project its page's cards depend on. */
export interface ProjectFacts {
  /** The folder is gone: only Locate shows. */
  readonly missing: boolean;
  /** In a repository (New worktree shows); null: not read yet. */
  readonly repository: boolean | null;
}

/** A project's facts: what New worktree read of it (`unread`: it could not, and says so instead). */
export const projectFacts = (
  project: { readonly missing: boolean },
  setup: { readonly repository: boolean } | undefined,
  unread: boolean,
): ProjectFacts => ({ missing: project.missing, repository: unread ? false : (setup?.repository ?? null) });

interface ThingRow {
  readonly row: string;
  readonly label: MessageKey;
  readonly words: string;
}

/** The cards of an account's page, by the row that stands for each (AccountsPage). */
const ACCOUNT_ROWS: readonly (ThingRow & { readonly has: (facts: AccountFacts) => boolean })[] = [
  { row: 'sign-in', label: 'account.card.signIn', words: 'sign in again signed out', has: () => true },
  {
    row: 'limits',
    label: 'account.card.limits',
    words: 'usage resets hours week extra check',
    has: (facts) => facts.signedIn,
  },
  {
    row: 'account',
    label: 'account.card.account',
    words: 'e-mail email plan organization profile folder version billing subscription',
    has: () => true,
  },
  {
    row: 'continue-in',
    label: 'continue.rules.card',
    words: 'organization continue move hand off',
    has: (facts) => facts.organization,
  },
  {
    row: 'look',
    label: 'mark.editor.change',
    words: 'icon colour color avatar sign letter emoji',
    has: () => true,
  },
];

/** The cards of a project's page, by the row that stands for each (ProjectDetail and its cards). */
const PROJECT_ROWS: readonly (ThingRow & { readonly has: (facts: ProjectFacts) => boolean | null })[] = [
  {
    row: 'git-profile',
    label: 'settings.projects.git',
    words: 'commits identity author repositories',
    has: (facts) => !facts.missing,
  },
  {
    row: 'copy-files',
    label: 'settings.projects.worktree.copy',
    words: 'new worktree worktreeinclude',
    has: (facts) => (facts.missing ? false : facts.repository),
  },
  {
    row: 'run',
    label: 'settings.projects.worktree.run',
    words: 'new worktree command',
    has: (facts) => (facts.missing ? false : facts.repository),
  },
  {
    row: 'browser-profile',
    label: 'settings.projects.browser',
    words: 'browser tabs last used',
    has: (facts) => !facts.missing,
  },
  { row: 'trust', label: 'settings.projects.trust', words: 'trusted review', has: (facts) => !facts.missing },
];

/**
 * Of `things` (in the order they are asked in), the first whose page has `row`. One that does not
 * know yet (null) comes back with `known: false` before any after it is taken: once it is read the
 * walk goes on, so the answer is the same whichever reads came back first. Undefined: none, or
 * `row` is no row of such a page.
 */
function firstWith<T>(
  rows: readonly (ThingRow & { readonly has: (facts: T) => boolean | null })[],
  row: string,
  things: readonly { readonly id: string; readonly facts: T }[],
): { id: string; known: boolean } | undefined {
  const of = rows.find((r) => r.row === row);
  if (!of) return undefined;
  for (const thing of things) {
    const has = of.has(thing.facts);
    if (has !== false) return { id: thing.id, known: has === true };
  }
  return undefined;
}

/** The account AI accounts opens at for `row`: `shown` when it has it, else the first that does. */
export function accountWith(
  row: string,
  shown: string | null,
  accounts: readonly { readonly id: string; readonly facts: AccountFacts }[],
): string | undefined {
  const here = accounts.find((a) => a.id === shown);
  return firstWith(ACCOUNT_ROWS, row, [...(here ? [here] : []), ...accounts])?.id;
}

/**
 * The project Projects opens at for `row`: `shown` when it has it, else the first that does;
 * `known: false` while the next to look at is a project not read yet (read it, then ask again).
 */
export function projectHas(
  row: string,
  shown: string | null,
  projects: readonly { readonly id: string; readonly facts: ProjectFacts }[],
): { id: string; known: boolean } | undefined {
  const here = projects.find((p) => p.id === shown);
  return firstWith(PROJECT_ROWS, row, [...(here ? [here] : []), ...projects]);
}

// ---- The index ----

/** What there is that rows depend on. */
export interface SettingsWorld {
  /** The languages Editor and terminal draws, by id (the manager's overview); null: not read yet. */
  readonly languages: readonly string[] | null;
  readonly accounts: readonly AccountFacts[];
  readonly projects: readonly ProjectFacts[];
}

/** The sections and their rows, as Search finds them now. */
export function settingsIndex(world: SettingsWorld): SettingsHit[] {
  const some = <T>(things: readonly T[], has: (facts: T) => boolean | null) =>
    things.some((facts) => has(facts) !== false);
  // A row per language the manager reports, by its language id, where the page has them: before the
  // update of their servers and the terminal's shell.
  const languages = (world.languages ?? []).map((id): SettingsHit => ({
    section: 'editor',
    row: id,
    label: 'settings.editor.languages',
    name: languageName(id),
    place: 'settings.editor.languages',
    words: 'language server',
  }));
  const after = ROWS.findIndex((hit) => hit.row === 'lsp-auto-update');
  const own: SettingsHit[] = [
    ...ROWS.slice(0, after),
    ...languages,
    ...ROWS.slice(after),
    ...ACCOUNT_ROWS.filter((r) => some(world.accounts, r.has)).map(({ row, label, words }): SettingsHit => ({
      section: 'aiAccounts',
      row,
      label,
      words,
    })),
    ...PROJECT_ROWS.filter((r) => some(world.projects, r.has)).map(({ row, label, words }): SettingsHit => ({
      section: 'projects',
      row,
      label,
      words,
    })),
  ];
  return SETTINGS.flatMap(({ id, label }): SettingsHit[] => [
    { section: id, label, ...(WORDS[id] ? { words: WORDS[id] } : {}) },
    ...own.filter((row) => row.section === id),
  ]);
}
