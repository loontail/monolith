// Settings, Tools as state: the rows of one account,
// their switches and menus, and one dialog at a time for a removal, a plugin's options or update, or a
// server's sign-in. Add is add.svelte.ts.
//
// The rules it keeps:
// - Opening reads files only. Every change takes the click's event and refuses one the browser did
//   not mark as the user's (`isTrusted`); a button that runs something takes a click only once it was
//   there to be read (`Gate`).
// - A switch moves at once, without a dialog; busy while it runs; a failure puts it back and the row
//   says why, with "Try again". Switches of one file go one after the other. A change of the user's
//   own setup asks first (`ownSetup`). A command of a project whose trust does not match (a switch,
//   Remove, Options, Update, Sign in, Add's plans) opens the trust dialog and goes on after it.
// - Every change answers with the rows read again: every etag the page holds is its file's.
// - What the user typed lives in a form only and is gone once it was handed over.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { clicked, Gate, READ_MS, type UserEvent } from '@monolith/design-system/gate';
import type { CommandError, FileProblem, ProfileId, ProjectId, Result, ShownFile } from '$lib/runtime/types';
import type { TerminalSize, TerminalSource } from '$lib/runtime/ports';
import { AddFlow, untrusted } from './add.svelte';
import { accountSettingsUrl, cliScope, rowProject } from './model';
import type {
  LibraryAction,
  LibraryOutcome,
  LibraryPreview,
  OptionsSaved,
  PluginOptions,
  SignInEvent,
  SignInTarget,
  ToolRow,
  ToolsPort,
  ToolsView,
} from './port';

export type { UserEvent };

/** What runs a call that may change the user's own setup (stores/ownSetup.svelte.ts). */
export interface OwnSetupRunner {
  run<T>(
    profileId: ProfileId | null,
    call: (confirmed: boolean) => Promise<Result<T>>,
  ): Promise<Result<T> | null>;
}

export interface ToolsDeps {
  port: () => ToolsPort;
  ownSetup: OwnSetupRunner;
  /** Opens a file where the editor shows it (Settings closes). */
  openFile: (file: ShownFile, projectId: ProjectId | null) => void;
  /** Opens a page of the web after its address was shown (the link dialog). */
  openLink: (url: string) => void;
  /** The trust dialog of a project; `resume` runs after "Trust this folder". */
  askTrust: (projectId: ProjectId, resume: () => Promise<unknown>) => void;
  /** A clock in ms (tests pass their own). */
  now?: () => number;
}

/** Why a row's last change failed, and what "Try again" sends. */
export interface RowFailure {
  error: CommandError;
  on: boolean;
}

/** The Remove question of a row. */
export class RemoveFlow {
  keepData = $state(false);
  busy = $state(false);
  error = $state.raw<CommandError | null>(null);
  constructor(readonly row: ToolRow) {}
}

/** A plugin's options. */
export class OptionsFlow {
  phase = $state<'loading' | 'form' | 'saving' | 'saved' | 'failed'>('loading');
  options = $state.raw<PluginOptions | null>(null);
  result = $state.raw<OptionsSaved | null>(null);
  error = $state.raw<CommandError | null>(null);
  /** What the user typed, by option; cleared as soon as it was handed over. */
  typed = $state<Record<string, string>>({});
  constructor(
    readonly row: ToolRow,
    readonly gate: Gate,
  ) {}
}

/** A plugin's update: its plan, then a command its marketplace declares, asked once more. */
export class UpdateFlow {
  phase = $state<'loading' | 'review' | 'running' | 'shown' | 'done' | 'failed'>('loading');
  preview = $state.raw<LibraryPreview | null>(null);
  outcome = $state.raw<LibraryOutcome | null>(null);
  error = $state.raw<CommandError | null>(null);
  action = $state.raw<LibraryAction>({ kind: 'marketplaceUpdate', name: '' });
  constructor(
    readonly row: ToolRow,
    readonly gate: Gate,
  ) {}
}

