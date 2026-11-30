// What the faces of Git profiles work out:
// letters, whose an address is, the chip and the rows of a repository's menu, addresses, commit
// e-mails, fields, and a word for every code of the core.

import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import type { GitHostView, GitProfileView, RepoIdentity } from './contract';
import {
  addressesOf,
  chipFace,
  codeWords,
  commitEmail,
  commitEmailChoices,
  emailProblem,
  firstFreeKind,
  kindOfAddress,
  labelProblem,
  listNames,
  firstLine,
  hostKeys,
  hostName,
  menuRows,
  nameProblem,
  personLetters,
  profileLetters,
  profileOfEmail,
  publisherOf,
  pushHostOf,
  readAddress,
  refusalText,
  remoteHost,
  sshKeyDetail,
  useToken,
} from './model';

const host = (over: Partial<GitHostView> = {}): GitHostView => ({
  id: 'h1',
  profileId: 'work',
  kind: 'github',
  flavour: null,
  address: 'github.com',
  method: 'credentialManager',
  machineSignIn: false,
  username: 'sreed',
  userId: '4711',
  credentialUser: 'sreed',
  commitEmail: null,
  accountEmail: null,
  avatar: null,
  ssh: null,
  api: 'full',
  state: 'connected',
  checkedAt: null,
  position: 0,
  name: 'GitHub',
  commitEmails: [],
  ...over,
});

const profile = (
  id: string,
  label: string,
  email: string,
  over: Partial<GitProfileView> = {},
): GitProfileView => ({
  id,
  label,
  color: '#2f6fd0',
  authorName: 'Sam Reed',
  authorEmail: email,
  signing: { on: false, key: null },
  machine: false,
  position: 0,
  createdAt: 0,
  initials: profileLetters(label),
  hosts: [],
  pending: [],
  usedBy: 0,
  ...over,
});

const identity = (over: Partial<RepoIdentity> = {}): RepoIdentity => ({
  profileId: 'work',
  source: 'assigned',
  name: 'Sam Reed',
  email: 's.reed@work.example',
  signing: false,
  drift: null,
  driftDetail: null,
  remote: null,
  signIn: null,
  ...over,
});

const WORDS = { changed: 'Changed', notWritten: 'Not written', signIn: (h: string) => `Sign in to ${h}` };

describe('letters', () => {
  it('of a profile: two words their first letters, one word its first two', () => {
    expect(profileLetters('Personal')).toBe('Pe');
    expect(profileLetters('Open source')).toBe('OS');
    expect(profileLetters('my.client-work')).toBe('MC');
    expect(profileLetters('  ')).toBe('?');
    expect(profileLetters('Ørsted')).toBe('Ør');
  });

  it('of a person: the first and the last word, or one word its first two', () => {
    expect(personLetters('Sam Q Reed')).toBe('SR');
    expect(personLetters('Kim')).toBe('Ki');
    expect(personLetters('')).toBe('?');
  });
});

