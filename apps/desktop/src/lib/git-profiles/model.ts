// What the faces of Git profiles show, worked out without a store: letters, whose an author is, the
// rows of the profile menu, the chip of a repository, addresses and their defaults, the commit e-mails
// of a host, and the words of the core's codes.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type {
  CommandError,
  GitHostView,
  GitProfileView,
  HostKind,
  RepoIdentity,
  SignInMethod,
  SshKeyView,
} from './contract';

// ---- Letters ----

const WORDS = /[\s._-]+/u;

/**
 * A profile's letters: of two words or more the first letters of the first two, upper case; of one
 * word its first two letters, the first upper and the second lower ("Personal" -> "Pe"); "?" for none.
 */
export function profileLetters(label: string): string {
  const words = label.trim().split(WORDS).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length > 1)
    return words
      .slice(0, 2)
      .map((w) => ([...w][0] ?? '').toLocaleUpperCase())
      .join('');
  const [first = '', second = ''] = [...(words[0] ?? '')];
  return first.toLocaleUpperCase() + second.toLocaleLowerCase();
}

/**
 * A person's letters: the first letters of the first and the last word; of one word its
 * first two letters ("Ki"); "?" for none.
 */
export function personLetters(name: string): string {
  const words = name.trim().split(WORDS).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return profileLetters(name);
  const first = [...(words[0] ?? '')][0] ?? '';
  const last = [...(words.at(-1) ?? '')][0] ?? '';
  return (first + last).toLocaleUpperCase();
}

// ---- Whose an e-mail is ----

const lower = (text: string): string => text.trim().toLowerCase();

/**
 * Every address commits of a profile carry: its own, each host's commit e-mail, and what the core
 * knows a host gives the account (its own address, its no-reply ones, 6.11).
 */
export function addressesOf(profile: GitProfileView): Set<string> {
  const all = new Set([lower(profile.authorEmail)]);
  for (const host of profile.hosts) {
    if (host.commitEmail) all.add(lower(host.commitEmail));
    for (const email of host.commitEmails) all.add(lower(email));
  }
  return all;
}

/** The first profile, by position, whose address this is. */
export function profileOfEmail(profiles: readonly GitProfileView[], email: string): GitProfileView | null {
  const wanted = lower(email);
  if (wanted === '') return null;
  return profiles.find((profile) => addressesOf(profile).has(wanted)) ?? null;
}

// ---- A repository's chip and its menu ----

/**
 * What the chip of a repository shows (2.3); `unknown` while its identity is not read yet, or while
 * the profile it names is not, because the list of profiles is not (`listed` false: on its way, or it
 * failed). A repository with a profile is never shown as its own settings then: picking those would
 * clear the profile.
 */
export type ChipFace =
  | { readonly kind: 'profile'; readonly profile: GitProfileView }
  | { readonly kind: 'own'; readonly letters: string; readonly label: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'unknown' };

export function chipFace(
  identity: RepoIdentity | null,
  profiles: readonly GitProfileView[],
  listed = true,
): ChipFace {
  if (!identity) return { kind: 'unknown' };
  if (identity.source === 'none') return { kind: 'none' };
  const profile = identity.profileId ? profiles.find((p) => p.id === identity.profileId) : undefined;
  if (profile && identity.source !== 'own') return { kind: 'profile', profile };
  if (identity.profileId && identity.source !== 'own' && !listed) return { kind: 'unknown' };
  const label = identity.name.trim() || identity.email.trim();
  return label === '' ? { kind: 'none' } : { kind: 'own', letters: personLetters(label), label };
}

/**
 * The host of `profile` a repository pushes to (the core's `ActAs::email`): for the repository's own
 * profile the one the core found; for another one the host on the push remote's host name.
 */
export function pushHostOf(
  profile: GitProfileView,
  identity: Pick<RepoIdentity, 'profileId' | 'remote'> | null,
): GitHostView | undefined {
  const remote = identity?.remote;
  if (!remote) return undefined;
  if (identity.profileId === profile.id) return profile.hosts.find((h) => h.id === remote.hostId);
  const name = (remote.pushHost ?? remote.host)?.trim().toLowerCase();
  if (!name) return undefined;
  const bare = (host: string): string => host.split(':')[0] ?? host;
  return profile.hosts.find((h) => {
    const address = h.address.toLowerCase().split('/')[0] ?? '';
    return address === name || (remote.protocol === 'ssh' && bare(address) === bare(name));
  });
}

