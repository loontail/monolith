// The Add dialog of Settings, Tools as state: one kind at a
// time (an MCP server, a skill, a plugin, a hook), each with its form, what it would run, and the run.
// Edit of a server or a hook is the same dialog with what is known of it.
//
// The rules it keeps (hard constraint 4):
// - Opening lists the first registry that is on (the known ones are on until the user turns them off).
//   Search words go to it when the user sends them (Enter or Search), never while they are typed: the
//   same field takes a pasted command or key. The plugin lists are read when Plugin is chosen (a click).
// - What runs is the plan on screen: a changed form is planned again, the core refuses anything else,
//   and the button that runs it takes a click only once it was there to be read (`Gate`).
// - What the user typed lives in the form only and is gone once it was handed over (an Edit's failed
//   add keeps it, so that Save can try the add again).

import { clicked, type Gate, type UserEvent } from '@monolith/design-system/gate';
import type { CommandError, ProfileId, ProjectId, Result, ShownFile } from '$lib/runtime/types';
import { OFFICIAL_SOURCE, searchCatalog } from './catalog';
import { cliScope, rowProject } from './model';
import type {
  CatalogEntry,
  HookDraft,
  LibraryAction,
  LibraryLists,
  LibraryOutcome,
  LibraryPreview,
  LibraryScope,
  McpAddRequest,
  McpOutcome,
  McpPlan,
  McpRegistry,
  RegistryEntry,
  RegistryOption,
  RegistryPage,
  ToolRow,
  ToolsPort,
  ToolsView,
} from './port';
import {
  emptyForm,
  fieldRow,
  firstOption,
  formOf,
  inputsFor,
  parsePaste,
  searchWords,
  serverOf,
  startingInputs,
  wiped,
  type FieldRow,
  type ServerForm,
} from './servers';

export type Segment = 'server' | 'skill' | 'plugin' | 'hook';

/** Where something new goes. */
export type Place =
  { kind: 'all' } | { kind: 'project'; projectId: ProjectId } | { kind: 'shared'; projectId: ProjectId };

export const ALL: Place = { kind: 'all' };

/** A place as one value of a select: `all`, `p:<id>`, `s:<id>`. */
export function placeValue(place: Place): string {
  return place.kind === 'all' ? 'all' : `${place.kind === 'project' ? 'p' : 's'}:${place.projectId}`;
}

export function placeOf(value: string): Place {
  if (value.startsWith('p:')) return { kind: 'project', projectId: value.slice(2) };
  if (value.startsWith('s:')) return { kind: 'shared', projectId: value.slice(2) };
  return ALL;
}

const scopeOf = (place: Place): LibraryScope =>
  place.kind === 'all' ? 'user' : place.kind === 'project' ? 'local' : 'project';
const projectOf = (place: Place): ProjectId | null => (place.kind === 'all' ? null : place.projectId);

/** What the dialog needs of the page. */
export interface AddContext {
  profileId: ProfileId;
  port: () => ToolsPort;
  own<T>(call: (confirmed: boolean) => Promise<Result<T>>): Promise<Result<T> | null>;
  gate(): Gate;
  took(view: ToolsView): void;
  read(): Promise<void>;
  openFile(file: ShownFile, projectId: ProjectId | null): void;
  askTrust(projectId: ProjectId, resume: () => Promise<unknown>): void;
  signIn(row: ToolRow, event: UserEvent): Promise<void>;
  rows(): ToolRow[];
}

const refusal = (code: string | null, message: string): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message },
});

/** A project's command refused because its folder is not trusted as it is now:
 * the trust dialog opens, and the step runs again after "Trust this folder". */
export function untrusted(error: CommandError, project: ProjectId | null): project is ProjectId {
  return error.code === 'trustRequired' && project !== null;
}

// ---------------------------------------------------------------------------------------
// MCP server
// ---------------------------------------------------------------------------------------