describe('whose an address is', () => {
  const work = profile('work', 'Work', 's.reed@work.example', {
    hosts: [
      host({ commitEmails: ['4711+sreed@users.noreply.github.com'] }),
      host({
        id: 'h2',
        kind: 'gitlab',
        address: 'gitlab.work.example',
        commitEmail: 'sam@gl.example',
        commitEmails: ['4711-sreed@users.noreply.gitlab.work.example'],
      }),
    ],
  });
  const home = profile('home', 'Personal', 'sam@home.example');

  it('finds the first profile by its e-mail, a host’s commit e-mail or one the core says the host gives, case aside', () => {
    expect([...addressesOf(work)]).toEqual([
      's.reed@work.example',
      '4711+sreed@users.noreply.github.com',
      'sam@gl.example',
      '4711-sreed@users.noreply.gitlab.work.example',
    ]);
    expect(profileOfEmail([home, work], 'SAM@home.example ')?.id).toBe('home');
    expect(profileOfEmail([home, work], 'sam@gl.example')?.id).toBe('work');
    expect(profileOfEmail([home, work], '4711+sreed@users.noreply.github.com')?.id).toBe('work');
    expect(profileOfEmail([home, work], 'kim@work.example')).toBeNull();
    expect(profileOfEmail([home, work], '')).toBeNull();
  });

  it('gives a commit the e-mail of the push remote’s host, else the profile’s', () => {
    const on = (host: string, hostId: string | null = null, profileId: string | null = 'work') => ({
      profileId,
      remote: { name: 'origin', protocol: 'https' as const, host, pushHost: null, rewritten: false, hostId },
    });
    // The repository's own profile: the host the core found.
    expect(commitEmail(work, on('gitlab.work.example', 'h2'))).toBe('sam@gl.example');
    expect(commitEmail(work, on('github.com', 'h1'))).toBe('s.reed@work.example');
    expect(commitEmail(work, on('gitlab.work.example', null))).toBe('s.reed@work.example');
    expect(commitEmail(work, null)).toBe('s.reed@work.example');
    // Another profile: its host on the push remote's host name, case aside.
    expect(commitEmail(work, on('GitLab.Work.Example', null, 'home'))).toBe('sam@gl.example');
    expect(
      commitEmail(work, {
        profileId: 'home',
        remote: { ...on('github.com').remote, pushHost: 'gitlab.work.example' },
      }),
    ).toBe('sam@gl.example');
    expect(pushHostOf(work, on('git.example.com', null, 'home'))).toBeUndefined();
  });
});

describe('the chip and the menu of a repository', () => {
  const profiles = [
    profile('home', 'Personal', 'sam@home.example'),
    profile('work', 'Work', 's.reed@work.example'),
  ];

  it('shows the profile, the repository’s own identity, or that there is none', () => {
    expect(chipFace(identity(), profiles)).toEqual({ kind: 'profile', profile: profiles[1] });
    expect(chipFace(identity({ source: 'matched' }), profiles).kind).toBe('profile');
    expect(chipFace(identity({ source: 'own', profileId: null }), profiles)).toEqual({
      kind: 'own',
      letters: 'SR',
      label: 'Sam Reed',
    });
    expect(chipFace(identity({ source: 'none', profileId: null, name: '', email: '' }), profiles)).toEqual({
      kind: 'none',
    });
    // Not read yet: no attention, Git may well have one.
    expect(chipFace(null, profiles)).toEqual({ kind: 'unknown' });
    // A profile that is gone is the identity git has.
    expect(chipFace(identity({ profileId: 'gone' }), profiles).kind).toBe('own');
  });

  it('waits for the profile a repository names while the list is not read', () => {
    // On its way, or it failed: never the repository's own settings, whose pick would clear it.
    expect(chipFace(identity(), [], false)).toEqual({ kind: 'unknown' });
    expect(menuRows(identity(), [], WORDS, false)).toEqual({ rows: [], current: null });
    // What needs no profile shows as it is.
    expect(chipFace(identity({ source: 'own', profileId: null }), [], false).kind).toBe('own');
    expect(chipFace(identity({ source: 'none', profileId: null }), [], false).kind).toBe('none');
    expect(chipFace(identity(), profiles, false)).toEqual({ kind: 'profile', profile: profiles[1] });
  });

  it('lists every profile with what a commit here gets, the current one checked', () => {
    const { rows, current } = menuRows(identity(), profiles, WORDS);
    expect(current).toBe('work');
    // Each ring holds the picture of its profile's author e-mail.
    expect(rows.map((r) => r.email)).toEqual(profiles.map((p) => p.authorEmail));
    expect(rows.map((r) => [r.value, r.label, r.letters, r.detail, r.tone])).toEqual([
      ['home', 'Personal', 'Pe', 'Sam Reed, sam@home.example', 'faint'],
      ['work', 'Work', 'Wo', 'Sam Reed, s.reed@work.example', 'faint'],
    ]);
  });

  it('puts the repository’s own identity first, with the neutral ring', () => {
    const { rows, current } = menuRows(
      identity({ source: 'own', profileId: null, email: 'sam@laptop.example' }),
      profiles,
      WORDS,
    );
    expect(current).toBe('own');
    expect(rows[0]).toEqual({
      value: 'own',
      label: 'Sam Reed',
      letters: 'SR',
      color: null,
      email: null,
      detail: 'Sam Reed, sam@laptop.example',
      tone: 'faint',
    });
  });

  it('says on the current row what is wrong with it: a sign-in first, then a change', () => {
    const row = (over: Partial<RepoIdentity>) => menuRows(identity(over), profiles, WORDS).rows[1];
    expect(row({ drift: 'changed' })).toMatchObject({ detail: 'Changed', tone: 'attention' });
    expect(row({ drift: 'notWritten' })).toMatchObject({ detail: 'Not written', tone: 'attention' });
    expect(
      row({
        drift: 'changed',
        signIn: { hostName: 'GitLab', address: 'gitlab.work.example', kind: 'gitlab' },
      }),
    ).toMatchObject({ detail: 'Sign in to GitLab', tone: 'error' });
    // Another row says nothing of it.
    expect(menuRows(identity({ drift: 'changed' }), profiles, WORDS).rows[0]?.tone).toBe('faint');
  });

  it('gives every row the e-mail a commit here would carry with that profile', () => {
    const noReply = '4711+sreed@users.noreply.github.com';
    const withHost = [
      profile('home', 'Personal', 'sam@home.example'),
      profile('work', 'Work', 's.reed@work.example', { hosts: [host({ commitEmail: noReply })] }),
    ];
    const pushed = identity({
      profileId: 'home',
      email: 'sam@home.example',
      remote: {
        name: 'origin',
        protocol: 'https',
        host: 'github.com',
        pushHost: null,
        rewritten: false,
        hostId: null,
      },
    });
    expect(menuRows(pushed, withHost, WORDS).rows.map((r) => r.detail)).toEqual([
      'Sam Reed, sam@home.example',
      `Sam Reed, ${noReply}`,
    ]);
  });
});

