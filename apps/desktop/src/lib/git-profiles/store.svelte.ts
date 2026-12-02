// The Git profiles as the window knows them: the list
// of Settings, who an author is, the profile of each repository with a pick that shows at once and
// goes back when it cannot be written, and the dialogs of the page. Everything here is started by a
// click; the core says what changed with `git-profiles-changed`.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type {
  CommandError,
  GitHostView,
  GitProfileView,
  GitToolsView,
  HostOptions,
  HostPatch,
  HostSignOut,
  IdentityChoice,
  ProfilePatch,
  RemovePlan,
  RepoIdentity,
  Result,
  SigningKeyView,
  SshKeyView,
} from './contract';
import { commitEmail, profileOfEmail, pushHostOf, readAddress, remoteHost } from './model';
import type { GitProfilesPort } from './port';
import { HostFlow, type Prefill } from './signin.svelte';

/** A repository as the Git view has it: its identity is in its detail once that is read. */
export interface RepoLike {
  readonly id: string;
  readonly view: { readonly identity: RepoIdentity | null };
  readonly detail: { readonly identity: RepoIdentity } | null;
}

export type ProfilesDialog =
  | {
      readonly kind: 'new';
      readonly name: string;
      readonly email: string;
      /** Who asked for it outside Settings (Clone) and takes the new profile. */
      readonly made?: (id: string) => void;
    }
  | {
      readonly kind: 'remove';
      readonly id: string;
      readonly plan: RemovePlan | null;
      readonly failed: CommandError | null;
    }
  | {
      readonly kind: 'disconnect';
      readonly profileId: string;
      readonly host: GitHostView;
      /** What Disconnect does to the sign-in, once the core said it. */
      readonly plan: HostSignOut | null;
      readonly failed: CommandError | null;
    };

/** What a page or the commit button asks of the window (Settings, its dialogs). */
export interface ProfilesShell {
  openSettings(profileId: string | null, dialog: 'newGitProfile' | 'connectHost' | null): void;
  /** Something that went by without a place of its own. */
  notice(text: string): void;
}

/** A host's sign-in is checked when its row opens, at most this often, ms. */
const CHECK_MS = 5 * 60_000;

export class GitProfilesStore {
  profiles = $state.raw<readonly GitProfileView[]>([]);
  tools = $state.raw<GitToolsView | null>(null);
  importing = $state(false);
  loaded = $state(false);
  /** Why the profiles cannot be read: a code of the core or a failed call. */
  failed = $state.raw<CommandError | null>(null);
  /** The profile Settings shows. */
  selected = $state<string | null>(null);
  dialog = $state.raw<ProfilesDialog | null>(null);
  /** A profile whose head is to become a field (after New profile it is not). */
  renaming = $state<string | null>(null);
  /** The repository whose profile menu is to open (a failure's "Choose"). */
  pickerFor = $state<string | null>(null);
  /** Repositories whose pick is being written. */
  readonly writing = new SvelteSet<string>();
  /** Repositories whose last pick could not be written, with why. */
  readonly pickFailed = new SvelteMap<
    string,
    { readonly choice: IdentityChoice; readonly error: CommandError }
  >();
  readonly flow: HostFlow;

  /** Identities newer than the Git view's: by repository, with the read they are newer than. */
  readonly #known = new SvelteMap<
    string,
    { readonly basis: object | null; readonly identity: RepoIdentity }
  >();
  /** The repositories a face showed, as it had them last: a change the core names is read again. */
  // Bookkeeping of reads, never rendered.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #seen = new Map<string, RepoLike>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #asked = new Map<string, number>();
  #ensured: Promise<void> | null = null;
  /** The port that was read and is listened to. */
  #from: GitProfilesPort | null = null;
  #reads = 0;
  /** When each host was checked last, ms. */
  // Bookkeeping, never rendered.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #checked = new Map<string, number>();
  readonly #port: () => GitProfilesPort;
  readonly #shell: ProfilesShell;
  readonly #now: () => number;

  constructor(port: () => GitProfilesPort, shell: ProfilesShell, now: () => number = Date.now) {
    this.#port = port;
    this.#shell = shell;
    this.#now = now;
    this.flow = new HostFlow(
      () => this.#port().hosts,
      (host) => {
        this.selected = host.profileId;
        void this.reload();
      },
    );
  }

  /** The list could not be read, and nothing of it is known. */
  get listFailed(): boolean {
    return this.failed !== null && this.profiles.length === 0;
  }

  /** The list is read: the profile a repository names can be shown (`chipFace`'s `listed`). */
  get listed(): boolean {
    return this.loaded && !this.listFailed;
  }

