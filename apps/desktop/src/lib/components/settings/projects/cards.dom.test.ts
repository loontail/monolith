// The cards of Git profiles on Settings › Projects in a DOM:
// a repository's profile is picked as at the commit button and is the same state,
// the files and the command of new worktrees change only by their dialogs' Save, a changed file is
// never overwritten without the user's word, and a foreign folder's trust goes only by its Remove.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { mockRepoIdentity } from '$lib/dev/mocks/git';
import { gitProfiles, projectRepos } from '$lib/git-profiles';
import { gitProfilesPort, useGitProfilesPort, type GitProfilesPort } from '$lib/git-profiles/port';
import { api, bindings, useApi, type Api } from '$lib/ipc/client';
import { app, browser, cli, settings, ui, worktreeSetup } from '$lib/stores';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import SettingsWindow from '../SettingsWindow.svelte';

const there = async (selector: string) => {
  for (let i = 0; i < 200 && all(selector).length === 0; i++) await settle();
  return $(selector);
};
const gone = async (selector: string) => {
  for (let i = 0; i < 200 && all(selector).length > 0; i++) await settle();
  expect(all(selector), selector).toHaveLength(0);
};
const until = async (check: () => boolean, what: string) => {
  for (let i = 0; i < 200 && !check(); i++) await settle();
  expect(check(), what).toBe(true);
};
const button = (inside: string | HTMLElement, name: string) => {
  const root = typeof inside === 'string' ? $(inside) : inside;
  const found = [...root.querySelectorAll<HTMLElement>('button')].find(
    // Its words without the keys it shows, or its name.
    (b) =>
      b.textContent?.trim().replace(/\s*(Ctrl )?Enter$/u, '') === name ||
      b.getAttribute('aria-label') === name,
  );
  if (!found) throw new Error(`no button ${name}`);
  return found;
};
const pick = async (name: string) => {
  const item = all('[data-overlay="menu"] [role="menuitemradio"]').find((el) =>
    el.textContent?.trim().startsWith(name),
  );
  if (!item) throw new Error(`no pick ${name}`);
  await click(item);
};
/** The dialog over Settings (the window is a dialog too). */
const dialog = () => all('[role="dialog"]').at(-1) as HTMLElement;
const select = () => there('[data-settings-group="git-profile"] [data-measure="profile-select"]');
/** The select of atlas once it names its profile (a list read before may still show). */
const assigned = async () => {
  const chip = () => all('[data-settings-group="git-profile"] [data-measure="profile-select"]')[0];
  await until(() => chip()?.getAttribute('data-profile-select') === 'profile', 'atlas has a profile');
  return chip() as HTMLElement;
};
const typeIn = async (field: HTMLTextAreaElement | HTMLInputElement, text: string) => {
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
};

let core: { [K in keyof Api]: Mock<Api[K]> };
let port: {
  [K in keyof GitProfilesPort]: GitProfilesPort[K] extends (...a: never[]) => unknown
    ? Mock<GitProfilesPort[K]>
    : GitProfilesPort[K];
};

beforeAll(async () => {
  await installDevMocks('ref,git-trusted-folder');
  const seen = Object.fromEntries(
    Object.keys(bindings).map((key) => [key, vi.fn(api[key as keyof Api] as (...args: never[]) => unknown)]),
  );
  core = seen as unknown as typeof core;
  useApi(seen as unknown as Api);
  const real = gitProfilesPort();
  port = Object.fromEntries(
    Object.entries(real).map(([key, f]) => [key, typeof f === 'function' ? vi.fn(f) : f]),
  ) as unknown as typeof port;
  useGitProfilesPort(port as unknown as GitProfilesPort);
  await Promise.all([settings.load(), app.load(), cli.load()]);
}, 60_000);

beforeEach(async () => {
  show(SettingsWindow, {});
  ui.openSettings('projects');
  await there('[data-settings-group="worktree"] [data-setting-row="run"]');
});

afterEach(async () => {
  ui.closeSettings();
  await settle();
  await cleanup();
  vi.restoreAllMocks();
  for (const call of [...Object.values(core), ...Object.values(port)])
    if (typeof call === 'function' && 'mockClear' in call) (call as Mock).mockClear();
});