export class ServerAdd {
  phase = $state<'find' | 'form' | 'planning' | 'review' | 'running' | 'added' | 'failed'>('find');
  /** The one field: search words, or a paste. */
  query = $state('');
  registries = $state.raw<McpRegistry[] | null>(null);
  registriesError = $state.raw<CommandError | null>(null);
  /** The registry was asked once in this dialog; its answer. */
  page = $state.raw<RegistryPage | null>(null);
  searching = $state(false);
  searchError = $state.raw<CommandError | null>(null);
  /** Every registry is turned off: nothing is listed or searched until one is on. */
  allOff = $state(false);
  /** The field reads as a command line or a key, not as search words: it is not sent. */
  notWords = $state(false);
  savingRegistry = $state(false);

  entry = $state.raw<RegistryEntry | null>(null);
  registryId = $state<string | null>(null);
  optionId = $state<string | null>(null);
  inputs = $state<Record<string, string>>({});
  name = $state('');
  form = $state<ServerForm>(emptyForm());
  place = $state<Place>(ALL);

  plan = $state.raw<McpPlan | null>(null);
  outcome = $state.raw<McpOutcome | null>(null);
  error = $state.raw<CommandError | null>(null);
  /** Edit: the server it replaces, and whether that one was removed already. */
  replaces = $state.raw<ToolRow | null>(null);
  removed = $state(false);
  /** What the plan on screen is for. Holds typed values: dropped with them. */
  request: McpAddRequest | null = null;
  readonly gate: Gate;
  #search = 0;

  constructor(private readonly ctx: AddContext) {
    this.gate = ctx.gate();
  }

  get option(): RegistryOption | null {
    return this.entry?.options.find((o) => o.id === this.optionId) ?? null;
  }

  /** The registry searches go to: the first that is on. */
  get registry(): McpRegistry | null {
    return this.registries?.find((r) => r.on) ?? null;
  }

  /** The field changed as it was typed: search words, until Enter or Search reads them. */
  type(text: string): void {
    this.query = text;
    this.notWords = false;
  }

  /** A paste into the field: one that reads as a server fills the form (whether it did; the field
   * then keeps what it had). */
  paste(text: string): boolean {
    const pasted = parsePaste(text);
    if (!pasted) return false;
    this.#fill(pasted.name, pasted.form);
    return true;
  }