  /** Git itself is not installed: hosts and keys cannot be used. */
  get gitMissing(): boolean {
    return this.tools !== null && !this.tools.git?.usable;
  }

  // ---- Reading ----

  /**
   * Reads the profiles once and follows their changes from then on. A read that failed is made again
   * by the next call, and so is everything when the port was replaced (tests, the dev mocks).
   */
  ensure(): Promise<void> {
    const port = this.#port();
    if (port !== this.#from) {
      this.#from = port;
      this.#ensured = null;
      // What the port before said is not this one's: nothing is known until it answers.
      this.loaded = false;
      this.failed = null;
      void port.listen((change) => {
        if (this.#port() !== port) return;
        if (change.profiles) void this.reload();
        // What changed without a write to the repository (a profile's e-mail, a config that cannot
        // be written) shows nowhere else: the repositories the window shows are read again.
        for (const repo of change.repos) if (this.#seen.has(repo)) void this.#readIdentity(repo);
      });
    }
    this.#ensured ??= this.reload().then(() => {
      if (this.listFailed) this.#ensured = null;
    });
    return this.#ensured;
  }

  async reload(): Promise<void> {
    // Nothing is set before the answer: a view may ask while it is worked out.
    const read = ++this.#reads;
    const result = await this.#port().list();
    if (read !== this.#reads) return;
    this.loaded = true;
    if (result.status === 'error') {
      this.failed = result.error;
      return;
    }
    const { profiles, tools, importing, problem } = result.data;
    this.failed = problem ? { kind: 'unavailable', code: problem, message: problem } : null;
    this.profiles = profiles;
    this.tools = tools;
    this.importing = importing;
    if (this.selected !== null && !profiles.some((p) => p.id === this.selected)) this.selected = null;
  }

  view(id: string | null | undefined): GitProfileView | undefined {
    return id ? this.profiles.find((p) => p.id === id) : undefined;
  }

  /** The profile whose address this is. */
  ofEmail(email: string): GitProfileView | null {
    return profileOfEmail(this.profiles, email);
  }

  // ---- Profiles ----

  #replace(profile: GitProfileView): void {
    this.profiles = this.profiles.map((p) => (p.id === profile.id ? profile : p));
  }

  /** Creates a profile and shows it: null, or why it could not be. */
  async create(label: string, authorName: string, authorEmail: string): Promise<CommandError | null> {
    const asked = this.dialog?.kind === 'new' ? this.dialog : null;
    const made = await this.#port().create(label, authorName, authorEmail);
    if (made.status === 'error') return made.error;
    this.profiles = [...this.profiles.filter((p) => p.id !== made.data.id), made.data];
    this.selected = made.data.id;
    if (this.dialog === asked) this.dialog = null;
    asked?.made?.(made.data.id);
    return null;
  }

  /** Changes a profile's fields; what could not be written again stays pending on it. */
  async update(id: string, patch: ProfilePatch): Promise<CommandError | null> {
    const saved = await this.#port().update(id, patch);
    if (saved.status === 'error') return saved.error;
    this.#replace(saved.data.profile);
    return null;
  }

  /**
   * The pictures of the hosts' accounts this computer does not keep yet are read (Settings or a
   * picture choice opened); the list follows when one came.
   */
  readPictures(): void {
    void this.#port().readPictures();
  }

  /** "Try again" of what is not written yet. */
  async retry(id: string): Promise<CommandError | null> {
    const saved = await this.#port().retry(id);
    if (saved.status === 'error') return saved.error;
    this.#replace(saved.data.profile);
    return null;
  }

  /**
   * "New profile": prefilled with the first profile's author, or the repository's own. `made`: the
   * new profile goes to who asked for it (Clone picks it).
   */
  openNew(from?: { readonly name: string; readonly email: string }, made?: (id: string) => void): void {
    const first = this.profiles[0];
    this.dialog = {
      kind: 'new',
      name: from?.name ?? first?.authorName ?? '',
      email: from?.email ?? first?.authorEmail ?? '',
      ...(made ? { made } : {}),
    };
  }

  /** "Remove…": the dialog names the repositories that go back to their own settings. */
  async askRemove(id: string): Promise<void> {
    this.dialog = { kind: 'remove', id, plan: null, failed: null };
    const plan = await this.#port().removePlan(id);
    if (this.dialog?.kind !== 'remove' || this.dialog.id !== id) return;
    this.dialog =
      plan.status === 'ok'
        ? { kind: 'remove', id, plan: plan.data, failed: null }
        : { kind: 'remove', id, plan: null, failed: plan.error };
  }