describe('the card "Git profile"', () => {
  it('shows who commits, and a pick there is the commit button’s state', async () => {
    const chip = await select();
    expect(chip.getAttribute('aria-label')).toBe('Git profile of atlas: Personal');
    expect($('[data-settings-group="git-profile"]').textContent).toContain('Commits');
    // Reading changed nothing.
    expect(port.setIdentity).not.toHaveBeenCalled();
    await click(chip);
    const rows = all('[data-overlay="menu"] [role="menuitemradio"]').map((el) => el.textContent?.trim());
    expect(rows).toEqual(['Personal', 'Work', 'Open source', 'Git’s own settings']);
    await pick('Work');
    expect(port.setIdentity).toHaveBeenCalledExactlyOnceWith('atlas', { kind: 'profile', id: 'work' });
    await until(
      () => chip.getAttribute('aria-label') === 'Git profile of atlas: Work',
      'the select says Work',
    );
    // The repository's own settings changed, as the commit button reads them.
    await until(() => mockRepoIdentity('atlas')?.profileId === 'work', 'the repository commits as Work');
    await click(chip);
    await pick('Git’s own settings');
    expect(port.setIdentity).toHaveBeenLastCalledWith('atlas', { kind: 'own' });
    await until(() => mockRepoIdentity('atlas')?.source === 'own', 'git’s own settings');
    await click(chip);
    await pick('Personal');
    await until(() => mockRepoIdentity('atlas')?.profileId === 'personal', 'back to Personal');
  });

  it('puts the old profile back when the pick cannot be written, and tries again on Try again', async () => {
    const chip = await select();
    port.setIdentity.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'configLocked', message: 'another program is changing it' },
    });
    await click(chip);
    await pick('Work');
    const card = '[data-settings-group="git-profile"]';
    await until(() => ($(card).textContent ?? '').includes('could not be written'), 'the failure is said');
    // In the words of its code, not the core's own.
    expect($(card).textContent).toContain(
      'The profile could not be written: Another program is changing the repository’s settings',
    );
    expect(chip.getAttribute('aria-label')).toBe('Git profile of atlas: Personal');
    await click(button(card, 'Try again'));
    expect(port.setIdentity).toHaveBeenLastCalledWith('atlas', { kind: 'profile', id: 'work' });
    await until(
      () => chip.getAttribute('aria-label') === 'Git profile of atlas: Work',
      'written the second time',
    );
    await click(chip);
    await pick('Personal');
    await until(() => mockRepoIdentity('atlas')?.profileId === 'personal', 'back to Personal');
  });

  it('says why the repositories cannot be listed and lists them again on Try again', async () => {
    // Another project, then atlas again: the card reads its list anew.
    ui.openSettings('projects', { project: 'web-admin' });
    await until(
      () => (all('[data-detail-head]')[0]?.textContent ?? '').includes('web-admin'),
      'web-admin shows',
    );
    await there('[data-settings-group="git-profile"] [data-setting-row="git-profile"]');
    port.projectRepos.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'gitMissing', message: 'git is missing' },
    });
    ui.openSettings('projects', { project: 'atlas' });
    const failed = await there('[data-setting-row="git-profile"][data-row-state="failed"]');
    expect(failed.textContent).toContain('Repositories could not be read');
    expect(failed.textContent).toContain('Git is not installed');
    await click(button(failed, 'Try again'));
    await select();
  });

  it('waits without words while who commits is not read, and is off where git cannot read', async () => {
    ui.openSettings('projects', { project: 'web-admin' });
    await until(
      () => (all('[data-detail-head]')[0]?.textContent ?? '').includes('web-admin'),
      'web-admin shows',
    );
    await there('[data-settings-group="git-profile"] [data-setting-row="git-profile"]');
    port.projectRepos.mockResolvedValueOnce({
      status: 'ok',
      data: [
        { id: 'atlas', name: 'atlas', rel: '', kind: 'root', identity: null, error: null },
        {
          id: 'atlas-web',
          name: 'web',
          rel: 'web',
          kind: 'nested',
          identity: null,
          error: { kind: 'refused', code: null, message: 'the folder belongs to another Windows user' },
        },
      ],
    });
    ui.openSettings('projects', { project: 'atlas' });
    await until(() => $('[data-detail-head]').textContent?.includes('atlas') === true, 'atlas shows');
    const chip = await there('[data-project-repo="atlas"] [data-profile-select="unknown"]');
    expect(chip.getAttribute('aria-label')).toBe('Git profile of atlas');
    expect(chip.getAttribute('aria-busy')).toBe('true');
    expect((chip as HTMLButtonElement).disabled).toBe(true);
    expect(chip.textContent?.trim()).toBe('');
    // Nothing is being read in a repository git cannot read: it says why, and its select is off.
    const unread = $('[data-project-repo="atlas-web"]');
    expect(unread.textContent).toContain('The folder belongs to another Windows user');
    const off = $('[data-project-repo="atlas-web"] [data-measure="profile-select"]') as HTMLButtonElement;
    expect(off.disabled).toBe(true);
    expect(off.getAttribute('aria-busy')).toBeNull();
    expect($('[data-settings-group="git-profile"]').textContent).not.toContain('Choose a Git profile');
    expect(port.setIdentity).not.toHaveBeenCalled();
  });

  it('waits for the profile it names while the profiles are not read, and never offers to clear it', async () => {
    const chip = await assigned();
    const named = chip.getAttribute('aria-label');
    const { profiles } = gitProfiles;
    try {
      // On their way: the repository's profile is not known yet, so neither is its face.
      gitProfiles.loaded = false;
      gitProfiles.profiles = [];
      await until(() => chip.getAttribute('data-profile-select') === 'unknown', 'it waits');
      expect(chip.getAttribute('aria-busy')).toBe('true');
      expect((chip as HTMLButtonElement).disabled).toBe(true);
      expect(chip.getAttribute('aria-label')).toBe('Git profile of atlas');
      expect(chip.textContent?.trim()).toBe('');
      // They failed: it opens on the failure and its Try again, with nothing to pick.
      gitProfiles.loaded = true;
      gitProfiles.failed = { kind: 'storage', code: 'databaseUnavailable', message: 'no database' };
      await until(() => chip.getAttribute('aria-busy') === null, 'it waits no more');
      expect((chip as HTMLButtonElement).disabled).toBe(false);
      expect(chip.getAttribute('data-profile-select')).toBe('unknown');
      await click(chip);
      const menu = await there('[data-overlay="menu"]');
      expect(menu.textContent).toContain('Git profiles could not be read');
      expect(all('[data-overlay="menu"] [role="menuitemradio"]')).toHaveLength(0);
      await press('Escape');
      await gone('[data-overlay="menu"]');
    } finally {
      gitProfiles.failed = null;
      gitProfiles.profiles = profiles;
    }
    await until(() => chip.getAttribute('aria-label') === named, 'its profile again');
    expect(port.setIdentity).not.toHaveBeenCalled();
  });

  it('opens a menu without a line over Git’s own settings where there is no profile', async () => {
    const chip = await assigned();
    const named = chip.getAttribute('aria-label');
    const { profiles } = gitProfiles;
    try {
      gitProfiles.profiles = [];
      await until(() => chip.getAttribute('data-profile-select') === 'own', 'git’s own identity');
      await click(chip);
      const menu = await there('[data-overlay="menu"]');
      const picks = all('[data-overlay="menu"] [role="menuitemradio"]').map((el) => el.textContent?.trim());
      expect(picks).toEqual(['Git’s own settings']);
      expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(0);
      await press('Escape');
      await gone('[data-overlay="menu"]');
    } finally {
      gitProfiles.profiles = profiles;
    }
    await until(() => chip.getAttribute('aria-label') === named, 'its profile again');
    expect(port.setIdentity).not.toHaveBeenCalled();
  });
});