  #fill(name: string, form: ServerForm): void {
    this.entry = null;
    this.optionId = null;
    this.inputs = {};
    if (!this.replaces) this.name = name;
    this.form = form;
    this.error = null;
    this.notWords = false;
    this.phase = 'form';
  }

  /** "By hand": the form, empty. */
  byHand(): void {
    this.#fill(this.replaces?.name ?? '', emptyForm());
  }

  /** Which registries are on, from the settings; contacts nothing. */
  async loadRegistries(): Promise<void> {
    const result = await this.ctx.port().registries();
    if (result.status === 'ok') {
      this.registries = result.data;
      this.registriesError = null;
    } else this.registriesError = result.error;
  }

  /** The dialog opened on the field: the list of the first registry that is on, without words. */
  async browse(): Promise<void> {
    if (this.phase !== 'find' || this.searching || this.page || this.query.trim() !== '') return;
    if (!this.registries) await this.loadRegistries();
    const registry = this.registry;
    this.allOff = registry === null && (this.registries?.length ?? 0) > 0;
    if (registry) await this.#ask(registry, '');
  }

  /** Search (a click, Enter in the field): a command or an address typed whole fills the form; search
   * words go in one request to the first registry that is on (with none on, the row says so); what
   * reads as a command line or a key is never sent. */
  async search(event: UserEvent): Promise<void> {
    const words = this.query.trim();
    if (!clicked(event) || this.searching || words === '') return;
    const typed = parsePaste(words, true);
    if (typed) return this.#fill(typed.name, typed.form);
    if (!searchWords(words)) {
      this.notWords = true;
      return;
    }
    this.notWords = false;
    if (!this.registries) await this.loadRegistries();
    const registry = this.registry;
    this.allOff = registry === null && (this.registries?.length ?? 0) > 0;
    if (registry) await this.#ask(registry, words);
  }

  async #ask(registry: McpRegistry, words: string): Promise<void> {
    const token = ++this.#search;
    this.searching = true;
    this.searchError = null;
    const result = await this.ctx.port().search(registry.id, words, null, false);
    if (token !== this.#search) return;
    this.searching = false;
    this.registryId = registry.id;
    if (result.status === 'ok') this.page = result.data;
    else this.searchError = result.error;
  }

  /** "Turn on" of the row that says every registry is off (a click): the first one is turned on, then
   * asked for what the field holds, or its list. */
  async turnOn(event: UserEvent): Promise<void> {
    const first = this.registries?.[0];
    if (!clicked(event) || !first || this.savingRegistry) return;
    if (!(await this.setRegistry(first.id, true, event))) return;
    if (this.query.trim() === '') await this.browse();
    else await this.search(event);
  }

  async #saveRegistries(call: () => Promise<Result<McpRegistry[]>>): Promise<boolean> {
    if (this.savingRegistry) return false;
    this.savingRegistry = true;
    const result = await call();
    this.savingRegistry = false;
    if (result.status === 'ok') {
      this.registries = result.data;
      this.registriesError = null;
      // What a registry now off answered goes; one that is on lists again.
      const shown = this.page?.registryId;
      if (shown !== undefined && !result.data.some((r) => r.id === shown && r.on)) this.page = null;
      this.allOff = this.allOff && this.registry === null;
      void this.browse();
      return true;
    }
    this.registriesError = result.error;
    return false;
  }

  /** A registry's switch in the Registries menu (a click). */
  setRegistry(id: string, on: boolean, event: UserEvent): Promise<boolean> {
    if (!clicked(event)) return Promise.resolve(false);
    return this.#saveRegistries(() => this.ctx.port().setRegistry(id, on));
  }

  /** The user's own registry (a click), on from its add until its switch is turned off. */
  addRegistry(name: string, url: string, event: UserEvent): Promise<boolean> {
    if (!clicked(event)) return Promise.resolve(false);
    return this.#saveRegistries(() => this.ctx.port().addRegistry(name, url));
  }

  removeRegistry(id: string, event: UserEvent): Promise<boolean> {
    if (!clicked(event)) return Promise.resolve(false);
    return this.#saveRegistries(() => this.ctx.port().removeRegistry(id));
  }

  /** The entries of the answer, without the deprecated ones. */
  get entries(): RegistryEntry[] {
    return (this.page?.entries ?? []).filter((e) => e.status === 'active');
  }

  /** A registry entry picked from the results: its form. */
  pick(entry: RegistryEntry): void {
    this.entry = entry;
    const option = firstOption(entry);
    this.optionId = option?.id ?? null;
    this.inputs = startingInputs(option);
    if (!this.replaces) this.name = entry.suggestedName;
    this.error = null;
    this.phase = 'form';
  }

  pickOption(id: string): void {
    const option = this.entry?.options.find((o) => o.id === id) ?? null;
    this.optionId = option?.id ?? null;
    this.inputs = startingInputs(option);
  }

  addRow(which: 'env' | 'headers'): void {
    this.form = { ...this.form, [which]: [...this.form[which], fieldRow()] };
  }

  setRow(which: 'env' | 'headers', id: number, patch: Partial<FieldRow>): void {
    const rows = this.form[which].map((r) =>
      r.id === id ? { ...r, ...patch, again: patch.value ? false : r.again } : r,
    );
    this.form = { ...this.form, [which]: rows };
  }

  removeRow(which: 'env' | 'headers', id: number): void {
    this.form = { ...this.form, [which]: this.form[which].filter((r) => r.id !== id) };
  }

  setArg(index: number, value: string): void {
    const args = [...this.form.args];
    args[index] = value;
    if (index === args.length - 1 && value !== '') args.push('');
    this.form = { ...this.form, args, again: { ...this.form.again, args: false } };
  }

  /** What would be added as the form is now. */
  build(): McpAddRequest | null {
    const name = this.name.trim();
    const scope = scopeOf(this.place);
    if (!this.entry || !this.registryId) return { kind: 'manual', name, scope, server: serverOf(this.form) };
    const option = this.option;
    if (!option) return null;
    return {
      kind: 'registry',
      name,
      scope,
      registryId: this.registryId,
      entry: this.entry.name,
      version: this.entry.version,
      option: option.id,
      inputs: inputsFor(option, this.inputs),
    };
  }

  /** "Review" (a click): exactly what would run, from the form as it is now. */
  async review(event: UserEvent): Promise<void> {
    if (!clicked(event) || this.phase !== 'form') return;
    const request = this.build();
    if (!request) return;
    this.phase = 'planning';
    this.error = null;
    const project = projectOf(this.place);
    const result = await this.ctx.port().plan(this.ctx.profileId, project, request);
    if (this.phase !== 'planning') return;
    if (result.status === 'ok') {
      this.request = request;
      this.plan = result.data;
      this.gate.show();
      this.phase = 'review';
      return;
    }
    this.error = result.error;
    this.phase = 'form';
    if (untrusted(result.error, project))
      this.ctx.askTrust(project, () => (this.phase === 'form' ? this.review(event) : Promise.resolve()));
  }

  /** "Back": the form again; what was shown no longer runs. */
  back(): void {
    if (this.phase !== 'review' && this.phase !== 'failed') return;
    this.request = null;
    this.plan = null;
    this.error = null;
    this.phase = 'form';
  }

  /** "Add" (a click once it settled): an Edit first removes the server it replaces. */
  async confirm(event: UserEvent, running: (on: boolean) => void): Promise<void> {
    const { plan, request } = this;
    if (this.phase !== 'review' || !this.gate.takes(event) || !plan || !request || plan.blocked) return;
    const project = projectOf(this.place);
    const share = request.scope === 'project';
    this.phase = 'running';
    this.error = null;
    running(true);
    // After "Trust this folder" the same plan runs.
    const again = () =>
      this.phase === 'review' && this.request === request ? this.confirm(event, running) : Promise.resolve();
    const replaces = this.replaces;
    if (replaces && !this.removed) {
      const gone = await this.#removeOld(replaces);
      if (gone.status === 'error') {
        running(false);
        this.error = gone.error;
        this.phase = 'review';
        const old = rowProject(replaces);
        if (untrusted(gone.error, old)) this.ctx.askTrust(old, again);
        return;
      }
      this.removed = true;
    }
    const result = await this.ctx.own((confirmed) =>
      this.ctx.port().add(this.ctx.profileId, project, request, share, confirmed),
    );
    running(false);
    if (result === null) this.phase = 'review';
    else if (result.status === 'error' && untrusted(result.error, project)) {
      // Nothing ran: the plan stays for the run after the trust dialog.
      this.error = result.error;
      this.phase = 'review';
      this.ctx.askTrust(project, again);
    } else {
      const ok = result.status === 'ok' && result.data.ok;
      // Whatever it said, nothing typed stays; a failed add of an Edit keeps it for Save.
      if (ok || !replaces) this.wipe(ok);
      if (result.status === 'ok') {
        this.outcome = result.data;
        this.phase = ok ? 'added' : 'failed';
      } else {
        this.error = result.error;
        this.phase = 'failed';
      }
    }
    // The page shows what is there: an Edit's server is gone already, whatever the add said.
    if (this.removed || result?.status === 'ok') await this.ctx.read();
  }

  async #removeOld(row: ToolRow): Promise<Result<null>> {
    const removal = { name: row.name, scope: cliScope(row), signOut: false };
    const project = rowProject(row);
    const plan = await this.ctx.port().removePlan(this.ctx.profileId, project, removal);
    if (plan.status === 'error') return plan;
    const done = await this.ctx.own((confirmed) =>
      this.ctx
        .port()
        .removeServer(this.ctx.profileId, project, removal, removal.scope === 'project', confirmed),
    );
    if (done === null) return refusal('ownSetup', 'not confirmed');
    if (done.status === 'error') return done;
    if (!done.data.ok && done.data.state !== 'notFound') return refusal(done.data.state, done.data.message);
    return { status: 'ok', data: null };
  }

  /** The server just added asks for a sign-in: a remote one without its own Authorization header. */
  get asksSignIn(): boolean {
    const plan = this.plan;
    return (
      this.phase === 'added' &&
      plan?.runs?.kind === 'url' &&
      !plan.fields.some((f) => f.name.toLowerCase() === 'authorization')
    );
  }

  /** The row of the server just added, for its "Sign in". */
  addedRow(): ToolRow | null {
    const name = this.name.trim();
    return this.ctx.rows().find((r) => r.group === 'server' && r.name === name) ?? null;
  }

  /** Every typed value gone: from the form, and from what was planned. */
  wipe(all = true): void {
    this.request = null;
    this.form = all ? emptyForm() : wiped(this.form);
    this.inputs = {};
  }
}