  /** Removes a profile; null, or why it could not be. What stayed is said. */
  async remove(
    id: string,
    signOut: boolean,
    kept: (names: readonly string[]) => string,
  ): Promise<CommandError | null> {
    const done = await this.#port().remove(id, signOut);
    if (done.status === 'error') return done.error;
    const at = this.profiles.findIndex((p) => p.id === id);
    this.profiles = this.profiles.filter((p) => p.id !== id);
    if (this.selected === id) this.selected = (this.profiles[at] ?? this.profiles[at - 1])?.id ?? null;
    this.dialog = null;
    if (done.data.kept.length > 0) this.#shell.notice(kept(done.data.kept.map((k) => k.name)));
    return null;
  }

  // ---- Repositories ----

  /** Who commits in a repository: the newer of what was picked here and what the Git view read. */
  identityOf(repo: RepoLike): RepoIdentity | null {
    this.#seen.set(repo.id, repo);
    const basis = repo.detail ?? null;
    const known = this.#known.get(repo.id);
    if (known && known.basis === basis) return known.identity;
    return repo.detail?.identity ?? repo.view.identity;
  }

  /** What the repository's detail was when a read began: a newer detail of the Git view wins. */
  #basis(repoId: string): object | null {
    return this.#seen.get(repoId)?.detail ?? null;
  }

  /** Each answer about a repository has a number: an older one does not replace a newer one. */
  #ask(repoId: string): number {
    const asked = (this.#asked.get(repoId) ?? 0) + 1;
    this.#asked.set(repoId, asked);
    return asked;
  }

  #know(repoId: string, basis: object | null, identity: RepoIdentity): void {
    this.#ask(repoId);
    this.#known.set(repoId, { basis, identity });
  }

  async #readIdentity(repoId: string): Promise<void> {
    const asked = this.#ask(repoId);
    const basis = this.#basis(repoId);
    const read = await this.#port().identity(repoId);
    if (read.status === 'ok' && this.#asked.get(repoId) === asked) this.#know(repoId, basis, read.data);
  }

  /**
   * A pick in a repository's menu: shown at once, written by the core. A failure puts the old one
   * back, says why, and reads again what the repository has now. True when it was written.
   */
  async setIdentity(repo: RepoLike, choice: IdentityChoice): Promise<boolean> {
    if (this.writing.has(repo.id)) return false;
    const before = this.identityOf(repo);
    this.pickFailed.delete(repo.id);
    this.writing.add(repo.id);
    const profile = choice.kind === 'profile' ? this.view(choice.id) : undefined;
    const basis = repo.detail ?? null;
    if (profile && before) {
      // The host of the new profile the repository pushes to, as the core will find it.
      const pushed = before.remote ? { profileId: null, remote: before.remote } : null;
      const host = pushHostOf(profile, pushed);
      this.#know(repo.id, basis, {
        ...before,
        profileId: profile.id,
        source: 'assigned',
        name: profile.authorName,
        email: commitEmail(profile, pushed),
        signing: profile.signing.on,
        drift: null,
        driftDetail: null,
        remote: before.remote ? { ...before.remote, hostId: host?.id ?? null } : null,
        signIn: null,
      });
    }
    const set = await this.#port().setIdentity(repo.id, choice);
    this.writing.delete(repo.id);
    if (set.status === 'ok') {
      this.#know(repo.id, basis, set.data.identity);
      for (const also of set.data.also) if (this.#seen.has(also)) void this.#readIdentity(also);
      return true;
    }
    if (before) this.#know(repo.id, basis, before);
    else this.#known.delete(repo.id);
    this.pickFailed.set(repo.id, { choice, error: set.error });
    await this.#readIdentity(repo.id);
    return false;
  }

  /** The pick that failed, once more. */
  async again(repo: RepoLike): Promise<boolean> {
    const failed = this.pickFailed.get(repo.id);
    return failed ? this.setIdentity(repo, failed.choice) : false;
  }

  /**
   * The profile a clone of `url` into a project gets unless another is picked (6.6): the only one
   * connected to its host, else the project's, else the one picked last, else the first. Null: none,
   * or the core could not say (the clone then asks it again).
   */
  async cloneProfile(projectId: string, url: string): Promise<string | null> {
    const got = await this.#port().cloneProfile(projectId, url);
    return got.status === 'ok' ? got.data : null;
  }

  // ---- Where the faces open ----

  /** Settings › Git profiles, at a profile, with a dialog open. */
  openSettings(profileId: string | null = null, dialog: 'newGitProfile' | 'connectHost' | null = null): void {
    if (profileId) this.selected = profileId;
    this.#shell.openSettings(profileId, dialog);
  }

  /**
   * A failure's "Sign in": the Connect dialog for the repository's profile, over the window. A host
   * the profile has signs in again (with `method` when one is asked for), another one connects.
   */
  signIn(profileId: string | null, prefill: Prefill): void {
    const profile = this.view(profileId) ?? this.profiles[0];
    if (!profile) return this.openSettings();
    // The remote's host as the dialog takes it (a URL, `git@host:path`), then as the core keeps a
    // host's. A remote reached over SSH needs a key: the dialog starts on one, other ways stay
    // offered.
    const remote = prefill.address === undefined ? null : remoteHost(prefill.address, prefill.kind);
    const asked: Prefill = remote
      ? {
          ...prefill,
          kind: remote.kind,
          address: remote.address,
          ...(remote.ssh && !prefill.method ? { method: 'sshKey' as const } : {}),
        }
      : prefill;
    const read = asked.address === undefined ? null : readAddress(asked.address);
    const kept = read && 'kept' in read ? read.kept : asked.address?.trim().toLowerCase();
    const known = profile.hosts.find(
      (h) => h.address.toLowerCase() === kept && (!prefill.kind || h.kind === prefill.kind),
    );
    if (known) this.flow.again(profile, known, asked);
    else this.flow.connect(profile, asked);
  }

  // ---- Hosts and keys ----

  get #hosts() {
    return this.#port().hosts;
  }

  /** Connect a host to the selected profile. */
  connect(profileId: string, prefill: Prefill = {}): void {
    const profile = this.view(profileId);
    if (profile) this.flow.connect(profile, prefill);
  }

  /**
   * "Sign in again", "Check", "Replace token"; with `method` another way to sign in (the row's
   * "Sign in with"): the host keeps its sign-in until the new one is made.
   */
  againHost(host: GitHostView, prefill: Pick<Prefill, 'method'> = {}): void {
    const profile = this.view(host.profileId);
    if (profile) this.flow.again(profile, host, prefill);
  }

  /** How the host's sign-in can be made on this computer. */
  hostOptions(host: GitHostView): Promise<Result<HostOptions>> {
    return this.#hosts.options(host.profileId, host.kind, host.address);
  }

  async updateHost(host: GitHostView, patch: HostPatch): Promise<CommandError | null> {
    const saved = await this.#hosts.update(host.id, patch);
    if (saved.status === 'error') return saved.error;
    this.#replace(saved.data.profile);
    return null;
  }

  /** Opening a row checks its sign-in, at most every five minutes. */
  async checkHost(host: GitHostView): Promise<void> {
    const last = this.#checked.get(host.id);
    if (last !== undefined && this.#now() - last < CHECK_MS) return;
    this.#checked.set(host.id, this.#now());
    const checked = await this.#hosts.check(host.id);
    if (checked.status !== 'ok') return;
    const profile = this.view(host.profileId);
    if (profile)
      this.#replace({ ...profile, hosts: profile.hosts.map((h) => (h.id === host.id ? checked.data : h)) });
  }

  /** "Disconnect": the question says what goes, as the core worked it out. */
  async askDisconnect(host: GitHostView): Promise<void> {
    const asked = { kind: 'disconnect', profileId: host.profileId, host } as const;
    this.dialog = { ...asked, plan: null, failed: null };
    const plan = await this.#hosts.disconnectPlan(host.id);
    if (this.dialog?.kind !== 'disconnect' || this.dialog.host.id !== host.id) return;
    this.dialog =
      plan.status === 'ok'
        ? { ...asked, plan: plan.data, failed: null }
        : { ...asked, plan: null, failed: plan.error };
  }

  async disconnect(host: GitHostView): Promise<CommandError | null> {
    const saved = await this.#hosts.disconnect(host.id);
    if (saved.status === 'error') return saved.error;
    this.#replace(saved.data.profile);
    this.#checked.delete(host.id);
    this.dialog = null;
    return null;
  }

  signingKeys(profileId: string): Promise<Result<SigningKeyView[]>> {
    return this.#hosts.signingKeys(profileId);
  }

  async setSigning(profileId: string, on: boolean, keyId: string | null): Promise<CommandError | null> {
    const saved = await this.#hosts.setSigning(profileId, on, keyId);
    if (saved.status === 'error') return saved.error;
    this.#replace(saved.data.profile);
    return null;
  }

  sshKeys(): Promise<Result<SshKeyView[]>> {
    return this.#hosts.sshKeys();
  }

  /** "New SSH key"; made for a profile, its comment is the profile's e-mail. */
  createSshKey(name: string, profileId: string | null): Promise<Result<SshKeyView>> {
    return this.#hosts.createSshKey(name, profileId);
  }

  publicKey(keyId: string): Promise<Result<string>> {
    return this.#hosts.publicKey(keyId);
  }
}