/** A server's sign-in: Claude Code's own `claude mcp login`. */
export class SignInFlow {
  phase = $state<'starting' | 'browser' | 'ended' | 'done' | 'failed'>('starting');
  console = $state.raw<TerminalSource | null>(null);
  exitCode = $state<number | null>(null);
  error = $state.raw<CommandError | null>(null);
  cancel: (() => void) | null = null;
  /** Which attempt runs: events of an earlier one change nothing. */
  attempt = 0;
  /** Told when an attempt's process ended. */
  exited: (() => void) | null = null;
  constructor(
    readonly row: ToolRow,
    readonly target: SignInTarget,
  ) {}
}

export class ToolsStore {
  /** The account whose tools are on screen. */
  profileId = $state<ProfileId | null>(null);
  view = $state.raw<ToolsView | null>(null);
  /** Why the last read failed. */
  error = $state.raw<CommandError | null>(null);
  reading = $state(false);
  /** Rows whose change runs. */
  readonly busy = new SvelteSet<string>();
  /** Why a row's last change failed. */
  readonly failed = new SvelteMap<string, RowFailure>();
  /** "Check" runs. */
  checking = $state(false);
  checkError = $state.raw<CommandError | null>(null);
  /** Why a file problem's Open or Show in folder did nothing, by its place. */
  readonly problemErrors = new SvelteMap<string, CommandError>();
  /** Plugins the CLI said have no options: their menus leave "Options" out. */
  readonly noOptions = new SvelteSet<string>();

  remove = $state.raw<RemoveFlow | null>(null);
  options = $state.raw<OptionsFlow | null>(null);
  update = $state.raw<UpdateFlow | null>(null);
  signIn = $state.raw<SignInFlow | null>(null);
  add = $state.raw<AddFlow | null>(null);

  readonly #deps: ToolsDeps;
  /** Counts reads: a late answer of an earlier one changes nothing. */
  #read = 0;
  /** The rows of the account the page showed when it closed. */
  #last: { profileId: ProfileId; view: ToolsView } | null = null;
  /** Another account asked for, whose rows are read while the ones on screen stay. */
  #next = $state<ProfileId | null>(null);
  #listening = false;

  /** Another account's rows are read while those of the account before still show. */
  get switching(): boolean {
    return this.#next !== null;
  }
  /** The last switch of each file that runs or waits, by the file. */
  readonly #files = new SvelteMap<string, Promise<void>>();

  constructor(deps: ToolsDeps) {
    this.#deps = deps;
  }

  get available(): boolean {
    return this.#deps.port().available;
  }