/** The e-mail a commit of `profile` would carry in a repository: its push host's, else the profile's. */
export function commitEmail(
  profile: GitProfileView,
  identity: Pick<RepoIdentity, 'profileId' | 'remote'> | null,
): string {
  return pushHostOf(profile, identity)?.commitEmail || profile.authorEmail;
}

export type RowTone = 'faint' | 'attention' | 'error';

export interface MenuRow {
  /** A profile's id; `own` for the repository's own settings. */
  readonly value: string;
  readonly label: string;
  readonly letters: string;
  /** Null: the neutral ring. */
  readonly color: string | null;
  /** The profile's author e-mail, whose picture its ring holds; null: its letters. */
  readonly email: string | null;
  /** The account's picture its ring holds instead (`GitProfileView.photo`). */
  readonly photo: string | null;
  readonly detail: string;
  readonly tone: RowTone;
}

/** The words a menu row needs from the dictionary. */
export interface RowWords {
  readonly changed: string;
  readonly notWritten: string;
  signIn(host: string): string;
}

/**
 * The rows of a repository's profile menu: with `own` first the repository's own name and e-mail,
 * then every profile with the name and e-mail a commit here would get. The current row says what is
 * wrong with it: changed outside, not written, or a sign-in that failed.
 */
export function menuRows(
  identity: RepoIdentity | null,
  profiles: readonly GitProfileView[],
  words: RowWords,
  listed = true,
): { rows: MenuRow[]; current: string | null } {
  const face = chipFace(identity, profiles, listed);
  const rows: MenuRow[] = [];
  if (face.kind === 'own' && identity)
    rows.push({
      value: 'own',
      label: identity.name || identity.email,
      letters: face.letters,
      color: null,
      email: null,
      photo: null,
      detail: [identity.name, identity.email].filter(Boolean).join(', '),
      tone: 'faint',
    });
  const current = face.kind === 'profile' ? face.profile.id : face.kind === 'own' ? 'own' : null;
  for (const profile of profiles) {
    let detail = `${profile.authorName}, ${commitEmail(profile, identity)}`;
    let tone: RowTone = 'faint';
    if (profile.id === current && identity) {
      if (identity.signIn) {
        detail = words.signIn(identity.signIn.hostName);
        tone = 'error';
      } else if (identity.drift === 'changed') {
        detail = words.changed;
        tone = 'attention';
      } else if (identity.drift === 'notWritten') {
        detail = words.notWritten;
        tone = 'attention';
      }
    }
    rows.push({
      value: profile.id,
      label: profile.label,
      letters: profile.initials,
      color: profile.color,
      email: profile.authorEmail,
      photo: profile.photo,
      detail,
      tone,
    });
  }
  return { rows, current };
}

/** The dot on the chip's ring: something is not as Monolith wrote it. */
export const drifted = (identity: RepoIdentity | null): boolean =>
  identity?.drift === 'changed' || identity?.drift === 'notWritten';

// ---- Hosts ----

/** The kinds of the Connect dialog's grid, in its order: the integrations. */
export const TILE_KINDS: readonly HostKind[] = ['github', 'gitlab', 'bitbucket'];

/** What a kind is called on its tile (2.9). */
export const KIND_NAME: Readonly<Record<HostKind, MessageKey>> = {
  github: 'gitProfiles.kind.github',
  gitlab: 'gitProfiles.kind.gitlab',
  bitbucket: 'gitProfiles.kind.bitbucket',
};

export const METHOD_NAME: Readonly<Record<SignInMethod, MessageKey>> = {
  credentialManager: 'gitProfiles.method.credentialManager',
  githubCli: 'gitProfiles.method.githubCli',
  gitlabCli: 'gitProfiles.method.gitlabCli',
  sshKey: 'gitProfiles.method.sshKey',
  token: 'gitProfiles.method.token',
  browser: 'gitProfiles.method.browser',
};

/** The address a kind starts with, and the example that stands in an empty field (6.9). */
export const ADDRESS: Readonly<Record<HostKind, { readonly value: string; readonly example: string }>> = {
  github: { value: 'github.com', example: 'github.com' },
  gitlab: { value: 'gitlab.com', example: 'gitlab.com' },
  bitbucket: { value: 'bitbucket.org', example: 'bitbucket.org' },
};

/** The first kind of the grid this profile has not connected. */
export function firstFreeKind(profile: Pick<GitProfileView, 'hosts'>): HostKind {
  return TILE_KINDS.find((kind) => !profile.hosts.some((h) => h.kind === kind)) ?? 'github';
}

