// The MCP part of an account's library as state (W4-07; docs/design/extensions.md "MCP servers
// and registries"): the registries and their search, and one dialog each for adding, removing
// and signing in to a server.
//
// The rules it keeps (D5, C2, C4, C12):
// - Opening the part reads which registries are on and nothing else. A registry is asked only
//   on a click, and only once the user turned it on; typing asks nothing.
// - Everything that runs the CLI takes the click's event and refuses one the browser did not
//   mark as the user's (`isTrusted`). What runs is the plan on screen: a changed form is planned
//   again, and the runtime refuses anything else.
// - What the user typed lives in the form only. It is gone as soon as the run answered, the
//   dialog closed or the library left, whatever the answer was.

import { SvelteMap } from 'svelte/reactivity';
import type { TerminalSize, TerminalSource } from '$lib/runtime/ports';
import type { CommandError, ProfileId, ProjectId } from '$lib/runtime/types';
import { clicked, type UserEvent } from './flows.svelte';
import {
  emptyForm,
  firstOption,
  inputsFor,
  manualServer,
  startingInputs,
  wiped,
  type FieldRow,
  type KnownServer,
  type ManualForm,
} from './mcpModel';
import type {
  McpAddRequest,
  McpLoginEvent,
  McpOutcome,
  McpPlan,
  McpPort,
  McpReconnectView,
  McpRegistry,
  McpRemoval,
  McpSignInTarget,
  RegistryEntry,
  RegistryOption,
  RegistryPage,
} from './mcpPort';
import type { LibraryScope } from './port';

/**
 * A button that runs something takes a click only this long after it appeared: it stands where
 * the one before it stood, so the second half of a double-click must not run what nobody read.
 */
export const READ_MS = 400;

export type RunPhase = 'form' | 'planning' | 'review' | 'ownSetup' | 'running' | 'done' | 'failed';

/** The dialog that adds a server. */
export class AddFlow {
  phase = $state<RunPhase>('form');
  name = $state('');
  scope = $state<LibraryScope>('user');
  /** The user chose to share a project server with everyone who uses the repository. */
  share = $state(false);
  form = $state<ManualForm>(emptyForm());
  /** The option of a registry entry, and what was typed for it, by input id. */
  optionId = $state<string | null>(null);
  typed = $state<Record<string, string>>({});
  plan = $state.raw<McpPlan | null>(null);
  outcome = $state.raw<McpOutcome | null>(null);
  error = $state.raw<CommandError | null>(null);
  reconnected = $state.raw<McpReconnectView | null>(null);
  /** What the plan on screen is for. Holds typed values: dropped with them. */
  request: McpAddRequest | null = null;
  /** When the phase on screen appeared. */
  since = 0;
  #rows = 0;

  constructor(
    /** The project the project and local scopes are for. */
    readonly projectId: ProjectId | null,
    /** A registry entry, or null for a server described by hand. */
    readonly entry: RegistryEntry | null = null,
    readonly registry: McpRegistry | null = null,
  ) {
    if (entry) {
      this.name = entry.suggestedName;
      this.pick(firstOption(entry));
    }
  }

  get option(): RegistryOption | null {
    return this.entry?.options.find((o) => o.id === this.optionId) ?? null;
  }

  pick(option: RegistryOption | null): void {
    this.optionId = option?.id ?? null;
    this.typed = startingInputs(option);
  }

  addRow(which: 'env' | 'headers'): void {
    this.#rows += 1;
    const row: FieldRow = { id: this.#rows, name: '', value: '', secret: true };
    this.form = { ...this.form, [which]: [...this.form[which], row] };
  }

  setRow(which: 'env' | 'headers', id: number, patch: Partial<FieldRow>): void {
    this.form = {
      ...this.form,
      [which]: this.form[which].map((r) => (r.id === id ? { ...r, ...patch } : r)),
    };
  }

  removeRow(which: 'env' | 'headers', id: number): void {
    this.form = { ...this.form, [which]: this.form[which].filter((r) => r.id !== id) };
  }

  /** What would be added as the form is now. */
  build(): McpAddRequest | null {
    const name = this.name.trim();
    if (!this.entry || !this.registry)
      return { kind: 'manual', name, scope: this.scope, server: manualServer(this.form) };
    const option = this.option;
    if (!option) return null;
    return {
      kind: 'registry',
      name,
      scope: this.scope,
      registryId: this.registry.id,
      entry: this.entry.name,
      version: this.entry.version,
      option: option.id,
      inputs: inputsFor(option, this.typed),
    };
  }

  /** Every typed value gone: from the form, and from what was planned. */
  wipe(all = true): void {
    this.request = null;
    this.form = all ? emptyForm() : wiped(this.form);
    this.typed = {};
  }
}

/** The dialog that removes a server. */
export class RemoveFlow {
  phase = $state<RunPhase>('planning');
  name = $state('');
  scope = $state<LibraryScope>('user');
  signOut = $state(false);
  share = $state(false);
  plan = $state.raw<McpPlan | null>(null);
  outcome = $state.raw<McpOutcome | null>(null);
  error = $state.raw<CommandError | null>(null);
  /** What the plan on screen is for. */
  removal: McpRemoval | null = null;
  /** When the phase on screen appeared. */
  since = 0;

