// Git profiles in a DOM over the dev mocks: the
// page's list, head (the picture and its choice, the author and Edit author), integrations, their
// keys, New profile, and the profile of a commit that shows a pick at once and goes back when it
// cannot be written.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { gitProfiles } from '$lib/git-profiles';
import type { RepoIdentity } from '$lib/git-profiles/contract';
import type { ProfilesDialog } from '$lib/git-profiles/store.svelte';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import GitProfilesPage from './GitProfilesPage.svelte';
import IdentityPicker from './IdentityPicker.svelte';
import NewProfileDialog from './NewProfileDialog.svelte';

const there = async (selector: string) => {
  for (let i = 0; i < 100 && all(selector).length === 0; i++) await settle();
  return $(selector);
};
const texts = (selector: string) => all(selector).map((el) => el.textContent?.replace(/\s+/gu, ' ').trim());

async function world(flags = ''): Promise<void> {
  await installDevMocks(['ref', flags].filter(Boolean).join(','));
  gitProfiles.selected = null;
  gitProfiles.dialog = null;
  gitProfiles.pickFailed.clear();
  await gitProfiles.ensure();
}

afterEach(cleanup);

describe('Settings › Git profiles', () => {
  beforeEach(() => world());

  it('lists the profiles as they were made and shows the first', async () => {
    show(GitProfilesPage, {});
    await there('[data-detail-head]');
    expect(texts('[role="tab"]')).toEqual(['Personal', 'Work', 'Open source']);
    expect($('[data-detail-head] h3').textContent).toBe('Personal');
    expect($('[data-detail-head]').textContent).toContain('Sam Reed · sam@home.example');
    // The account first, then the host; the picture's integration says so, one without says that.
    expect(texts('[data-host-row]')).toEqual([
      'sam-reed GitHub · github.com Picture',
      'samreed GitLab · gitlab.com',
      'sreed GitLab · git.example.com No picture',
    ]);
    expect(all('[data-host-row] [data-host-logo]').map((el) => el.getAttribute('data-host-logo'))).toEqual([
      'github',
      'gitlab',
      'gitlab',
    ]);
    expect($('[data-detail-head] button[aria-haspopup="menu"]').getAttribute('aria-label')).toBe(
      'Rename, remove',
    );
    // Its picture is the account's of GitHub.
    expect($('[data-detail-head] [data-photo]')).toBeTruthy();
  });

  it('edits the author in a dialog: what is wrong stands under its field, Save writes it', async () => {
    show(GitProfilesPage, {});
    await there('[data-detail-head]');
    await click('[data-edit-author]');
    const email = (await there('[data-author-field="email"]')) as HTMLInputElement;
    expect(($('[data-author-field="name"]') as HTMLInputElement).value).toBe('Sam Reed');
    expect(email.value).toBe('sam@home.example');
    expect($('[data-author-dialog]').textContent).toContain(
      'Written into the 2 repositories of this profile.',
    );
    email.value = 'nobody';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    email.form?.requestSubmit();
    await settle();
    expect($('[data-author-dialog]').textContent).toContain('Enter an email');
    email.value = 'sam@new.example';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    email.form?.requestSubmit();
    for (let i = 0; i < 20 && all('[data-author-field]').length; i++) await settle();
    expect(gitProfiles.view('personal')?.authorEmail).toBe('sam@new.example');
    expect($('[data-detail-head]').textContent).toContain('Sam Reed · sam@new.example');
  });

  it('chooses the picture with the pencil: an account’s or a generated one in a colour', async () => {
    show(GitProfilesPage, {});
    await there('[data-detail-head]');
    await click('[data-picture-edit]');
    await there('[data-picture-choice]');
    // The account without a picture is offered but cannot be chosen, and a line says why.
    const tiles = all('[data-picture-hosts] [data-glyph-tile]');
    expect(tiles.map((el) => el.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    expect(tiles[2]?.hasAttribute('data-why')).toBe(true);
    expect($('[data-picture-choice]').textContent).toContain(
      'GitLab has no picture of sreed on git.example.com.',
    );
    await click(tiles[1] as HTMLElement);
    for (let i = 0; i < 20 && all('[data-picture-choice]').length; i++) await settle();
    const gitlab = gitProfiles.view('personal')?.hosts[1];
    expect(gitProfiles.view('personal')?.picture).toEqual({ kind: 'host', host: gitlab?.id });
    expect(gitProfiles.view('personal')?.photo).toBe(gitlab?.picture);
    await click('[data-picture-edit]');
    await there('[data-picture-choice]');
    await click('[data-picture-colours] [data-glyph-tile="#12877d"]');
    for (let i = 0; i < 20 && all('[data-picture-choice]').length; i++) await settle();
    expect(gitProfiles.view('personal')).toMatchObject({
      picture: { kind: 'generated' },
      color: '#12877d',
      photo: null,
    });
  });
  it('renames the profile with Rename of its menu, never with a double click on its name', async () => {
    show(GitProfilesPage, {});
    await there('[data-detail-head]');
    $('[data-detail-head] h3').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(all('[data-detail-head] [data-inline-input]')).toHaveLength(0);
    await click($('[data-detail-head] button[aria-haspopup="menu"]'));
    await there('[role="menuitem"]');
    await click(all('[role="menuitem"]').find((el) => el.textContent?.includes('Rename')) as HTMLElement);
    await settle();
    const field = $('[data-detail-head] [data-inline-input]') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(['Personal', 0, 8]);
    await press('Escape');
    expect($('[data-detail-head] h3').textContent?.trim()).toBe('Personal');
  });

  it('opens one host at a time, and Esc closes it with the focus on its row', async () => {
    show(GitProfilesPage, {});
    await there('[data-host-row]');
    const [github, gitlab] = all('[data-host-row]');
    await click(github as HTMLElement);
    expect(github?.getAttribute('aria-expanded')).toBe('true');
    await there('[data-host-open]');
    expect(texts('[data-host-open] button')).toEqual(expect.arrayContaining(['Sign in again', 'Disconnect']));
    await click(gitlab as HTMLElement);
    expect(github?.getAttribute('aria-expanded')).toBe('false');
    expect(all('[data-host-open]')).toHaveLength(1);
    $('[data-host-open] button').focus();
    await press('Escape');
    expect(all('[data-host-open]')).toHaveLength(0);
  });

  it('makes a profile with New profile and shows it', async () => {
    show(GitProfilesPage, {});
    show(NewProfileDialog, {});
    await there('[data-master-add]');
    await click('[data-master-add]');
    const label = (await there(
      'input[data-new-profile="label"], [data-new-profile="label"] input',
    )) as HTMLInputElement;
    const email = $('input[data-new-profile="email"], [data-new-profile="email"] input') as HTMLInputElement;
    expect(email.value).toBe('sam@home.example');
    label.value = 'Client';
    label.dispatchEvent(new Event('input', { bubbles: true }));
    label.form?.requestSubmit();
    for (let i = 0; i < 20 && gitProfiles.dialog; i++) await settle();
    expect(gitProfiles.dialog).toBeNull();
    expect(texts('[role="tab"]')).toEqual(['Personal', 'Work', 'Open source', 'Client']);
    expect($('[data-detail-head] h3').textContent).toBe('Client');
  });

  it('asks Disconnect with what the core says goes', async () => {
    const asked = async (profile: string, row: number): Promise<string | undefined> => {
      gitProfiles.dialog = null;
      gitProfiles.selected = profile;
      await settle();
      await click(all('[data-host-row]')[row] as HTMLElement);
      const open = await there('[data-host-open]');
      const button = [...open.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Disconnect');
      await click(button as HTMLElement);
      // The question waits for what the core says goes.
      const planned = (): boolean => {
        const dialog = gitProfiles.dialog as ProfilesDialog | null;
        return dialog?.kind === 'disconnect' && dialog.plan !== null;
      };
      for (let i = 0; i < 100 && !planned(); i++) await settle();
      // What goes is the line under the question's title.
      const described = $('[role="alertdialog"]').getAttribute('aria-describedby') ?? '';
      return document.getElementById(described)?.textContent?.trim();
    };
    show(GitProfilesPage, {});
    await there('[data-host-row]');
    // Personal's GitHub is the sign-in of the user's other tools.
    expect(await asked('personal', 0)).toBe('Monolith forgets it. Your other Git tools stay signed in.');
    // Work's GitLab is a token of the profile's own.
    expect(await asked('work', 0)).toBe('s.reed is signed out of gitlab.work.example on this computer.');
  });

  it('changes how a host signs in through the dialog, which keeps the sign-in until the new one is made', async () => {
    show(GitProfilesPage, {});
    await there('[data-host-row]');
    await click(all('[data-host-row]')[1] as HTMLElement);
    await there('[data-host-open]');
    const before = gitProfiles.view('personal')?.hosts[1];
    await click(await there('[data-host-open] button[aria-label^="Sign in with"]'));
    await there('[role="menuitemradio"]');
    const token = all('[role="menuitemradio"]').find((el) => el.textContent?.includes('Access token'));
    await click(token as HTMLElement);
    for (let i = 0; i < 20 && !gitProfiles.flow.open; i++) await settle();
    expect(gitProfiles.flow.open).toBe(true);
    expect([gitProfiles.flow.againHost?.id, gitProfiles.flow.chosenMethod]).toEqual([before?.id, 'token']);
    // Nothing of the host changed yet.
    expect(gitProfiles.view('personal')?.hosts[1]).toEqual(before);
    await gitProfiles.flow.cancel();
  });

  it('offers a commit e-mail for a host that signs in with an SSH key, and its key', async () => {
    const server = gitProfiles.view('personal')?.hosts[2];
    if (!server) throw new Error('no third host');
    // The core's way to make a host one that signs in with a key, as a sign-in would.
    expect(await gitProfiles.updateHost(server, { method: 'sshKey' })).toBeNull();
    show(GitProfilesPage, {});
    await there('[data-host-row]');
    await click(`[data-host-row="${server.id}"]`);
    await there('[data-host-open]');
    for (let i = 0; i < 20 && all('[data-host-open] button[aria-label^="Key"]').length === 0; i++)
      await settle();
    const labels = all('[data-host-open] button[aria-label]').map(
      (b) => b.getAttribute('aria-label')?.split(':')[0],
    );
    expect(labels.filter((l) => l === 'Commit email' || l === 'Key')).toEqual(['Commit email', 'Key']);
  });

  it('offers to sign out of the sign-ins a removed profile keeps on its own', async () => {
    gitProfiles.selected = 'work';
    show(GitProfilesPage, {});
    await there('[data-detail-head]');
    await gitProfiles.askRemove('work');
    await there('[data-remove-sign-out]');
    expect(texts('[data-remove-sign-out]')[0]).toBe('Sign out of gitlab.work.example, github.work.example');
  });
});

describe('Settings › Git profiles without Git', () => {
  beforeEach(() => world('git-profiles-nogit'));

  it('says so in the error colour and keeps the hosts shut', async () => {
    show(GitProfilesPage, {});
    await there('[data-git-missing]');
    expect($('[data-git-missing] span.text-error').textContent).toBe('Git is not installed');
    const row = $('[data-host-row]');
    await click(row);
    await settle();
    expect(all('[data-host-open]')).toHaveLength(0);
    expect(row.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('the profile of a commit', () => {
  const repo = (identity: RepoIdentity): RepoState =>
    ({ id: 'atlas', running: [], view: { identity }, detail: { identity } }) as unknown as RepoState;
  const personal: RepoIdentity = {
    profileId: 'personal',
    source: 'assigned',
    name: 'Sam Reed',
    email: 'sam@home.example',
    signing: false,
    drift: null,
    driftDetail: null,
    remote: null,
    signIn: null,
  };

  it('names the profile and lists every one with what a commit here gets', async () => {
    await world();
    show(IdentityPicker, { repo: repo(personal) });
    await settle();
    const chip = $('[data-identity-picker]');
    expect(chip.getAttribute('aria-label')).toBe('Commit and push as Personal');
    await click(chip);
    await there('[role="menuitemradio"]');
    expect(texts('[role="menuitemradio"]')).toEqual([
      'Personal Sam Reed, sam@home.example',
      'Work Sam Reed, s.reed@work.example',
      'Open source sreed, sreed@oss.example',
    ]);
    expect(texts('[role="menuitem"]')).toEqual(['Add a Git profile']);
  });

  it('picks a profile for a clone, which writes nothing', async () => {
    await world();
    const picked: string[] = [];
    show(IdentityPicker, { value: 'personal', onpick: (id: string) => picked.push(id) });
    await settle();
    const chip = $('[data-identity-picker]');
    expect(chip.getAttribute('aria-label')).toBe('Commit and push as Personal');
    await click(chip);
    await there('[role="menuitemradio"]');
    expect(texts('[role="menuitemradio"]')).toEqual([
      'Personal Sam Reed, sam@home.example',
      'Work Sam Reed, s.reed@work.example',
      'Open source sreed, sreed@oss.example',
    ]);
    await click(all('[role="menuitemradio"]')[1] as HTMLElement);
    expect(picked).toEqual(['work']);
    expect(gitProfiles.writing.size).toBe(0);
  });

  it('waits for the profile a clone gets, and makes one over Clone that becomes its pick', async () => {
    await world();
    const picked: string[] = [];
    const opened = vi.spyOn(gitProfiles, 'openSettings');
    show(IdentityPicker, { value: undefined, onpick: (id: string) => picked.push(id) });
    show(NewProfileDialog, {});
    await settle();
    expect($('[data-identity-picker]').dataset.identityPicker).toBe('unknown');
    show(IdentityPicker, { value: 'personal', onpick: (id: string) => picked.push(id) });
    await settle();
    await click(all('[data-identity-picker]').at(-1) as HTMLElement);
    await there('[role="menuitem"]');
    await click($('[role="menuitem"]'));
    const label = (await there(
      'input[data-new-profile="label"], [data-new-profile="label"] input',
    )) as HTMLInputElement;
    label.value = 'Client';
    label.dispatchEvent(new Event('input', { bubbles: true }));
    label.form?.requestSubmit();
    for (let i = 0; i < 20 && gitProfiles.dialog; i++) await settle();
    expect(gitProfiles.dialog).toBeNull();
    const made = gitProfiles.profiles.find((p) => p.label === 'Client');
    expect(picked).toEqual([made?.id]);
    expect(opened).not.toHaveBeenCalled();
    opened.mockRestore();
  });

  it('says there is nobody to commit as', async () => {
    await world();
    show(IdentityPicker, {
      repo: repo({ ...personal, profileId: null, source: 'none', name: '', email: '' }),
    });
    await settle();
    expect($('[data-identity-picker]').dataset.identityPicker).toBe('none');
    expect($('[data-identity-picker]').textContent).toContain('Choose a Git profile');
  });

  it('waits, without asking for a profile, while who commits is not read yet', async () => {
    await world();
    const unread = {
      id: 'atlas',
      running: [],
      view: { identity: null },
      detail: null,
    } as unknown as RepoState;
    show(IdentityPicker, { repo: unread });
    await settle();
    const chip = $('[data-identity-picker]');
    expect(chip.dataset.identityPicker).toBe('unknown');
    expect(chip.textContent).not.toContain('Choose a Git profile');
    expect(chip.hasAttribute('disabled') || chip.getAttribute('aria-disabled') === 'true').toBe(true);
  });

  it('marks a profile something else changed', async () => {
    await world();
    show(IdentityPicker, { repo: repo({ ...personal, drift: 'changed' }) });
    await settle();
    expect(all('[data-identity-picker] [data-mark-dot]')).toHaveLength(1);
  });

  it('puts the old profile back when a pick cannot be written', async () => {
    await world('git-pick-failed');
    const state = repo(personal);
    show(IdentityPicker, { repo: state });
    await settle();
    const pick = gitProfiles.setIdentity(state, { kind: 'profile', id: 'work' });
    await settle();
    expect($('[data-identity-picker]').getAttribute('aria-label')).toBe('Commit and push as Work');
    await pick;
    await settle();
    expect($('[data-identity-picker]').getAttribute('aria-label')).toBe('Commit and push as Personal');
    expect(gitProfiles.pickFailed.get('atlas')?.error.message).toContain('repository');
  });
});