// ---------------------------------------------------------------------------------------
// Skill
// ---------------------------------------------------------------------------------------

export class SkillAdd {
  name = $state('');
  description = $state('');
  place = $state<Place>(ALL);
  busy = $state<'create' | 'folder' | null>(null);
  error = $state.raw<CommandError | null>(null);

  constructor(private readonly ctx: AddContext) {}

  /** "Create" (a click): the skill's SKILL.md, then the editor opens it. Whether it was made. */
  async create(event: UserEvent): Promise<boolean> {
    if (!clicked(event) || this.busy) return false;
    const project = projectOf(this.place);
    this.busy = 'create';
    this.error = null;
    const name = this.name.trim();
    const description = this.description.trim();
    const result = await this.ctx.own((confirmed) =>
      this.ctx.port().skillCreate(this.ctx.profileId, project, name, description, confirmed),
    );
    this.busy = null;
    if (result === null) return false;
    if (result.status === 'error') {
      this.error = result.error;
      return false;
    }
    this.ctx.took(result.data.view);
    this.ctx.openFile(result.data.file, project);
    return true;
  }

  /** "From a folder" (a click): the system's folder picker, then the copy. Whether one was made. */
  async fromFolder(event: UserEvent): Promise<boolean> {
    if (!clicked(event) || this.busy) return false;
    const project = projectOf(this.place);
    this.busy = 'folder';
    this.error = null;
    const result = await this.ctx.own((confirmed) =>
      this.ctx.port().skillImport(this.ctx.profileId, project, confirmed),
    );
    this.busy = null;
    if (result === null) return false;
    if (result.status === 'error') {
      this.error = result.error;
      return false;
    }
    if (!result.data) return false;
    this.ctx.took(result.data);
    return true;
  }
}