  constructor(
    readonly projectId: ProjectId | null,
    target: { name: string; scope: LibraryScope; remote: boolean } | null,
  ) {
    if (target) {
      this.name = target.name;
      this.scope = target.scope;
      this.signOut = target.remote;
    } else {
      this.phase = 'form';
      this.scope = projectId ? 'local' : 'user';
    }
  }
}

/** The dialog of a sign-in (the CLI's own `claude mcp login`). */
export class SignInFlow {
  phase = $state<'confirm' | 'ownSetup' | 'starting' | 'browser' | 'ended' | 'done' | 'failed'>('confirm');
  console = $state(false);
  exitCode = $state<number | null>(null);
  error = $state.raw<CommandError | null>(null);
  result = $state.raw<{ reconnected: number; failed: number } | null>(null);
  cancel: (() => void) | null = null;
  /** Asked once more on the adopted default login. */
  confirmed = false;
  /** Which attempt runs: events of an earlier one change nothing. */
  attempt = 0;
  /** Told when any attempt ended. */
  exited: (() => void) | null = null;

  constructor(
    readonly target: McpSignInTarget,
    /** When the phase on screen appeared. */
    public since: number,
  ) {}
}

export interface McpDeps {
  port: () => McpPort;
  /** The account (and project) the library shows. */
  at: () => { profileId: ProfileId | null; projectId: ProjectId | null; ownSetup: boolean };
  /** A clock in ms (tests pass their own). */
  now?: () => number;
}

export class McpLibrary {
  /** The servers, or the registries. */
  view = $state<'servers' | 'browse'>('servers');
  registries = $state.raw<McpRegistry[] | null>(null);
  registryError = $state.raw<CommandError | null>(null);
  /** A switch or the list of own registries is being changed. */
  saving = $state(false);
  registryId = $state<string | null>(null);
  query = $state('');
  showDeprecated = $state(false);
  pages = $state.raw<RegistryPage[]>([]);
  searching = $state(false);
  searchError = $state.raw<CommandError | null>(null);

  add = $state.raw<AddFlow | null>(null);
  remove = $state.raw<RemoveFlow | null>(null);
  signIn = $state.raw<SignInFlow | null>(null);
  /** Added in this run of the app, by account: names only. */
  readonly added = new SvelteMap<ProfileId, readonly (KnownServer & { remote: boolean })[]>();

  readonly #deps: McpDeps;
  #search = 0;

  constructor(deps: McpDeps) {
    this.#deps = deps;
  }

  get available(): boolean {
    return this.#deps.port().available;
  }

  #now(): number {
    return this.#deps.now?.() ?? performance.now();
  }