describe('the card "New worktree"', () => {
  it('shows the files and the command, and saves the files only by Save', async () => {
    const card = $('[data-settings-group="worktree"]');
    expect(card.textContent).toContain('.env');
    expect(card.textContent).toContain('pnpm install');
    // The patterns and the command are both in mono, as their dialogs write them.
    for (const row of ['copy-files', 'run'])
      expect(all(`[data-setting-row="${row}"] .font-mono`).length, row).toBe(1);
    expect(core.projectWorktreeSet).not.toHaveBeenCalled();
    await click(button('[data-setting-row="copy-files"]', 'Edit the files new worktrees copy'));
    const field = (await there('[data-copy-files]')) as HTMLTextAreaElement;
    expect(field.value).toBe('.env');
    await typeIn(field, '.env\n../secrets/.env');
    expect(document.body.textContent).toContain('Not a path in the project: ../secrets/.env');
    expect(button(dialog(), 'Save').hasAttribute('disabled')).toBe(true);
    await typeIn(field, '.env\n\nconfig/local.json  ');
    field.focus();
    await press('Enter', { ctrlKey: true });
    await gone('[data-copy-files]');
    expect(core.projectWorktreeSet).toHaveBeenCalledOnce();
    const [project, change] = core.projectWorktreeSet.mock.calls[0] ?? [];
    expect(project).toBe('atlas');
    expect(change?.patterns).toEqual(['.env', 'config/local.json']);
    expect(change?.version?.tag).toBeTruthy();
    expect(change?.run).toBeUndefined();
    await until(() => (card.textContent ?? '').includes('.env, config/local.json'), 'the card shows them');
  });

  it('never overwrites a file that changed meanwhile without the user’s word', async () => {
    await click(button('[data-setting-row="copy-files"]', 'Edit the files new worktrees copy'));
    const field = (await there('[data-copy-files]')) as HTMLTextAreaElement;
    core.projectWorktreeSet.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'conflict', message: 'the file changed on disk' },
    });
    await typeIn(field, '.env\ncerts/');
    await click(button(dialog(), 'Save'));
    await there('[data-copy-files-changed]');
    expect(document.body.textContent).toContain('The file was changed');
    // "Use the new file": what is on disk now, nothing written.
    const writes = core.projectWorktreeSet.mock.calls.length;
    await click(button(dialog(), 'Use the new file'));
    await gone('[data-copy-files-changed]');
    expect(core.projectWorktreeSet.mock.calls.length).toBe(writes);
    expect(field.value).not.toContain('certs/');
    // Again, and "Save anyway": written over the version on disk now.
    core.projectWorktreeSet.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'conflict', message: 'the file changed on disk' },
    });
    await typeIn(field, '.env\ncerts/');
    await click(button(dialog(), 'Save'));
    await there('[data-copy-files-changed]');
    const reads = core.projectWorktreeGet.mock.calls.length;
    await click(button(dialog(), 'Save anyway'));
    await gone('[data-copy-files]');
    expect(core.projectWorktreeGet.mock.calls.length).toBeGreaterThan(reads);
    expect(core.projectWorktreeSet.mock.lastCall?.[1].patterns).toEqual(['.env', 'certs/']);
  });

  it('says which pattern the core refused', async () => {
    await click(button('[data-setting-row="copy-files"]', 'Edit the files new worktrees copy'));
    const field = (await there('[data-copy-files]')) as HTMLTextAreaElement;
    await typeIn(field, '.env\n.credentials.json');
    field.focus();
    await press('Enter', { ctrlKey: true });
    await until(
      () => (document.body.textContent ?? '').includes('Protected file name: .credentials.json'),
      'the protected name is named',
    );
    await press('Escape');
    await gone('[data-copy-files]');
  });

  it('keeps each second line to one line, the command in the mono face at the line’s size', async () => {
    const copies = $('[data-setting-row="copy-files"] [id$="-detail"] > .truncate');
    expect(copies.textContent?.trim()).toBe(worktreeSetup.of('atlas')?.patterns.join(', '));
    const command = $('[data-setting-row="run"] [id$="-detail"] > .truncate');
    expect(command.textContent?.trim()).toBe('pnpm install');
    // `font-mono` is the face alone; `mono` would make it smaller than the line.
    expect(command.classList.contains('font-mono')).toBe(true);
    expect(command.classList.contains('mono')).toBe(false);
  });

  it('says why it cannot be read in the page’s words, busy while it reads again', async () => {
    core.projectWorktreeGet.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'platform', code: 'unavailable', message: 'the file system call failed' },
    });
    await worktreeSetup.load('atlas');
    const failed = await there('[data-setting-row="worktree"][data-row-state="failed"]');
    expect(failed.textContent).toContain('New worktree could not be read');
    expect(failed.textContent).toContain('The file system call failed');
    let answer: (value: Awaited<ReturnType<Api['projectWorktreeGet']>>) => void = () => {};
    core.projectWorktreeGet.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await click(button(failed, 'Try again'));
    // The row and its button stay while it reads.
    expect(button(failed, 'Try again').getAttribute('aria-busy')).toBe('true');
    answer({ status: 'error', error: { kind: 'refused', code: 'gitMissing', message: 'git is missing' } });
    await until(() => (failed.textContent ?? '').includes('Git is not installed'), 'in the words of 6.19');
    await click(button(failed, 'Try again'));
    await there('[data-settings-group="worktree"] [data-setting-row="run"]');
  });

  it('takes no room for a project outside a repository; the page before gives way while it reads', async () => {
    worktreeSetup.known.delete('web-admin');
    let answer: (value: Awaited<ReturnType<Api['projectWorktreeGet']>>) => void = () => {};
    core.projectWorktreeGet.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    ui.openSettings('projects', { project: 'web-admin' });
    await until(() => core.projectWorktreeGet.mock.lastCall?.[0] === 'web-admin', 'web-admin is read');
    await settle();
    // atlas's page out of reach, then past a moment a line of spinner in its place, until web-admin's
    // cards can all show at once.
    const held = $('[data-master-page]');
    expect([held.getAttribute('data-master-page'), held.getAttribute('data-steady')]).toEqual([
      'atlas',
      'pending',
    ]);
    expect(held.hasAttribute('inert')).toBe(true);
    await until(() => all('[data-master-page] [data-steady-late]').length === 1, 'atlas gave way');
    expect([
      all('[data-detail-head]').length,
      all('[data-settings-group="worktree"]').length,
      all('[data-settings-section] [data-state-view="loading"]').length,
    ]).toEqual([0, 0, 1]);
    answer({ status: 'ok', data: { repository: false, patterns: [], version: null, run: null } });
    await until(
      () => (all('[data-detail-head]')[0]?.textContent ?? '').includes('web-admin'),
      'web-admin shows',
    );
    expect($('[data-master-page]').getAttribute('data-steady')).toBe('ready');
    await there('[data-settings-group="git-profile"] [data-setting-row="git-profile"]');
    expect(all('[data-settings-group="worktree"]')).toHaveLength(0);
    ui.openSettings('projects', { project: 'atlas' });
    await there('[data-settings-group="worktree"] [data-setting-row="run"]');
  });

  it('words a refusal of the core as the page does', async () => {
    core.projectWorktreeSet.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'gitMissing', message: 'git is missing' },
    });
    await click(button('[data-setting-row="run"]', 'Edit the command new worktrees run'));
    await there('[data-run-command]');
    await click(button(dialog(), 'Save'));
    await until(
      () => (dialog().textContent ?? '').includes('Not saved: Git is not installed'),
      'the code’s words',
    );
    await press('Escape');
    await gone('[data-run-command]');
    core.projectWorktreeSet.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'readOnly', message: 'the file is marked read-only' },
    });
    await click(button('[data-setting-row="copy-files"]', 'Edit the files new worktrees copy'));
    const field = (await there('[data-copy-files]')) as HTMLTextAreaElement;
    // Five lines, growing to ten, then it scrolls itself.
    expect(field.style.maxHeight).toContain('10lh');
    await click(button(dialog(), 'Save'));
    await until(
      () => (dialog().textContent ?? '').includes('Not saved: the file is marked read-only'),
      'the core’s own line where the code has no words',
    );
    await press('Escape');
    await gone('[data-copy-files]');
  });

  it('saves the command only by Run’s Save', async () => {
    await click(button('[data-setting-row="run"]', 'Edit the command new worktrees run'));
    const field = (await there('[data-run-command]')) as HTMLInputElement;
    expect(field.value).toBe('pnpm install');
    await typeIn(field, `pnpm install && pnpm build --filter "web admin"`);
    expect(core.projectWorktreeSet).not.toHaveBeenCalled();
    await click(button(dialog(), 'Save'));
    await gone('[data-run-command]');
    expect(core.projectWorktreeSet).toHaveBeenCalledExactlyOnceWith('atlas', {
      run: 'pnpm install && pnpm build --filter "web admin"',
    });
    await until(
      () => ($('[data-setting-row="run"]').textContent ?? '').includes('--filter "web admin"'),
      'the card shows it',
    );
  });
});