describe('addresses', () => {
  /** The core's host address of an address the UI read. */
  const kept = (kind: Parameters<typeof readAddress>[0], typed: string) => {
    const read = readAddress(kind, typed);
    return 'kept' in read ? read.kept : read.problem;
  };

  it('are taken as the core takes them (git_profile.rs addresses_are_taken_as_hosts)', () => {
    expect(kept('github', 'github.com')).toBe('github.com');
    expect(kept('github', ' https://GitHub.com/o/r.git ')).toBe('github.com');
    expect(kept('gitea', 'https://Git.Example.com:3000/x')).toBe('git.example.com:3000');
    expect(kept('gitlab', 'https://gitlab.com:443')).toBe('gitlab.com');
    expect(kept('github', 'https://sam@github.com/o')).toBe('github.com');
    expect(kept('azureDevops', 'https://dev.azure.com/Acme/p/_git/r')).toBe('dev.azure.com/acme');
    expect(kept('azureDevops', 'acme.visualstudio.com')).toBe('dev.azure.com/acme');
    expect(readAddress('ssh', 'git@Git.Example.com')).toEqual({
      address: 'git@git.example.com',
      kept: 'git.example.com',
    });
    expect(readAddress('ssh', 'ssh://me@host.example:2222/o/r')).toEqual({
      address: 'me@host.example:2222',
      kept: 'host.example',
    });
    expect(readAddress('ssh', 'host.example:22')).toEqual({ address: 'host.example', kept: 'host.example' });
    expect(readAddress('ssh', 'git@host.example:o/r.git')).toEqual({
      address: 'git@host.example',
      kept: 'host.example',
    });
    for (const [kind, bad, why] of [
      ['github', 'http://github.com', 'httpsOnly'],
      ['github', '', 'empty'],
      ['github', '-oProxyCommand=x', 'addressInvalid'],
      ['github', 'git hub.com', 'addressInvalid'],
      ['github', 'git‮hub.com', 'addressInvalid'],
      ['github', 'ftp://github.com', 'addressInvalid'],
      ['github', 'https://u:p@github.com', 'addressInvalid'],
      ['github', 'github.com:99999', 'addressInvalid'],
      ['azureDevops', 'dev.azure.com', 'addressInvalid'],
      ['ssh', '-x@host', 'addressInvalid'],
      ['ssh', 'x@-host', 'addressInvalid'],
    ] as const)
      expect(kept(kind, bad), bad).toBe(why);
  });

  it('take a repository’s scp address on any tile, the user only for SSH', () => {
    expect(readAddress('ssh', 'git@git.example.com:team/app.git')).toEqual({
      address: 'git@git.example.com',
      kept: 'git.example.com',
    });
    expect(readAddress('github', 'git@github.com:org/repo.git')).toEqual({
      address: 'github.com',
      kept: 'github.com',
    });
    // An ssh:// address with a user stays one: the core reads it as SSH.
    expect(readAddress('github', 'ssh://git@github.com/org/repo')).toEqual({
      address: 'ssh://git@github.com',
      kept: 'github.com',
    });
    expect(readAddress('ssh', 'ssh://git@git.example.com')).toEqual({
      address: 'git@git.example.com',
      kept: 'git.example.com',
    });
  });

  it('tell the kind of the known hosts, also from a remote’s address', () => {
    expect(kindOfAddress('github.com')).toBe('github');
    expect(kindOfAddress('github.work.example')).toBe('github');
    expect(kindOfAddress('gitlab.com')).toBe('gitlab');
    expect(kindOfAddress('codeberg.org')).toBe('gitea');
    expect(kindOfAddress('contoso.visualstudio.com')).toBe('azureDevops');
    expect(kindOfAddress('git.example.com')).toBeNull();
    expect(kindOfAddress('git@github.com:org/repo.git')).toBe('github');
    expect(kindOfAddress('https://dev.azure.com/contoso/app/_git/app')).toBe('azureDevops');
    expect(hostName('ssh://git@Codeberg.org:2222/x')).toBe('codeberg.org');
  });

  it('take a remote’s host as the core finds it (RemoteHost::of), in a form its kind accepts', () => {
    const taken = (address: string, kind?: Parameters<typeof remoteHost>[1]) => {
      const remote = remoteHost(address, kind);
      if (!remote) return null;
      const read = readAddress(remote.kind, remote.address);
      return [remote.kind, remote.address, 'kept' in read ? read.kept : read.problem];
    };
    expect(taken('https://github.com/org/repo.git')).toEqual(['github', 'github.com', 'github.com']);
    expect(taken('git@github.com:org/repo.git')).toEqual(['github', 'github.com', 'github.com']);
    expect(taken('ssh://git@ssh.github.com:443/org/repo')).toEqual(['github', 'github.com', 'github.com']);
    // A host of no known kind: over SSH one of "Other, over SSH", else an https server.
    expect(taken('git@git.corp.example:team/app.git')).toEqual([
      'ssh',
      'git@git.corp.example',
      'git.corp.example',
    ]);
    expect(taken('ssh://deploy@git.corp.example:2222/team/app')).toEqual([
      'ssh',
      'deploy@git.corp.example:2222',
      'git.corp.example',
    ]);
    // git's SSH form whose user the core does not show.
    expect(taken('git.corp.example:team/app.git')).toEqual([
      'ssh',
      'git@git.corp.example',
      'git.corp.example',
    ]);
    expect(taken('https://git.corp.example:8443/team/app.git')).toEqual([
      'https',
      'git.corp.example:8443',
      'git.corp.example:8443',
    ]);
    // Azure DevOps keeps its organization, over SSH and at its old name too.
    expect(taken('https://dev.azure.com/Contoso/app/_git/app')).toEqual([
      'azureDevops',
      'dev.azure.com/contoso',
      'dev.azure.com/contoso',
    ]);
    expect(taken('git@ssh.dev.azure.com:v3/contoso/app/app')).toEqual([
      'azureDevops',
      'dev.azure.com/contoso',
      'dev.azure.com/contoso',
    ]);
    expect(taken('https://contoso.visualstudio.com/app/_git/app')).toEqual([
      'azureDevops',
      'dev.azure.com/contoso',
      'dev.azure.com/contoso',
    ]);
    // What the core said the host is wins; its own addresses come back as they are.
    expect(taken('git.example.com:2222', 'ssh')).toEqual([
      'ssh',
      'git@git.example.com:2222',
      'git.example.com',
    ]);
    expect(taken('gitlab.work.example', 'gitlab')).toEqual([
      'gitlab',
      'gitlab.work.example',
      'gitlab.work.example',
    ]);
    expect(taken('file:///C:/src/atlas')).toBeNull();
    // Whether the remote is reached over SSH, which a key signs in to.
    expect(remoteHost('git@github.com:org/repo.git')?.ssh).toBe(true);
    expect(remoteHost('ssh://git@ssh.dev.azure.com/v3/contoso/app/app')?.ssh).toBe(true);
    expect(remoteHost('https://github.com/org/repo.git')?.ssh).toBe(false);
    expect(remoteHost('git.example.com:8443', 'https')?.ssh).toBe(false);
    expect(remoteHost('constructor:repo.git')).toEqual({
      kind: 'ssh',
      address: 'git@constructor',
      ssh: true,
    });
  });

  it('name who published a host key by the host, not by the tile it was reached through', () => {
    expect(publisherOf('git@github.com')).toEqual({ key: 'gitProfiles.kind.github' });
    expect(publisherOf('ssh.github.com')).toEqual({ key: 'gitProfiles.kind.github' });
    expect(publisherOf('altssh.gitlab.com')).toEqual({ key: 'gitProfiles.kind.gitlab' });
    expect(publisherOf('bitbucket.org')).toEqual({ key: 'gitProfiles.kind.bitbucket' });
    expect(publisherOf('dev.azure.com/contoso')).toEqual({ key: 'gitProfiles.kind.azureDevops' });
    expect(publisherOf('codeberg.org')).toEqual({ name: 'codeberg.org' });
  });

  it('start the grid at the first kind the profile has not connected', () => {
    expect(firstFreeKind({ hosts: [] })).toBe('github');
    expect(firstFreeKind({ hosts: [host(), host({ kind: 'gitlab' })] })).toBe('bitbucket');
  });
});