// ---------------------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------------------

/** What a plugin's or a marketplace's plan is for. */
export type PluginChange =
  | { kind: 'install'; entry: CatalogEntry }
  | { kind: 'marketplaceAdd'; source: string }
  | { kind: 'marketplaceUpdate'; name: string }
  | { kind: 'marketplaceRemove'; name: string };

export class PluginAdd {
  phase = $state<
    'idle' | 'loading' | 'list' | 'failed' | 'planning' | 'review' | 'running' | 'shown' | 'done'
  >('idle');
  lists = $state.raw<LibraryLists | null>(null);
  error = $state.raw<CommandError | null>(null);
  /** The marketplace the list shows; null: all. */
  marketplace = $state<string | null>(null);
  query = $state('');
  place = $state<Place>(ALL);
  /** "Add a marketplace": its source, as typed. */
  source = $state('');
  change = $state.raw<PluginChange | null>(null);
  preview = $state.raw<LibraryPreview | null>(null);
  outcome = $state.raw<LibraryOutcome | null>(null);
  action = $state.raw<LibraryAction | null>(null);
  readonly gate: Gate;

  constructor(private readonly ctx: AddContext) {
    this.gate = ctx.gate();
  }

  /** The lists, read when Plugin is chosen (that click), and again on "Try again". */
  async load(): Promise<void> {
    if (this.phase === 'loading') return;
    this.phase = 'loading';
    this.error = null;
    const result = await this.ctx.port().lists(this.ctx.profileId, null);
    if (this.phase !== 'loading') return;
    if (result.status === 'ok') {
      this.lists = result.data;
      if (this.marketplace && !result.data.marketplaces.some((m) => m.name === this.marketplace))
        this.marketplace = null;
      this.phase = 'list';
    } else {
      this.error = result.error;
      this.phase = 'failed';
    }
  }