  get #port(): ToolsPort {
    return this.#deps.port();
  }

  gate(): Gate {
    return new Gate(READ_MS, this.#deps.now);
  }

  /** The rows of an account, read from files. */
  async open(profileId: ProfileId): Promise<void> {
    if (!this.#listening) {
      this.#listening = true;
      this.#port.onChanged((id) => {
        if (id === this.profileId) void this.read();
      });
    }
    if (this.profileId === profileId) this.#next = null;
    else {
      const last = this.#last?.profileId === profileId ? this.#last.view : null;
      if (last !== null || this.view === null) {
        this.#next = null;
        this.#reset();
        this.profileId = profileId;
        // The rows it showed last for this account, at once; the read below brings them up to date.
        this.view = last;
      } else {
        // The rows that show stay, and what is done to them is done to their account, until the
        // other account's are read: they take the page then, in one step.
        this.#next = profileId;
      }
    }
    await this.read();
  }

  /** Settings closed, or another section: nothing typed stays; the rows stay for the next look. */
  close(): void {
    this.#read += 1;
    if (this.profileId && this.view) this.#last = { profileId: this.profileId, view: this.view };
    this.profileId = null;
    this.#next = null;
    this.#reset();
  }

  #reset(): void {
    this.view = null;
    this.error = null;
    this.reading = false;
    this.busy.clear();
    this.#files.clear();
    this.failed.clear();
    this.checking = false;
    this.checkError = null;
    this.problemErrors.clear();
    this.remove = null;
    if (this.options) this.options.typed = {};
    this.options = null;
    this.update = null;
    this.closeSignIn();
    this.add?.close(true);
    this.add = null;
  }

  /** Forgets the rows the page showed last (between tests). */
  forget(): void {
    this.#last = null;
  }

  /** Reads the rows again (also "Try again" of a failed read). */
  async read(): Promise<void> {
    const next = this.#next;
    const profileId = next ?? this.profileId;
    if (!profileId) return;
    const token = ++this.#read;
    this.reading = true;
    const result = await this.#port.open(profileId);
    if (token !== this.#read) return;
    this.reading = false;
    if (next !== null) {
      // The account asked for takes the page: its rows, or why there are none.
      this.#next = null;
      this.#reset();
      this.profileId = next;
    }
    if (result.status === 'ok') {
      this.view = result.data;
      this.error = null;
    } else this.error = result.error;
  }

  /** Takes the rows a change answered with. */
  took(view: ToolsView): void {
    this.#read += 1;
    this.reading = false;
    this.view = view;
    this.error = null;
    // The account asked for meanwhile is read all the same.
    if (this.#next !== null) void this.read();
  }

  /** Runs a change on the account's own setup only once that was confirmed. */
  own<T>(call: (confirmed: boolean) => Promise<Result<T>>): Promise<Result<T> | null> {
    return this.#deps.ownSetup.run(this.profileId, call);
  }

  /** A row's switch (a click). Switches of one file go one after the other, each with the etag the
   * one before it answered with: Monolith's own change is no change under the next. */
  set(row: ToolRow, on: boolean, event: UserEvent): Promise<void> {
    const profileId = this.profileId;
    if (!clicked(event) || !profileId || this.busy.has(row.id) || row.locked || !row.switchable)
      return Promise.resolve();
    this.busy.add(row.id);
    this.failed.delete(row.id);
    const file = row.place ?? row.id;
    const before = this.#files.get(file);
    const run = () => this.#switch(profileId, row, on, event);
    const turn = before ? before.catch(() => undefined).then(run) : run();
    const done = turn.finally(() => {
      if (this.#files.get(file) === done) this.#files.delete(file);
    });
    this.#files.set(file, done);
    return done;
  }

  async #switch(profileId: ProfileId, clickedRow: ToolRow, on: boolean, event: UserEvent): Promise<void> {
    // The row as the last answer has it: its etag is its file's now.
    const row = this.view?.rows.find((r) => r.id === clickedRow.id) ?? clickedRow;
    const result =
      this.profileId !== profileId
        ? null
        : await this.own((confirmed) => this.#port.set(profileId, row.id, on, row.etag, confirmed));
    this.busy.delete(row.id);
    if (this.profileId !== profileId || result === null) return;
    if (result.status === 'ok') return this.took(result.data);
    if (this.#trust(rowProject(row), result.error, () => this.set(row, on, event))) return;
    this.failed.set(row.id, { error: result.error, on });
    // The file may have changed or the row gone: what is shown is what is there.
    if (['settingsChanged', 'unknownRow', 'notFound'].includes(result.error.code ?? '')) await this.read();
  }

  /** A project's command refused because its folder's trust does not match: the trust dialog
   * opens, and `resume` runs after "Trust this folder". Whether it was that refusal. */
  #trust(project: ProjectId | null, error: CommandError, resume: () => Promise<unknown>): boolean {
    if (!untrusted(error, project)) return false;
    this.#deps.askTrust(project, resume);
    return true;
  }

  /** "Try again" of a row whose change failed. */
  retry(row: ToolRow, event: UserEvent): Promise<void> {
    const failed = this.failed.get(row.id);
    if (!failed) return Promise.resolve();
    const now = this.view?.rows.find((r) => r.id === row.id) ?? row;
    return this.set(now, failed.on, event);
  }

  /** "Check" (a click): Claude Code starts once without a message and says its servers. */
  async check(event: UserEvent): Promise<void> {
    const profileId = this.profileId;
    if (!clicked(event) || !profileId || this.checking) return;
    this.checking = true;
    this.checkError = null;
    const result = await this.#port.probe(profileId, null);
    if (this.profileId !== profileId) return;
    this.checking = false;
    if (result.status === 'error') this.checkError = result.error;
    await this.read();
  }

  /** Edit of a skill, or a hook that is edited in its file (a click). */
  async openRowFile(row: ToolRow, event: UserEvent): Promise<void> {
    const profileId = this.profileId;
    if (!clicked(event) || !profileId) return;
    this.failed.delete(row.id);
    const result = await this.#port.openFile(profileId, row.id);
    if (result.status === 'ok') {
      if (result.data) this.#deps.openFile(result.data, rowProject(row));
    } else this.failed.set(row.id, { error: result.error, on: row.on });
  }

  /** "Open" or "Show in folder" of a file that cannot be read (a click). */
  async showProblem(problem: FileProblem, event: UserEvent): Promise<void> {
    const profileId = this.profileId;
    if (!clicked(event) || !profileId) return;
    const key = problemKey(problem);
    this.problemErrors.delete(key);
    const result = await this.#port.showFile(profileId, problem.file);
    if (result.status === 'error') this.problemErrors.set(key, result.error);
    else if (result.data) {
      const project = 'projectId' in problem.file ? problem.file.projectId : null;
      this.#deps.openFile(result.data, project);
    }
  }

  /** "Open account settings" (a click): the account website's page, through the link dialog. */
  accountSettings(row: ToolRow, event: UserEvent): void {
    if (clicked(event)) this.#deps.openLink(accountSettingsUrl(row));
  }

  // -- Remove -------------------------------------------------------------------------------

  startRemove(row: ToolRow): void {
    if (this.remove?.busy) return;
    this.remove = new RemoveFlow(row);
  }

  closeRemove(): void {
    if (!this.remove?.busy) this.remove = null;
  }

  /** "Remove" in the question (a click after it settled). */
  async confirmRemove(event: UserEvent): Promise<void> {
    const flow = this.remove;
    const profileId = this.profileId;
    if (!clicked(event) || !flow || flow.busy || !profileId) return;
    flow.busy = true;
    flow.error = null;
    const result = await this.#removeRow(profileId, flow);
    flow.busy = false;
    if (result === null) return;
    if (result.status === 'error') {
      flow.error = result.error;
      this.#trust(rowProject(flow.row), result.error, () =>
        this.remove === flow ? this.confirmRemove(event) : Promise.resolve(),
      );
      return;
    }
    this.remove = null;
    if (result.data) this.took(result.data);
    else await this.read();
  }

  /** What Remove of a row runs: a server's or a plugin's plan, or the core's removal. */
  async #removeRow(profileId: ProfileId, flow: RemoveFlow): Promise<Result<ToolsView | null> | null> {
    const row = flow.row;
    const project = rowProject(row);
    const scope = cliScope(row);
    if (row.group === 'server') {
      const removal = { name: row.name, scope, signOut: false };
      const plan = await this.#port.removePlan(profileId, project, removal);
      if (plan.status === 'error') return plan;
      const done = await this.own((confirmed) =>
        this.#port.removeServer(profileId, project, removal, scope === 'project', confirmed),
      );
      if (done === null || done.status === 'error') return done;
      if (!done.data.ok && done.data.state !== 'notFound')
        return {
          status: 'error',
          error: { kind: 'refused', code: done.data.state, message: done.data.message },
        };
      return { status: 'ok', data: null };
    }
    if (row.group === 'plugin' && row.pluginId) {
      const action: LibraryAction = { kind: 'uninstall', id: row.pluginId, scope, keepData: flow.keepData };
      const done = await this.own((confirmed) =>
        this.#port.run(profileId, project, action, false, confirmed),
      );
      if (done === null || done.status === 'error') return done;
      if (!done.data.ok)
        return {
          status: 'error',
          error: { kind: 'refused', code: done.data.failureCode, message: done.data.message },
        };
      return { status: 'ok', data: null };
    }
    return this.own((confirmed) => this.#port.remove(profileId, row.id, row.etag, confirmed));
  }

  // -- A plugin's options -------------------------------------------------------------------

  /** "Options" of a plugin (a click: the CLI is asked for them). */
  async openOptions(row: ToolRow, event: UserEvent): Promise<void> {
    const profileId = this.profileId;
    if (!clicked(event) || !profileId || !row.pluginId || this.options?.phase === 'saving') return;
    const flow = new OptionsFlow(row, this.gate());
    this.options = flow;
    const result = await this.#port.options(profileId, rowProject(row), row.pluginId);
    if (this.options !== flow) return;
    if (result.status === 'ok') {
      flow.options = result.data;
      if (result.data.options.length === 0) this.noOptions.add(row.pluginId);
      flow.gate.show();
      flow.phase = 'form';
    } else {
      flow.error = result.error;
      flow.phase = 'failed';
      this.#trust(rowProject(row), result.error, () => this.#reopen(flow, event));
    }
  }

  /** The options of the same plugin again (after the trust dialog), while their dialog is open. */
  #reopen(flow: OptionsFlow, event: UserEvent): Promise<void> {
    return this.options === flow ? this.openOptions(flow.row, event) : Promise.resolve();
  }

  closeOptions(): void {
    if (this.options?.phase === 'saving') return;
    if (this.options) this.options.typed = {};
    this.options = null;
  }

  /** "Save" of the options form (a click). */
  async saveOptions(values: Record<string, string>, event: UserEvent): Promise<void> {
    const flow = this.options;
    const profileId = this.profileId;
    if (!flow || !profileId || !flow.row.pluginId || Object.keys(values).length === 0) return;
    if (flow.phase !== 'form' || !flow.gate.takes(event)) return;
    flow.phase = 'saving';
    const id = flow.row.pluginId;
    const result = await this.own((confirmed) =>
      this.#port.saveOptions(profileId, rowProject(flow.row), id, values, confirmed),
    );
    // Whatever it said, nothing typed stays in memory.
    flow.typed = {};
    if (result === null) {
      flow.phase = 'form';
      return;
    }
    if (result.status !== 'ok') {
      flow.error = result.error;
      flow.phase = 'failed';
      // What was typed is gone: after the trust dialog the form opens again to be filled.
      this.#trust(rowProject(flow.row), result.error, () => this.#reopen(flow, event));
      return;
    }
    flow.result = result.data;
    flow.phase = result.data.ok ? 'saved' : 'failed';
  }

  // -- A plugin's update --------------------------------------------------------------------

  /** "Update" of a plugin: exactly what it would run (no process). */
  async startUpdate(row: ToolRow): Promise<void> {
    const profileId = this.profileId;
    if (!profileId || !row.pluginId || this.update?.phase === 'running') return;
    const flow = new UpdateFlow(row, this.gate());
    flow.action = { kind: 'update', id: row.pluginId, scope: cliScope(row), acceptSha256: null };
    this.update = flow;
    const result = await this.#port.preview(profileId, rowProject(row), flow.action);
    if (this.update !== flow) return;
    if (result.status === 'ok') {
      flow.preview = result.data;
      flow.gate.show();
      flow.phase = 'review';
    } else {
      flow.error = result.error;
      flow.phase = 'failed';
      this.#trust(rowProject(row), result.error, () =>
        this.update === flow ? this.startUpdate(row) : Promise.resolve(),
      );
    }
  }

  closeUpdate(): void {
    // A running command is never cut short (it may be renewing the account's sign-in).
    if (this.update && this.update.phase !== 'running') this.update = null;
  }

  /** "Update", or the declared command's own button (a click once it settled). */
  async confirmUpdate(event: UserEvent): Promise<void> {
    const flow = this.update;
    const profileId = this.profileId;
    if (!flow || !profileId || (flow.phase !== 'review' && flow.phase !== 'shown') || !flow.gate.takes(event))
      return;
    if (!flow.preview || flow.preview.policyLocked) return;
    if (flow.phase === 'shown') {
      const shown = flow.outcome?.shownCommand;
      if (
        !shown ||
        shown.truncated ||
        flow.action.kind !== 'update' ||
        flow.action.acceptSha256 !== shown.sha256
      )
        return;
    }
    const asked = flow.phase;
    flow.phase = 'running';
    flow.error = null;
    const project = rowProject(flow.row);
    const action = flow.action;
    const result = await this.own((confirmed) =>
      this.#port.run(profileId, project, action, false, confirmed),
    );
    if (result === null) {
      flow.phase = asked;
      return;
    }
    if (result.status !== 'ok') {
      flow.error = result.error;
      flow.phase = 'failed';
      // Nothing ran: after "Trust this folder" the same command runs.
      this.#trust(project, result.error, () => {
        if (this.update !== flow || flow.phase !== 'failed' || flow.action !== action)
          return Promise.resolve();
        flow.phase = asked;
        return this.confirmUpdate(event);
      });
      return;
    }
    flow.outcome = result.data;
    if (result.data.ok) {
      flow.phase = 'done';
      await this.read();
      return;
    }
    const shown = result.data.shownCommand;
    if (shown && action.kind === 'update') {
      // The next click accepts exactly what is shown now, and the dialog shows what that runs.
      const accept: LibraryAction = { ...action, acceptSha256: shown.sha256 };
      const next = await this.#port.preview(profileId, project, accept);
      if (next.status === 'ok') {
        flow.preview = next.data;
        flow.action = accept;
        flow.gate.show();
        flow.phase = 'shown';
      } else {
        flow.error = next.error;
        flow.phase = 'failed';
      }
    } else flow.phase = 'failed';
  }

  // -- A server's sign-in -------------------------------------------------------------------

  /** "Sign in" of a server (a click): `claude mcp login <server>`; the CLI opens the browser. */
  async startSignIn(row: ToolRow, event: UserEvent): Promise<void> {
    const profileId = this.profileId;
    if (!clicked(event) || !profileId) return;
    this.closeSignIn();
    const flow = new SignInFlow(row, { server: row.name, scope: cliScope(row), projectId: rowProject(row) });
    this.signIn = flow;
    await this.#signIn(profileId, flow);
  }

  async #signIn(profileId: ProfileId, flow: SignInFlow): Promise<void> {
    const attempt = ++flow.attempt;
    flow.phase = 'starting';
    flow.error = null;
    flow.exitCode = null;
    const result = await this.own((confirmed) =>
      this.#port.signIn(profileId, flow.target, confirmed, (e) => {
        if (e.type === 'exited') flow.exited?.();
        if (attempt === flow.attempt) this.onSignInEvent(flow, e);
      }),
    );
    if (attempt !== flow.attempt) return;
    if (result === null) {
      if (this.signIn === flow) this.signIn = null;
      return;
    }
    if (result.status === 'error') {
      flow.error = result.error;
      flow.phase = 'failed';
      this.#trust(flow.target.projectId, result.error, () =>
        this.signIn === flow && flow.phase === 'failed' ? this.#signIn(profileId, flow) : Promise.resolve(),
      );
      return;
    }
    flow.cancel = result.data.cancel;
    if (this.signIn !== flow) flow.cancel();
    else if (flow.phase === 'starting') flow.phase = 'browser';
  }

  /** "Sign in" again after a failure (a click). */
  async retrySignIn(event: UserEvent): Promise<void> {
    const flow = this.signIn;
    const profileId = this.profileId;
    if (!clicked(event) || !flow || !profileId || flow.phase !== 'failed') return;
    await this.#signIn(profileId, flow);
  }

  /** "In a console" (a click): the browser sign-in ends, and the same command runs in a console. */
  async signInConsole(event: UserEvent, size: TerminalSize): Promise<void> {
    const flow = this.signIn;
    const profileId = this.profileId;
    if (!clicked(event) || !flow || !profileId) return;
    if (flow.phase !== 'browser' && flow.phase !== 'failed') return;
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
    flow.error = null;
    flow.phase = 'browser';
    const result = await this.own((confirmed) =>
      this.#port.signInConsole(profileId, flow.target, confirmed, size),
    );
    if (result === null) return;
    if (result.status === 'ok') flow.console = result.data;
    else {
      flow.error = result.error;
      flow.phase = 'failed';
    }
  }

  onSignInEvent(flow: SignInFlow, event: SignInEvent): void {
    if (event.type === 'exited') {
      flow.exitCode = event.exitCode;
      flow.phase = event.exitCode === 0 ? 'ended' : 'failed';
      if (event.exitCode === 0) void this.read();
    } else flow.phase = 'done';
  }

  closeSignIn(): void {
    const flow = this.signIn;
    if (!flow) return;
    if (flow.phase === 'starting' || flow.phase === 'browser') flow.cancel?.();
    flow.console?.close();
    this.signIn = null;
  }

  // -- Add and Edit -------------------------------------------------------------------------

  /** "Add" (a click): the dialog, on its first kind or `segment`. */
  startAdd(): void {
    const profileId = this.profileId;
    if (!profileId || this.add?.running) return;
    this.add?.close(true);
    this.add = new AddFlow(this.#addContext(profileId));
  }

  /** Edit of a server or a hook: the Add dialog with what is known of it. */
  async edit(row: ToolRow, event: UserEvent): Promise<void> {
    const profileId = this.profileId;
    if (!clicked(event) || !profileId || this.add?.running) return;
    if (row.group === 'skill') return this.openRowFile(row, event);
    if (row.group === 'hook' && !row.hook?.editable) return this.openRowFile(row, event);
    this.add?.close(true);
    const flow = new AddFlow(this.#addContext(profileId));
    this.add = flow;
    const opened = row.group === 'server' ? await flow.editServer(row) : await flow.editHook(row);
    if (!opened && this.add === flow) this.add = null;
  }

  closeAdd(): void {
    if (this.add && !this.add.running) {
      this.add.close(true);
      this.add = null;
    }
  }

  #addContext(profileId: ProfileId) {
    return {
      profileId,
      port: () => this.#port,
      own: <T>(call: (confirmed: boolean) => Promise<Result<T>>) => this.own(call),
      gate: () => this.gate(),
      took: (view: ToolsView) => {
        if (this.profileId === profileId) this.took(view);
      },
      read: () => this.read(),
      openFile: (file: ShownFile, projectId: ProjectId | null) => this.#deps.openFile(file, projectId),
      askTrust: (projectId: ProjectId, resume: () => Promise<unknown>) =>
        this.#deps.askTrust(projectId, resume),
      signIn: (row: ToolRow, event: UserEvent) => this.startSignIn(row, event),
      rows: () => this.view?.rows ?? [],
    };
  }
}

/** A problem's key, by its file. */
export function problemKey(problem: Pick<FileProblem, 'file'>): string {
  const f = problem.file;
  return `${f.kind}:${'projectId' in f ? f.projectId : 'index' in f ? f.index : ''}`;
}