/** What a host's row is called: its account, else the host's name before anything signed in. */
export const hostTitle = (host: Pick<GitHostView, 'username' | 'name'>): string => host.username || host.name;

/** What a host's second line says, before its state is said: "GitHub · github.com". */
export const hostLine = (host: Pick<GitHostView, 'name' | 'address'>): string =>
  `${host.name} · ${host.address}`;

/**
 * The host whose account's picture stands for a profile (the core's `ProfilePicture::host`): the
 * chosen one while it has a picture, Auto's first host with one, none for the generated picture.
 */
export function pictureHost(profile: Pick<GitProfileView, 'picture' | 'hosts'>): GitHostView | null {
  const first = profile.hosts.find((h) => h.picture !== null) ?? null;
  const choice = profile.picture;
  if (choice.kind === 'generated') return null;
  if (choice.kind === 'host') {
    const chosen = profile.hosts.find((h) => h.id === choice.host);
    if (chosen) return chosen.picture !== null ? chosen : null;
  }
  return first;
}

// eslint-disable-next-line no-control-regex
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

export type AddressProblem = 'empty' | 'addressInvalid' | 'httpsOnly';

/** An address read: what is sent and shown, and the host's address as the core keeps it. */
export interface ReadAddress {
  /** `github.com`, `git.example.com:8443`, `ssh://git@git.example.com`. */
  readonly address: string;
  /** `HostAddress.address` of the core: lower case, no user, no SSH port. */
  readonly kept: string;
}

/** A port as Rust's `u16` parses it. */
const portOf = (text: string): number | null =>
  /^\+?\d+$/u.test(text) && Number(text) <= 65_535 ? Number(text) : null;

/** A host name with a port after a colon: letters, digits, dots, dashes, underscores (core `plain_host`). */
function plainHost(host: string): boolean {
  const colon = host.lastIndexOf(':');
  const name = colon >= 0 ? host.slice(0, colon) : host;
  const port = colon >= 0 ? portOf(host.slice(colon + 1)) : null;
  const label = (l: string): boolean => l !== '' && !l.startsWith('-') && /^[a-z0-9_-]+$/iu.test(l);
  return name !== '' && name.length <= 253 && name.split('.').every(label) && (colon < 0 || (port ?? 0) > 0);
}

/**
 * An address read as the core reads one; `ssh`: an address without a scheme is SSH's (a remote's
 * `user@host`), whose user and port are not the host's.
 */
function parseAddress(typed: string, ssh: boolean): ReadAddress | { problem: AddressProblem } {
  const invalid = { problem: 'addressInvalid' } as const;
  const text = typed.trim();
  if (text === '') return { problem: 'empty' };
  if (new TextEncoder().encode(text).length > 300 || text.startsWith('-')) return invalid;
  if (UNPRINTABLE.test(text) || /\s/u.test(text)) return invalid;
  const lowered = text.toLowerCase();
  if (lowered.startsWith('http://')) return { problem: 'httpsOnly' };
  const scheme = lowered.indexOf('://');
  let rest = text;
  let viaSsh = ssh;
  if (scheme >= 0) {
    const name = lowered.slice(0, scheme);
    if (name !== 'https' && name !== 'ssh') return invalid;
    rest = text.slice(scheme + 3);
    viaSsh = name === 'ssh';
  }
  // `git@host:owner/repo`: what follows the colon is a path when it is no port.
  const colon = rest.indexOf(':');
  const before = colon >= 0 ? rest.slice(0, colon) : '';
  const after = colon >= 0 ? rest.slice(colon + 1) : '';
  const scp =
    colon >= 0 &&
    scheme < 0 &&
    before.includes('@') &&
    !before.includes('/') &&
    portOf(after.split('/')[0] ?? '') === null;
  const slash = rest.indexOf('/');
  const authority = scp ? before : slash >= 0 ? rest.slice(0, slash) : rest;
  const at = authority.lastIndexOf('@');
  const user = at >= 0 ? authority.slice(0, at) : null;
  const host = (at >= 0 ? authority.slice(at + 1) : authority).toLowerCase();
  if (user !== null && (user === '' || user.startsWith('-') || user.includes(':'))) return invalid;
  if (!plainHost(host)) return invalid;
  if (ssh || (viaSsh && user !== null)) {
    const portAt = host.lastIndexOf(':');
    const name = portAt >= 0 ? host.slice(0, portAt) : host;
    const port = portAt >= 0 ? portOf(host.slice(portAt + 1)) : null;
    const shown = `${user === null ? '' : `${user}@`}${name}${port !== null && port !== 22 ? `:${port}` : ''}`;
    return { address: ssh ? shown : `ssh://${shown}`, kept: name };
  }
  const plain = host.endsWith(':443') ? host.slice(0, -':443'.length) : host;
  return { address: plain, kept: plain };
}