  /** What the search shows. */
  get found(): CatalogEntry[] {
    return searchCatalog(this.lists?.available ?? [], this.query, this.marketplace);
  }

  #action(change: PluginChange): LibraryAction {
    switch (change.kind) {
      case 'install':
        return { kind: 'install', id: change.entry.pluginId, scope: scopeOf(this.place), acceptSha256: null };
      case 'marketplaceAdd':
        return { kind: 'marketplaceAdd', source: change.source };
      case 'marketplaceUpdate':
        return { kind: 'marketplaceUpdate', name: change.name };
      case 'marketplaceRemove':
        return { kind: 'marketplaceRemove', name: change.name };
    }
  }

  /** A plugin, or a marketplace's Update, Remove or Add: exactly what it would run (no process). */
  async plan(change: PluginChange): Promise<void> {
    if (this.phase === 'running' || this.phase === 'planning') return;
    const action = this.#action(change);
    this.change = change;
    this.action = action;
    this.phase = 'planning';
    this.error = null;
    const project = action.kind === 'install' ? projectOf(this.place) : null;
    const result = await this.ctx.port().preview(this.ctx.profileId, project, action);
    if (this.phase !== 'planning') return;
    if (result.status === 'ok') {
      this.preview = result.data;
      this.gate.show();
      this.phase = 'review';
      return;
    }
    this.error = result.error;
    this.phase = 'review';
    this.preview = null;
    if (untrusted(result.error, project))
      this.ctx.askTrust(project, () =>
        this.change === change && this.phase === 'review' ? this.plan(change) : Promise.resolve(),
      );
  }

  /** The install's place changed: its plan again. */
  replan(place: Place): Promise<void> {
    this.place = place;
    const change = this.change;
    if (!change || change.kind !== 'install' || (this.phase !== 'review' && this.phase !== 'shown'))
      return Promise.resolve();
    this.phase = 'list';
    return this.plan(change);
  }

  /** "Back": the list. */
  back(): void {
    if (this.phase === 'running') return;
    this.change = null;
    this.action = null;
    this.preview = null;
    this.outcome = null;
    this.error = null;
    this.phase = this.lists ? 'list' : 'idle';
  }

  /** The plan's button, or the declared command's (a click once it settled). */
  async confirm(event: UserEvent, running: (on: boolean) => void): Promise<void> {
    const action = this.action;
    const preview = this.preview;
    if (!action || !preview || preview.policyLocked || !this.gate.takes(event)) return;
    if (this.phase !== 'review' && this.phase !== 'shown') return;
    if (this.phase === 'shown') {
      const shown = this.outcome?.shownCommand;
      const accepted = action.kind === 'install' ? action.acceptSha256 : null;
      if (!shown || shown.truncated || accepted !== shown.sha256) return;
    }
    const project = action.kind === 'install' ? projectOf(this.place) : null;
    const share = action.kind === 'install' && action.scope === 'project';
    const asked = this.phase;
    this.phase = 'running';
    this.error = null;
    running(true);
    const result = await this.ctx.own((confirmed) =>
      this.ctx.port().run(this.ctx.profileId, project, action, share, confirmed),
    );
    running(false);
    if (result === null) {
      this.phase = asked;
      return;
    }
    if (result.status === 'error') {
      this.error = result.error;
      this.phase = asked;
      if (untrusted(result.error, project))
        this.ctx.askTrust(project, () =>
          this.action === action && this.phase === asked ? this.confirm(event, running) : Promise.resolve(),
        );
      return;
    }
    this.outcome = result.data;
    if (result.data.ok) {
      this.phase = 'done';
      await this.ctx.read();
      if (action.kind !== 'install') await this.load();
      return;
    }
    const shown = result.data.shownCommand;
    if (shown && action.kind === 'install') {
      const accept: LibraryAction = { ...action, acceptSha256: shown.sha256 };
      const next = await this.ctx.port().preview(this.ctx.profileId, project, accept);
      if (next.status === 'ok') {
        this.preview = next.data;
        this.action = accept;
        this.gate.show();
        this.phase = 'shown';
      } else {
        this.error = next.error;
        this.phase = 'review';
      }
      return;
    }
    this.phase = 'review';
  }

  /** "Add the official one". */
  official(): Promise<void> {
    return this.plan({ kind: 'marketplaceAdd', source: OFFICIAL_SOURCE });
  }
}

