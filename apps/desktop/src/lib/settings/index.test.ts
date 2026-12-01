// Search's index of Settings against what it indexes: the languages the manager reports, each by its
// own name (every language of the catalog has one), and the cards of the accounts and projects there
// are, each opened at a thing that has it.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { LANGUAGE_NAMES } from '$lib/lsp/languages';
import { settingRows } from '$lib/search/all';
import { entryOf } from '$lib/components/settings/sections';
import {
  accountWith,
  hitText,
  projectFacts,
  projectHas,
  settingsIndex,
  type AccountFacts,
  type ProjectFacts,
  type SettingsWorld,
} from './index';

const NOTHING: SettingsWorld = { languages: null, accounts: [], projects: [] };
const rowsOf = (world: Partial<SettingsWorld>, section: string) =>
  settingsIndex({ ...NOTHING, ...world })
    .filter((hit) => hit.section === section && hit.row !== undefined)
    .map((hit) => hit.row);

describe('the index of Settings', () => {
  it('has a row for each language the manager reports, by its name; none before it was read', () => {
    const catalog = readFileSync(
      new URL('../../../../../crates/monolith-lsp-manager/catalog/servers.toml', import.meta.url),
      'utf8',
    );
    const ids = [
      ...new Set(
        [...catalog.matchAll(/^languages = \[([^\]]*)\]/gmu)].flatMap((m) =>
          [...(m[1] ?? '').matchAll(/"([^"]+)"/gu)].map((l) => l[1] ?? ''),
        ),
      ),
    ];
    expect(ids.length).toBeGreaterThan(10);
    // Every language of the catalog is said by its name, not by its id.
    expect(ids.filter((id) => !(id in LANGUAGE_NAMES))).toEqual([]);
    const languages = settingsIndex({ ...NOTHING, languages: ids }).filter((hit) => hit.name !== undefined);
    expect(languages.map((hit) => hit.row)).toEqual(ids);
    expect(languages.map((hit) => hit.name)).toEqual(ids.map((id) => LANGUAGE_NAMES[id]));
    // A language the manager does not report on this PC (no server for it here) is no row.
    expect(rowsOf({ languages: ['rust', 'python'] }, 'editor')).toEqual([
      'autosave',
      'format-on-save',
      'wrap-lines',
      'show-spaces',
      'rust',
      'python',
      'lsp-auto-update',
      'terminal-shell',
    ]);
    expect(rowsOf({}, 'editor')).toEqual([
      'autosave',
      'format-on-save',
      'wrap-lines',
      'show-spaces',
      'lsp-auto-update',
      'terminal-shell',
    ]);
  });

  it('finds a language by its name, and the shell of terminals apart from the Shell language', () => {
    const index = settingsIndex({ ...NOTHING, languages: ['python', 'shell', 'rust'] });
    const found = (word: string) =>
      settingRows(
        index,
        [word],
        (hit) => hitText(hit, (key) => en[key]),
        (hit) => en[entryOf(hit.section).label],
      ).map((r) => r.item.row);
    expect(found('python')[0]).toBe('python');
    expect(found('powershell')).toEqual(['terminal-shell']);
    const rows = index.map((hit) => `${hit.section}/${hit.row ?? ''}`);
    expect(new Set(rows).size).toBe(rows.length);
  });

  it('has the cards of accounts that some account has', () => {
    const account = (over: Partial<AccountFacts>): AccountFacts => ({
      signedIn: true,
      organization: false,
      ...over,
    });
    expect(rowsOf({}, 'aiAccounts')).toEqual([]);
    expect(rowsOf({ accounts: [account({ signedIn: false })] }, 'aiAccounts')).toEqual([
      'sign-in',
      'account',
      'look',
    ]);
    expect(rowsOf({ accounts: [account({})] }, 'aiAccounts')).toEqual([
      'sign-in',
      'limits',
      'account',
      'look',
    ]);
    expect(
      rowsOf({ accounts: [account({ signedIn: false }), account({ organization: true })] }, 'aiAccounts'),
    ).toEqual(['sign-in', 'limits', 'account', 'continue-in', 'look']);
  });

  it('has the cards of projects that some project has, New worktree while it may be in a repository', () => {
    const project = (over: Partial<ProjectFacts>): ProjectFacts => ({
      missing: false,
      repository: null,
      ...over,
    });
    const all = ['git-profile', 'copy-files', 'run', 'browser-profile', 'trust'];
    expect(rowsOf({}, 'projects')).toEqual([]);
    expect(rowsOf({ projects: [project({ missing: true, repository: true })] }, 'projects')).toEqual([]);
    expect(rowsOf({ projects: [project({})] }, 'projects')).toEqual(all);
    expect(rowsOf({ projects: [project({ repository: true })] }, 'projects')).toEqual(all);
    expect(rowsOf({ projects: [project({ repository: false })] }, 'projects')).toEqual([
      'git-profile',
      'browser-profile',
      'trust',
    ]);
    // What New worktree could not read says so in its place: it is no repository's card there.
    expect(projectFacts({ missing: false }, undefined, true)).toEqual({ missing: false, repository: false });
    expect(projectFacts({ missing: false }, { repository: true }, false).repository).toBe(true);
    expect(projectFacts({ missing: false }, undefined, false).repository).toBeNull();
  });

  it('opens at the thing shown when it has the card, else at the first that has it', () => {
    const accounts = [
      { id: 'p', facts: { signedIn: false, organization: false } },
      { id: 'w', facts: { signedIn: true, organization: true } },
      { id: 'c', facts: { signedIn: true, organization: false } },
    ];
    expect(accountWith('limits', 'c', accounts)).toBe('c');
    expect(accountWith('limits', 'p', accounts)).toBe('w');
    expect(accountWith('continue-in', 'c', accounts)).toBe('w');
    expect(accountWith('sign-in', 'p', accounts)).toBe('p');
    expect(accountWith('sign-in', null, accounts)).toBe('p');
    expect(accountWith('continue-c', 'p', accounts)).toBeUndefined();
    const projects = [
      { id: 'gone', facts: { missing: true, repository: true } },
      { id: 'plain', facts: { missing: false, repository: false } },
      { id: 'later', facts: { missing: false, repository: null } },
      { id: 'repo', facts: { missing: false, repository: true } },
    ];
    expect(projectHas('trust', 'gone', projects)).toEqual({ id: 'plain', known: true });
    expect(projectHas('trust', 'later', projects)).toEqual({ id: 'later', known: true });
    // One not read yet is read before a later one is taken, the one shown first: the answer is the
    // same whichever reads came back first.
    expect(projectHas('run', 'plain', projects)).toEqual({ id: 'later', known: false });
    expect(projectHas('run', 'later', projects)).toEqual({ id: 'later', known: false });
    expect(projectHas('run', 'later', projects.slice(0, 3))).toEqual({ id: 'later', known: false });
    const read = projects.map((p) =>
      p.id === 'later' ? { ...p, facts: { ...p.facts, repository: false } } : p,
    );
    expect(projectHas('run', 'later', read)).toEqual({ id: 'repo', known: true });
    expect(projectHas('run', 'repo', read)).toEqual({ id: 'repo', known: true });
    expect(projectHas('copy-files', 'plain', projects.slice(0, 2))).toBeUndefined();
    expect(projectHas('locate', 'gone', projects)).toBeUndefined();
  });
});