describe('commit e-mails of a host', () => {
  it('offer the profile’s first, then what the host gives and the chosen one, each once', () => {
    const work = profile('work', 'Work', 's.reed@work.example');
    const given = ['sreed@github.example', '4711+sreed@users.noreply.github.com'];
    expect(commitEmailChoices(work, host({ commitEmails: given }))).toEqual([
      's.reed@work.example',
      ...given,
    ]);
    expect(commitEmailChoices(work, host({ commitEmail: 'S.Reed@work.example' }))).toEqual([
      's.reed@work.example',
    ]);
    expect(
      commitEmailChoices(
        work,
        host({ commitEmail: 'other@work.example', commitEmails: ['other@work.example'] }),
      ),
    ).toEqual(['s.reed@work.example', 'other@work.example']);
  });
});

describe('SSH keys of a host', () => {
  const key = (name: string, path: string | null) => ({
    id: `SHA256:${name}`,
    name,
    kind: 'Ed25519',
    fingerprint: `SHA256:${name}`,
    comment: '',
    path,
    inAgent: path === null,
  });

  it('are those with a file, each said by its kind and fingerprint', () => {
    const keys = [key('id_ed25519', 'C:/Users/<user>/.ssh/id_ed25519'), key('agent', null)];
    expect(hostKeys(keys).map((k) => k.name)).toEqual(['id_ed25519']);
    expect(sshKeyDetail(key('id_ed25519', null))).toBe('Ed25519, SHA256:id_ed25519');
  });
});