describe('the Trust card and the browser profile', () => {
  it('takes back the trust of another user’s folder only by its Remove', async () => {
    const folder = await there('[data-foreign-folder]');
    expect(folder.textContent).toContain('vendor\\billing-sdk');
    expect(folder.textContent).toContain('Owned by another Windows user, trusted');
    // A path: where it is cut, it gives way at its start.
    expect(folder.querySelector('[data-cut-text]')?.className).toContain('[direction:rtl]');
    const repos = vi.spyOn(projectRepos, 'load');
    const setup = vi.spyOn(worktreeSetup, 'load');
    await click(button(folder, 'Remove'));
    await gone('[data-foreign-folder]');
    // Git refuses the folder again: the cards above read what it still reads.
    expect(repos).toHaveBeenCalledWith('atlas');
    expect(setup).toHaveBeenCalledWith('atlas');
  });

  it('picks the profile of the project’s new tabs', async () => {
    const chosen = vi.spyOn(browser, 'setProjectProfile');
    const trigger = await there('[data-browser-profile-select="last"]');
    // A group of its own, apart from the Git profile's.
    const group = $('[data-settings-group="browser-profile"]');
    expect(document.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Browser');
    expect(trigger.textContent).toContain('Last used');
    expect(chosen).not.toHaveBeenCalled();
    await click(trigger);
    await pick('Work');
    await until(() => chosen.mock.calls.length === 1, 'the pick is kept');
    expect(chosen).toHaveBeenCalledWith('atlas', 'b2');
    await there('[data-browser-profile-select="b2"]');
    // Back to the profile used last.
    await click($('[data-browser-profile-select]'));
    await pick('Last used');
    await until(() => chosen.mock.calls.length === 2, 'the pick is kept');
    expect(chosen).toHaveBeenLastCalledWith('atlas', null);
    await there('[data-browser-profile-select="last"]');
  });
});