/**
 * An address as the core takes it (6.9, `host_address`): `https://`, `ssh://` and a path are cut
 * off, so is the path of `git@host:owner/repo`; the host in lower case, a port kept; a user only
 * for SSH (an `ssh://` address with a user stays one). A banned host is the core's to refuse.
 */
export function readAddress(typed: string): ReadAddress | { problem: AddressProblem } {
  return parseAddress(typed, false);
}

/** The host name of an address, a URL or `user@host:path`, lower case, without a port. */
export function hostName(address: string): string {
  const read = parseAddress(address.replace(/^https:\/\//iu, 'ssh://'), true);
  return 'kept' in read ? read.kept : address.trim().toLowerCase();
}

/** The kind a known address is of (6.9); null for any other. */
export function kindOfAddress(address: string): HostKind | null {
  const host = hostName(address);
  if (host === 'github.com' || host.startsWith('github.')) return 'github';
  if (host === 'gitlab.com' || host.startsWith('gitlab.')) return 'gitlab';
  if (host === 'bitbucket.org') return 'bitbucket';
  return null;
}

/** The SSH names that stand for a host's usual one (monolith-git `RemoteHost::of`). */
const USUAL_NAME: Readonly<Record<string, string>> = {
  'ssh.github.com': 'github.com',
  'altssh.gitlab.com': 'gitlab.com',
  'altssh.bitbucket.org': 'bitbucket.org',
};

/**
 * The host a repository's remote is on, as the Connect dialog takes it (monolith-git
 * `RemoteHost::of`): its kind, and an address the core accepts. A URL, `user@host:path` and
 * `host:path` (git's SSH form) alike. `kind`: what the core said the host is. `ssh`: the remote is
 * reached over SSH. Null: no address of a host, or of none of the integrations.
 */
export function remoteHost(
  address: string,
  kind?: HostKind,
): { readonly kind: HostKind; readonly address: string; readonly ssh: boolean } | null {
  const text = address.trim();
  const lowered = text.toLowerCase();
  const scheme = lowered.indexOf('://');
  const named = scheme >= 0 ? lowered.slice(0, scheme) : null;
  if (named !== null && named !== 'https' && named !== 'ssh') return null;
  const rest = scheme >= 0 ? text.slice(scheme + 3) : text;
  const colon = rest.indexOf(':');
  const slash = rest.indexOf('/');
  // `host:path`: what follows the colon is a path when it is no port.
  const scp =
    named === null &&
    colon >= 0 &&
    (slash < 0 || colon < slash) &&
    portOf(rest.slice(colon + 1).split('/')[0] ?? '') === null;
  const authority = scp ? rest.slice(0, colon) : slash >= 0 ? rest.slice(0, slash) : rest;
  const ssh = named === 'ssh' || scp;
  const at = authority.lastIndexOf('@');
  const host = (at >= 0 ? authority.slice(at + 1) : authority).toLowerCase();
  const portAt = host.lastIndexOf(':');
  const port = portAt >= 0 ? portOf(host.slice(portAt + 1)) : null;
  const bare = portAt >= 0 && port !== null ? host.slice(0, portAt) : host;
  if (bare === '') return null;
  const name = Object.hasOwn(USUAL_NAME, bare) ? (USUAL_NAME[bare] ?? bare) : bare;
  const of = kind ?? kindOfAddress(name);
  if (!of) return null;
  // Over SSH the port is SSH's, not the one of the host's web address.
  const own = ssh || port === null || port === 443 ? '' : `:${port}`;
  return { kind: of, address: `${name}${own}`, ssh };
}

/** The hosts whose own SSH keys the core knows (monolith-git `ssh.rs` `PUBLISHED`), by their names. */
const PUBLISHERS: Readonly<Record<string, MessageKey>> = {
  'github.com': 'gitProfiles.kind.github',
  'gitlab.com': 'gitProfiles.kind.gitlab',
  'bitbucket.org': 'gitProfiles.kind.bitbucket',
};

/** The SSH names that answer with another host's key (`publisher` in `ssh.rs`). */
const KEY_OF: Readonly<Record<string, string>> = {
  'ssh.github.com': 'github.com',
  'altssh.gitlab.com': 'gitlab.com',
  'altssh.bitbucket.org': 'bitbucket.org',
  'ssh.bitbucket.org': 'bitbucket.org',
};

/**
 * Who published the host key of an address ("Published by GitHub"): the host's name where it is one
 * of the integrations' own sites, else its address (`git.example.com`).
 */
export function publisherOf(address: string): { readonly key: MessageKey } | { readonly name: string } {
  const host = hostName(address);
  const publisher = KEY_OF[host] ?? host;
  const key = Object.hasOwn(PUBLISHERS, publisher) ? PUBLISHERS[publisher] : undefined;
  return key ? { key } : { name: publisher };
}
/**
 * The commit e-mails a host's row offers (2.1.1): the profile's first, then the host's own address
 * for the account and its no-reply one, then one the user typed.
 */
export function commitEmailChoices(profile: GitProfileView, host: GitHostView): string[] {
  const all = [profile.authorEmail, ...host.commitEmails];
  if (host.commitEmail) all.push(host.commitEmail);
  const seen = new Set<string>();
  return all.filter((email) => !seen.has(lower(email)) && seen.add(lower(email)));
}

/** What an SSH key's row says under its name: "Ed25519, SHA256:abc…". */
export const sshKeyDetail = (key: Pick<SshKeyView, 'kind' | 'fingerprint'>): string =>
  `${key.kind}, ${key.fingerprint}`;

/** The keys a host can sign in with: those with a file (a key only the agent holds is refused). */
export const hostKeys = (keys: readonly SshKeyView[]): SshKeyView[] => keys.filter((k) => k.path !== null);

// ---- Fields ----

export const LIMITS = { profiles: 20, label: 40, name: 100, email: 254 } as const;

export type FieldProblem = 'labelEmpty' | 'labelTooLong' | 'labelTaken' | 'nameInvalid' | 'emailInvalid';

/** What is wrong with a profile's name; `others` are the labels of the other profiles. */
export function labelProblem(label: string, others: readonly string[]): FieldProblem | null {
  const text = label.trim();
  if (text === '' || UNPRINTABLE.test(text)) return 'labelEmpty';
  if ([...text].length > LIMITS.label) return 'labelTooLong';
  if (others.some((other) => other.trim().toLowerCase() === text.toLowerCase())) return 'labelTaken';
  return null;
}

/** What is wrong with an author's name. */
export function nameProblem(name: string): FieldProblem | null {
  const text = name.trim();
  const bad = text === '' || [...text].length > LIMITS.name || /[<>]/u.test(text) || UNPRINTABLE.test(text);
  return bad ? 'nameInvalid' : null;
}

/** What is wrong with an e-mail. */
export function emailProblem(email: string): FieldProblem | null {
  const text = email.trim();
  const fits = text.length >= 3 && text.length <= LIMITS.email && /^[^\s<>]+@[^\s<>]+$/u.test(text);
  return fits && !UNPRINTABLE.test(text) ? null : 'emailInvalid';
}

export const FIELD_WORDS: Readonly<Record<FieldProblem, MessageKey>> = {
  labelEmpty: 'gitProfiles.error.labelEmpty',
  labelTooLong: 'gitProfiles.error.labelTooLong',
  labelTaken: 'gitProfiles.error.labelTaken',
  nameInvalid: 'gitProfiles.error.nameInvalid',
  emailInvalid: 'gitProfiles.error.emailInvalid',
};

// ---- Names in a sentence ----

/** "billing-sdk and infra", three names and then "and 4 more" (the Remove dialog). */
export function listNames(names: readonly string[], and: string, more: (count: number) => string): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} ${and} ${names.at(-1)}`;
  return `${names.slice(0, 3).join(', ')} ${more(names.length - 3)}`;
}

// ---- The core's codes in words (6.19) ----

const CODE_WORDS: Readonly<Record<string, MessageKey>> = {
  gitMissing: 'gitProfiles.error.gitMissing',
  labelTaken: 'gitProfiles.error.labelTaken',
  labelInvalid: 'gitProfiles.error.labelEmpty',
  nameInvalid: 'gitProfiles.error.nameInvalid',
  emailInvalid: 'gitProfiles.error.emailInvalid',
  tooManyProfiles: 'gitProfiles.error.tooManyProfiles',
  tooManyHosts: 'gitProfiles.error.tooManyHosts',
  hostExists: 'gitProfiles.error.hostExists',
  addressInvalid: 'gitProfiles.error.addressInvalid',
  httpsOnly: 'gitProfiles.error.httpsOnly',
  bannedHost: 'gitProfiles.error.bannedHost',
  noCredentialManager: 'gitProfiles.error.noCredentialManager',
  noHelper: 'gitProfiles.error.noHelper',
  noKeyring: 'gitProfiles.error.noKeyring',
  glabTaken: 'gitProfiles.error.glabTaken',
  signInRunning: 'gitProfiles.error.signInRunning',
  signInTimeout: 'gitProfiles.error.signInTimeout',
  signInRefused: 'gitProfiles.error.signInRefused',
  tokenRefused: 'gitProfiles.error.tokenRefused',
  hostUnreachable: 'gitProfiles.error.hostUnreachable',
  tlsFailed: 'gitProfiles.error.tlsFailed',
  hostScope: 'gitProfiles.error.hostScope',
  sshDenied: 'gitProfiles.error.sshDenied',
  hostKeyChanged: 'gitProfiles.error.hostKeyChanged',
  keyExists: 'gitProfiles.error.keyExists',
  signProbeFailed: 'gitProfiles.error.signProbeFailed',
  configLocked: 'gitProfiles.error.configLocked',
  configReadOnly: 'gitProfiles.error.configReadOnly',
  noIdentity: 'gitProfiles.error.noIdentity',
  databaseUnavailable: 'gitProfiles.error.databaseUnavailable',
  storage: 'gitProfiles.error.databaseUnavailable',
  notFound: 'gitProfiles.error.notFound',
  repoUnknown: 'gitProfiles.error.repoUnknown',
  repoRefused: 'gitProfiles.error.repoUnknown',
  gitBusy: 'gitProfiles.error.gitBusy',
  // The hosts' and keys' own.
  methodUnavailable: 'gitProfiles.error.methodUnavailable',
  accountUnknown: 'gitProfiles.error.accountUnknown',
  keyInAgent: 'gitProfiles.error.keyInAgent',
  keyNeeded: 'gitProfiles.error.keyNeeded',
  keyNameInvalid: 'gitProfiles.error.keyName',
  sshFailed: 'gitProfiles.error.sshFailed',
  sshUnchecked: 'gitProfiles.error.sshUnchecked',
  profileGone: 'gitProfiles.error.profileGone',
  signOutFailed: 'gitProfiles.error.signOutFailed',
  otherAccount: 'gitProfiles.error.otherAccount',
  // Monolith's own browser sign-in.
  authNeeded: 'gitProfiles.error.authNeeded',
  authorizationDenied: 'gitProfiles.error.authorizationDenied',
  oauthAppRefused: 'gitProfiles.error.oauthAppRefused',
  codeExpired: 'gitProfiles.error.codeExpired',
  stateMismatch: 'gitProfiles.error.stateMismatch',
  callbackPortTaken: 'gitProfiles.error.callbackPortTaken',
  noKeychain: 'gitProfiles.error.noKeychain',
  browserFailed: 'gitProfiles.error.browserFailed',
  browserTaken: 'gitProfiles.error.browserTaken',
};

/** The words of a code; null: the core's own message is shown. */
export function codeWords(code: string | null | undefined): MessageKey | null {
  if (!code) return null;
  return Object.hasOwn(CODE_WORDS, code) ? (CODE_WORDS[code] ?? null) : null;
}

/** The first line of a program's message that says something. */
export const firstLine = (text: string): string =>
  text
    .split(/\r?\n/u)
    .find((line) => line.trim() !== '')
    ?.trim() ?? '';

/**
 * What a refusal says (6.19): the words of its code, filled with `params` and the first line of the
 * core's message, else that line itself.
 */
export function refusalText(
  t: (key: MessageKey, params?: Params) => string,
  error: Pick<CommandError, 'code' | 'message'> & { readonly kind?: CommandError['kind'] },
  params: Params = {},
): string {
  // What went meanwhile (a host, a key, a profile) has no code of its own.
  const code = error.code ?? (error.kind === 'notFound' ? 'notFound' : null);
  const words = codeWords(code);
  const line = firstLine(error.message);
  return words ? t(words, { message: line, ...params }) : line;
}

/** What a code's failure offers instead (6.19): "Use an access token". */
export const useToken = (code: string | null | undefined): boolean =>
  code === 'noCredentialManager' || code === 'glabTaken' || code === 'browserTaken';