  /** The user's click on a button that was there to be read (`READ_MS`). */
  #meant(event: UserEvent, flow: { since: number }): boolean {
    return clicked(event) && this.#now() - flow.since >= READ_MS;
  }

  /** Leaves the part: nothing typed stays. */
  reset(): void {
    this.add?.wipe();
    this.add = null;
    this.remove = null;
    this.signIn?.cancel?.();
    this.signIn = null;
    this.view = 'servers';
    this.pages = [];
    this.query = '';
    this.searchError = null;
    this.#search += 1;
    this.searching = false;
  }

  // -- registries -------------------------------------------------------------------------

  /** The registries view: which are on, from the settings. Contacts nothing. */
  async browse(): Promise<void> {
    this.view = 'browse';
    const result = await this.#deps.port().registries();
    if (result.status === 'ok') this.#setRegistries(result.data);
    else this.registryError = result.error;
  }

  #setRegistries(list: McpRegistry[]): void {
    this.registries = list;
    this.registryError = null;
    const on = list.filter((r) => r.on);
    if (!on.some((r) => r.id === this.registryId)) {
      this.registryId = on[0]?.id ?? null;
      this.pages = [];
      this.searchError = null;
    }
  }

  get registry(): McpRegistry | null {
    return this.registries?.find((r) => r.id === this.registryId && r.on) ?? null;
  }

  pickRegistry(id: string): void {
    if (id === this.registryId) return;
    this.registryId = id;
    this.pages = [];
    this.searchError = null;
    this.#search += 1;
    this.searching = false;
  }

  async #save(call: (port: McpPort) => ReturnType<McpPort['registries']>): Promise<boolean> {
    if (this.saving) return false;
    this.saving = true;
    const result = await call(this.#deps.port());
    this.saving = false;
    if (result.status === 'ok') this.#setRegistries(result.data);
    else this.registryError = result.error;
    return result.status === 'ok';
  }

  /** A registry's switch (a click): the opt-in. Contacts nothing. */
  async setRegistry(id: string, on: boolean, event: UserEvent): Promise<void> {
    if (!clicked(event)) return;
    await this.#save((p) => p.setRegistry(id, on));
    // The user turned it on to look at it.
    if (on && this.registries?.some((r) => r.id === id && r.on)) this.pickRegistry(id);
  }

  /** Adds the user's own registry (a click), off until its switch is turned on. */
  async addRegistry(name: string, url: string, event: UserEvent): Promise<boolean> {
    return clicked(event) && (await this.#save((p) => p.addRegistry(name, url)));
  }

  async forgetRegistry(id: string, event: UserEvent): Promise<void> {
    if (clicked(event)) await this.#save((p) => p.removeRegistry(id));
  }

  /** Search, Refresh or More (a click): one request to a registry that is on. */
  async search(event: UserEvent, more = false, refresh = false): Promise<void> {
    const registry = this.registry;
    if (!clicked(event) || !registry || this.searching) return;
    const last = this.pages.at(-1);
    const cursor = more ? (last?.nextCursor ?? null) : null;
    if (more && !cursor) return;
    const query = more ? (last?.query ?? '') : this.query.trim();
    const token = ++this.#search;
    this.searching = true;
    this.searchError = null;
    const result = await this.#deps.port().search(registry.id, query, cursor, refresh);
    if (token !== this.#search) return;
    this.searching = false;
    if (result.status === 'ok') this.pages = more ? [...this.pages, result.data] : [result.data];
    else this.searchError = result.error;
  }

  /** Every entry of the pages on screen, each once. */
  get entries(): RegistryEntry[] {
    const seen: string[] = [];
    const out: RegistryEntry[] = [];
    for (const e of this.pages.flatMap((p) => p.entries)) {
      if (seen.includes(e.name)) continue;
      seen.push(e.name);
      if (this.showDeprecated || e.status === 'active') out.push(e);
    }
    return out;
  }

  // -- adding -----------------------------------------------------------------------------

  /**
   * The dialog for a server described by hand, or for an entry. Nothing runs. Without a project
   * in the view, `openProject` (the open chat's) can still be picked.
   */
  startAdd(entry: RegistryEntry | null = null, openProject: ProjectId | null = null): void {
    if (this.add?.phase === 'running') return;
    this.add?.wipe();
    const { projectId } = this.#deps.at();
    const flow = new AddFlow(projectId ?? openProject, entry, entry ? this.registry : null);
    // This account, this project is the CLI's own default; the user picks another one.
    flow.scope = projectId ? 'local' : 'user';
    this.add = flow;
  }

  /** Review (a click): exactly what would run, from the form as it is now. */
  async reviewAdd(event: UserEvent): Promise<void> {
    const flow = this.add;
    const { profileId } = this.#deps.at();
    if (!clicked(event) || !flow || !profileId || flow.phase !== 'form') return;
    const request = flow.build();
    if (!request) return;
    flow.phase = 'planning';
    flow.error = null;
    const project = flow.scope === 'user' ? null : flow.projectId;
    const result = await this.#deps.port().plan(profileId, project, request);
    if (this.add !== flow) return;
    if (result.status === 'ok') {
      flow.request = request;
      flow.plan = result.data;
      flow.share = false;
      flow.since = this.#now();
      flow.phase = 'review';
    } else {
      flow.error = result.error;
      flow.phase = 'form';
    }
  }

  /** Back to the form: what was shown no longer runs. After a run, the values are gone. */
  editAdd(): void {
    const flow = this.add;
    if (!flow || (flow.phase !== 'review' && flow.phase !== 'ownSetup' && flow.phase !== 'failed')) return;
    if (flow.phase === 'failed' && flow.entry) flow.pick(flow.option);
    flow.request = null;
    flow.plan = null;
    flow.outcome = null;
    flow.error = null;
    flow.phase = 'form';
  }

  /** "Run it" (a click): on the adopted default login it asks once more first. */
  async runAdd(event: UserEvent): Promise<void> {
    const flow = this.add;
    const { profileId } = this.#deps.at();
    if (!flow || !profileId || !this.#meant(event, flow)) return;
    if (flow.phase !== 'review' && flow.phase !== 'ownSetup') return;
    const { plan, request } = flow;
    if (!plan || !request || plan.blocked) return;
    if (request.scope === 'project' && !flow.share) return;
    if (plan.ownSetup && flow.phase === 'review') {
      flow.since = this.#now();
      flow.phase = 'ownSetup';
      return;
    }
    flow.phase = 'running';
    const project = request.scope === 'user' ? null : flow.projectId;
    const result = await this.#deps.port().add(profileId, project, request, flow.share, plan.ownSetup);
    // Whatever it said, nothing typed stays.
    // A server with its own Authorization header has no sign-in of its own.
    const remote =
      plan.runs?.kind === 'url' && !plan.fields.some((f) => f.name.toLowerCase() === 'authorization');
    flow.wipe(result.status === 'ok' && result.data.ok);
    if (result.status !== 'ok') {
      flow.error = result.error;
      flow.phase = 'failed';
      return;
    }
    flow.outcome = result.data;
    flow.phase = result.data.ok ? 'done' : 'failed';
    const server: KnownServer = { name: request.name, scope: request.scope, projectId: project };
    if (result.data.ok) this.#remember(profileId, server, remote);
  }

  #remember(profileId: ProfileId, server: KnownServer, remote: boolean): void {
    const rest = (this.added.get(profileId) ?? []).filter((s) => !same(s, server));
    this.added.set(profileId, [...rest, { ...server, remote }]);
  }

  closeAdd(): void {
    // A running command is never cut short (it may be renewing the account's login).
    if (!this.add || this.add.phase === 'running') return;
    this.add.wipe();
    this.add = null;
  }

  /** "Reconnect in open chats" (a click). */
  async reconnect(event: UserEvent): Promise<void> {
    const flow = this.add;
    const { profileId } = this.#deps.at();
    if (!clicked(event) || !flow || !profileId || flow.phase !== 'done') return;
    const result = await this.#deps.port().reconnect(profileId, flow.name.trim());
    if (result.status === 'ok') flow.reconnected = result.data;
    else flow.error = result.error;
  }

  // -- removing ---------------------------------------------------------------------------

  /** The dialog that removes a server: shows what would run (no process). */
  async startRemove(
    target: { name: string; scope: LibraryScope; remote: boolean } | null,
    projectId: ProjectId | null,
  ): Promise<void> {
    if (this.remove?.phase === 'running') return;
    this.remove = new RemoveFlow(projectId, target);
    if (target) await this.planRemove();
  }

  /** The plan for the dialog as it is now; until it answers nothing can run. */
  async planRemove(): Promise<void> {
    const flow = this.remove;
    const { profileId } = this.#deps.at();
    if (!flow || !profileId || flow.phase === 'running') return;
    const removal: McpRemoval = { name: flow.name.trim(), scope: flow.scope, signOut: flow.signOut };
    flow.phase = 'planning';
    flow.error = null;
    flow.removal = null;
    const project = flow.scope === 'user' ? null : flow.projectId;
    const result = await this.#deps.port().removePlan(profileId, project, removal);
    if (this.remove !== flow) return;
    if (result.status === 'ok') {
      flow.removal = removal;
      flow.plan = result.data;
      flow.since = this.#now();
      flow.phase = 'review';
    } else {
      flow.error = result.error;
      flow.phase = 'failed';
    }
  }

  /** "Sign out first" or the retry without it: another plan, shown before its own click. */
  async replanRemove(signOut: boolean): Promise<void> {
    const flow = this.remove;
    if (!flow || flow.phase === 'running' || flow.phase === 'planning') return;
    flow.signOut = signOut;
    flow.outcome = null;
    await this.planRemove();
  }

  async runRemove(event: UserEvent): Promise<void> {
    const flow = this.remove;
    const { profileId } = this.#deps.at();
    if (!flow || !profileId || !this.#meant(event, flow)) return;
    if (flow.phase !== 'review' && flow.phase !== 'ownSetup') return;
    const { plan, removal } = flow;
    if (!plan || !removal || plan.blocked) return;
    if (removal.scope === 'project' && !flow.share) return;
    if (plan.ownSetup && flow.phase === 'review') {
      flow.since = this.#now();
      flow.phase = 'ownSetup';
      return;
    }
    flow.phase = 'running';
    const project = removal.scope === 'user' ? null : flow.projectId;
    const result = await this.#deps.port().remove(profileId, project, removal, flow.share, plan.ownSetup);
    if (result.status !== 'ok') {
      flow.error = result.error;
      flow.phase = 'failed';
      return;
    }
    flow.outcome = result.data;
    flow.phase = result.data.ok ? 'done' : 'failed';
    if (result.data.ok || result.data.state === 'notFound') {
      const gone: KnownServer = { name: removal.name, scope: removal.scope, projectId: project };
      this.added.set(
        profileId,
        (this.added.get(profileId) ?? []).filter((s) => !same(s, gone)),
      );
    }
  }

  closeRemove(): void {
    if (this.remove?.phase !== 'running') this.remove = null;
  }

  // -- signing in -------------------------------------------------------------------------

  /** The dialog of a sign-in: what will run, before its own click. */
  startSignIn(target: McpSignInTarget): void {
    this.signIn?.cancel?.();
    this.signIn = new SignInFlow(target, this.#now());
  }

  /** "Sign in" (a click): `claude mcp login <server>`; the CLI opens the browser. */
  async runSignIn(event: UserEvent): Promise<void> {
    const flow = this.signIn;
    const { profileId, ownSetup } = this.#deps.at();
    if (!flow || !profileId || !this.#meant(event, flow)) return;
    if (flow.phase === 'confirm' && ownSetup) {
      flow.since = this.#now();
      flow.phase = 'ownSetup';
      return;
    }
    if (flow.phase !== 'confirm' && flow.phase !== 'ownSetup') return;
    flow.confirmed = ownSetup;
    flow.phase = 'starting';
    const attempt = ++flow.attempt;
    const result = await this.#deps.port().signIn(profileId, flow.target, flow.confirmed, (e) => {
      if (e.type === 'exited') flow.exited?.();
      if (attempt === flow.attempt) this.onSignInEvent(flow, e);
    });
    if (attempt !== flow.attempt) return;
    if (result.status === 'error') {
      flow.error = result.error;
      flow.phase = 'failed';
      return;
    }
    flow.cancel = result.data.cancel;
    if (this.signIn !== flow) flow.cancel();
    else if (flow.phase === 'starting') flow.phase = 'browser';
  }

  /**
   * "Use a console instead" (a click): the browser sign-in ends, and the same command runs in
   * an embedded console the user drives.
   */
  async signInConsole(event: UserEvent, size: TerminalSize): Promise<TerminalSource | null> {
    const flow = this.signIn;
    const { profileId } = this.#deps.at();
    if (!clicked(event) || !flow || !profileId || flow.error) return null;
    if (flow.phase !== 'browser' && flow.phase !== 'failed') return null;
    flow.attempt += 1;
    if (flow.phase === 'browser') {
      // One sign-in of an account at a time: the first one's end comes first.
      const ended = new Promise<void>((resolve) => {
        flow.exited = resolve;
        setTimeout(resolve, 3_000);
      });
      flow.cancel?.();
      await ended;
    }
    flow.cancel = null;
    flow.exitCode = null;
    flow.console = true;
    flow.phase = 'browser';
    const result = await this.#deps.port().signInConsole(profileId, flow.target, flow.confirmed, size);
    if (result.status === 'ok') return result.data;
    flow.error = result.error;
    flow.phase = 'failed';
    return null;
  }

  onSignInEvent(flow: SignInFlow, event: McpLoginEvent): void {
    if (event.type === 'exited') {
      flow.exitCode = event.exitCode;
      flow.phase = event.exitCode === 0 ? 'ended' : 'failed';
    } else {
      flow.result = { reconnected: event.reconnected, failed: event.failed };
      flow.phase = 'done';
    }
  }

  closeSignIn(): void {
    const flow = this.signIn;
    if (!flow) return;
    if (flow.phase === 'starting' || flow.phase === 'browser') flow.cancel?.();
    this.signIn = null;
  }
}

function same(a: KnownServer, b: KnownServer): boolean {
  return a.name === b.name && a.scope === b.scope && (a.scope === 'user' || a.projectId === b.projectId);
}