describe('fields', () => {
  it('take a profile name of 1 to 40 characters that no other has', () => {
    expect(labelProblem('Client', ['Work'])).toBeNull();
    expect(labelProblem(' ', [])).toBe('labelEmpty');
    expect(labelProblem('x'.repeat(41), [])).toBe('labelTooLong');
    expect(labelProblem('work ', ['Work'])).toBe('labelTaken');
  });

  it('take an author without brackets or controls, and an address with an @', () => {
    expect(nameProblem('Sam Reed')).toBeNull();
    for (const bad of ['', '<Sam>', 'Sam\u0007', 'x'.repeat(101)])
      expect(nameProblem(bad), bad).toBe('nameInvalid');
    expect(emailProblem('sam@home.example')).toBeNull();
    for (const bad of ['sam', 'sam @home', '<sam@home>', 'a@'])
      expect(emailProblem(bad), bad).toBe('emailInvalid');
  });
});

describe('words', () => {
  it('name three repositories and then how many more', () => {
    const more = (n: number) => `and ${n} more`;
    expect(listNames(['infra'], 'and', more)).toBe('infra');
    expect(listNames(['billing-sdk', 'infra'], 'and', more)).toBe('billing-sdk and infra');
    expect(listNames(['a', 'b', 'c'], 'and', more)).toBe('a, b and c');
    expect(listNames(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 'and', more)).toBe('a, b, c and 4 more');
  });

  it('have one for every code of the core this area shows', () => {
    const codes = [
      'gitMissing',
      'labelTaken',
      'labelInvalid',
      'nameInvalid',
      'emailInvalid',
      'tooManyProfiles',
      'tooManyHosts',
      'hostExists',
      'addressInvalid',
      'httpsOnly',
      'bannedHost',
      'noCredentialManager',
      'noHelper',
      'noKeyring',
      'glabTaken',
      'signInRunning',
      'signInTimeout',
      'signInRefused',
      'tokenRefused',
      'hostUnreachable',
      'tlsFailed',
      'hostScope',
      'sshDenied',
      'hostKeyChanged',
      'keyExists',
      'signProbeFailed',
      'configLocked',
      'configReadOnly',
      'noIdentity',
      'repoUnknown',
      'repoRefused',
      'gitBusy',
      // The hosts' and keys' own.
      'methodUnavailable',
      'accountUnknown',
      'keyInAgent',
      'keyNeeded',
      'keyNameInvalid',
      'sshFailed',
      'sshUnchecked',
      'profileGone',
      'signOutFailed',
      'otherAccount',
      'notFound',
    ];
    for (const code of codes) {
      const key = codeWords(code);
      expect(key, code).not.toBeNull();
      expect(en[key as keyof typeof en], code).toBeTruthy();
    }
    expect(codeWords('somethingNew')).toBeNull();
    expect(codeWords(null)).toBeNull();
    expect(useToken('glabTaken') && useToken('noCredentialManager') && !useToken('hostExists')).toBe(true);
  });

  it('say in a sign-in what a code means there', () => {
    expect(codeWords('repoUnknown')).toBe('gitProfiles.error.repoUnknown');
    expect(codeWords('repoUnknown', true)).toBe('gitProfiles.error.noRepoToCheck');
    expect(codeWords('hostExists', true)).toBe('gitProfiles.error.hostExists');
  });

  it('fill a refusal’s words, else show the first line of the core’s message', () => {
    const t = (key: string, params: Record<string, unknown> = {}) =>
      (en[key as keyof typeof en] as string).replace(/\{(\w+)\}/gu, (_, name: string) =>
        String(params[name]),
      );
    expect(refusalText(t, { code: 'hostExists', message: 'x' }, { address: 'gitlab.com' })).toBe(
      'gitlab.com is already connected',
    );
    expect(refusalText(t, { code: 'sshFailed', message: '\nssh: not found\nmore' })).toBe(
      'SSH could not run: ssh: not found',
    );
    expect(refusalText(t, { code: null, kind: 'notFound', message: 'no such host' })).toBe(
      'It is not there any more',
    );
    expect(refusalText(t, { code: 'somethingNew', message: '  \nthe core said this\n' })).toBe(
      'the core said this',
    );
    expect(firstLine('\r\n  \r\nline\r\nnext')).toBe('line');
  });
});