// ---------------------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------------------

export class HookAdd {
  event = $state('PreToolUse');
  matcher = $state('');
  command = $state('');
  place = $state<Place>(ALL);
  busy = $state(false);
  error = $state.raw<CommandError | null>(null);
  /** Edit: the hook it changes. */
  editing = $state.raw<ToolRow | null>(null);

  constructor(private readonly ctx: AddContext) {}

  draft(): HookDraft {
    const matcher = this.matcher.trim();
    return {
      event: this.event,
      matcher: matcher === '' ? null : matcher,
      command: this.command.trim(),
      projectId: projectOf(this.place),
    };
  }

  /** "Add" or "Save" (a click). Whether it was saved. */
  async save(event: UserEvent): Promise<boolean> {
    if (!clicked(event) || this.busy) return false;
    this.busy = true;
    this.error = null;
    const row = this.editing;
    const draft = this.draft();
    const result = await this.ctx.own((confirmed) =>
      this.ctx.port().hookSave(this.ctx.profileId, row?.id ?? null, row?.etag ?? null, draft, confirmed),
    );
    this.busy = false;
    if (result === null) return false;
    if (result.status === 'error') {
      this.error = result.error;
      return false;
    }
    this.ctx.took(result.data);
    return true;
  }
}

// ---------------------------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------------------------

export class AddFlow {
  segment = $state<Segment>('server');
  /** Something runs: the dialog does not close. */
  running = $state(false);
  /** Edit of a row: the segment is fixed. */
  editing = $state.raw<ToolRow | null>(null);
  /** Why an Edit could not be opened. */
  error = $state.raw<CommandError | null>(null);
  readonly server: ServerAdd;
  readonly skill: SkillAdd;
  readonly plugin: PluginAdd;
  readonly hook: HookAdd;

  constructor(private readonly ctx: AddContext) {
    this.server = new ServerAdd(ctx);
    this.skill = new SkillAdd(ctx);
    this.plugin = new PluginAdd(ctx);
    this.hook = new HookAdd(ctx);
  }

  /** The kind picked (a click): Plugin reads its lists. */
  pick(segment: Segment): void {
    if (this.editing || this.running) return;
    this.segment = segment;
    if (segment === 'plugin' && this.plugin.phase === 'idle') void this.plugin.load();
  }

  setRunning = (on: boolean): void => {
    this.running = on;
  };

  /** Edit of a server: the form with what is known of it; its name stays. */
  async editServer(row: ToolRow): Promise<boolean> {
    this.editing = row;
    this.segment = 'server';
    const result = await this.ctx.port().serverRead(this.ctx.profileId, row.id);
    if (result.status === 'error') {
      this.error = result.error;
      return true;
    }
    const s = this.server;
    s.replaces = row;
    s.name = row.name;
    const project = rowProject(row);
    s.place =
      project === null
        ? ALL
        : row.server === 'shared'
          ? { kind: 'shared', projectId: project }
          : { kind: 'project', projectId: project };
    s.form = formOf(result.data);
    s.phase = 'form';
    return true;
  }

  /** Edit of a command hook: its form. */
  async editHook(row: ToolRow): Promise<boolean> {
    this.editing = row;
    this.segment = 'hook';
    const result = await this.ctx.port().hookRead(this.ctx.profileId, row.id);
    if (result.status === 'error') {
      this.error = result.error;
      return true;
    }
    const h = this.hook;
    h.editing = row;
    h.event = result.data.event;
    h.matcher = result.data.matcher ?? '';
    h.command = result.data.command;
    h.place = result.data.projectId ? { kind: 'project', projectId: result.data.projectId } : ALL;
    return true;
  }

  /** The dialog goes: nothing typed stays. */
  close(wipe: boolean): void {
    if (wipe) {
      this.server.wipe();
      this.hook.command = '';
      this.skill.description = '';
    }
  }
}
