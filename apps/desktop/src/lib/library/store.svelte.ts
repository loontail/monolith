// The library of one account at a time (W4-06; docs/design/extensions.md "Library"): what the
// view opened, the CLI's lists, and one dialog for a change.
//
// The rules the store keeps (D5, C4, C12):
// - Opening reads files only. Every call that runs the CLI takes the click's event and
//   refuses one the browser did not mark as the user's (`isTrusted`).
// - A change is a dialog: it shows exactly what will run (`review`), asks once more on the
//   adopted default login (`ownSetup`, before every run), and a command a marketplace
//   declares is shown (`shown`) and runs only on its own click, with the hash that was shown.
// - Each of those buttons takes a click only once it was there to be read (`gate`): the second
//   half of a double-click never answers the next question.
// - Option values live in the form only: they are cleared after the call, whatever it said.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { CommandError, ProfileId, ProjectId, Result } from '$lib/runtime/types';
import { Gate, READ_MS } from '$lib/gate.svelte';
import { ActionFlow, clicked, OptionsFlow, type UserEvent } from './flows.svelte';
import { McpLibrary } from './mcp.svelte';
import { mcpPort, type McpPort } from './mcpPort';
import { applyOutcome, outsideChanges, ownIds, type Change, type LibraryTab } from './model';
import type {
  LibraryAction,
  LibraryLists,
  LibraryOpen,
  LibraryPort,
  LibraryReloadView,
  McpListView,
  McpProbeView,
} from './port';

interface Snapshot {
  lists: LibraryLists;
  /** A chat of the account ran when the lists were read. */
  chatRan: boolean;
}

export interface LibraryDeps {
  port: () => LibraryPort;
  /** A chat of the account runs now. */
  chatRuns: (profileId: ProfileId) => boolean;
  /** MCP servers and registries (W4-07); the app's port unless a test passes its own. */
  mcp?: () => McpPort;
  /** A clock in ms (tests pass their own). */
  now?: () => number;
}

export class LibraryStore {
  /** The account whose library is on screen (Settings › Accounts › <account> › Extensions). */
  profileId = $state<ProfileId | null>(null);
  projectId = $state<ProjectId | null>(null);
  tab = $state<LibraryTab>('library');
  query = $state('');
  showDeprecated = $state(false);

  opened = $state.raw<LibraryOpen | null>(null);
  openError = $state.raw<CommandError | null>(null);
  lists = $state.raw<LibraryLists | null>(null);
  listsError = $state.raw<CommandError | null>(null);
  listing = $state(false);
  /** A change was made here since the lists were read. */
  stale = $state(false);
  /** Changed by something else since the last lists, and whether a chat ran meanwhile. */
  readonly changes = new SvelteMap<string, Change>();
  changedDuringChat = $state(false);

  flow = $state.raw<ActionFlow | null>(null);
  options = $state.raw<OptionsFlow | null>(null);
  reloaded = $state.raw<LibraryReloadView | null>(null);
  reloading = $state(false);

  mcpText = $state.raw<McpListView | null>(null);
  probe = $state.raw<McpProbeView | null>(null);
  mcpBusy = $state<'list' | 'probe' | null>(null);
  mcpError = $state.raw<CommandError | null>(null);

  /** MCP servers and registries (W4-07). */
  readonly mcp: McpLibrary;

  readonly #deps: LibraryDeps;
  // Not shown, so not reactive.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #snapshots = new Map<string, Snapshot>();
  readonly #own = new SvelteSet<string>();
  /** Counts opens, so a late answer of an earlier one changes nothing. */
  #open = 0;

  constructor(deps: LibraryDeps) {
    this.#deps = deps;
    this.mcp = new McpLibrary({
      port: deps.mcp ?? mcpPort,
      at: () => ({
        profileId: this.profileId,
        projectId: this.projectId,
        ownSetup: this.opened?.ownSetup ?? true,
      }),
      now: deps.now,
    });
  }

  #gate(): Gate {
    return new Gate(READ_MS, this.#deps.now);
  }

  get available(): boolean {
    return this.#deps.port().available;
  }

  get #key(): string {
    return `${this.profileId ?? ''}\n${this.projectId ?? ''}`;
  }

  /** Shows an account's library. Reads files only: no process starts, nothing is fetched. */
  async show(profileId: ProfileId, projectId: ProjectId | null = null, tab?: LibraryTab): Promise<void> {
    const same = this.profileId === profileId && this.projectId === projectId;
    this.profileId = profileId;
    this.projectId = projectId;
    if (tab) this.tab = tab;
    if (!same) {
      this.#reset();
      this.lists = this.#snapshots.get(this.#key)?.lists ?? null;
    }
    const open = ++this.#open;
    const result = await this.#deps.port().open(profileId, projectId);
    if (open !== this.#open) return;
    if (result.status === 'ok') {
      this.opened = result.data;
      this.openError = null;
      // Only once V2 showed that the lists stay offline (`LISTS_OFFLINE_VERIFIED`).
      if (result.data.listsOnOpen && !this.lists) await this.#readLists();
    } else this.openError = result.error;
  }

  /** Leaves the library: what it read of the CLI's text is dropped. */
  close(): void {
    this.#open += 1;
    this.profileId = null;
    this.#reset();
  }

  #reset(): void {
    this.opened = null;
    this.openError = null;
    this.lists = null;
    this.listsError = null;
    this.stale = false;
    this.changes.clear();
    this.changedDuringChat = false;
    this.flow = null;
    if (this.options) this.options.typed = {};
    this.options = null;
    this.reloaded = null;
    this.mcpText = null;
    this.probe = null;
    this.mcpError = null;
    this.query = '';
    this.mcp.reset();
  }

  /** "Load" and "Refresh" (a click): the CLI's lists, read one after the other. */
  async load(event: UserEvent): Promise<void> {
    if (clicked(event)) await this.#readLists();
  }

  async #readLists(): Promise<void> {
    const profileId = this.profileId;
    if (!profileId || this.listing) return;
    const projectId = this.projectId;
    const key = this.#key;
    const open = this.#open;
    this.listing = true;
    const result = await this.#deps.port().lists(profileId, projectId);
    this.listing = false;
    if (open !== this.#open) return;
    if (result.status !== 'ok') {
      this.listsError = result.error;
      return;
    }
    this.listsError = null;
    this.changes.clear();
    this.changedDuringChat = false;
    const chatRan = this.#deps.chatRuns(profileId);
    const before = this.#snapshots.get(key);
    if (before) {
      for (const [id, change] of outsideChanges(before.lists, result.data, this.#own))
        this.changes.set(id, change);
      this.changedDuringChat = this.changes.size > 0 && (before.chatRan || chatRan);
    }
    // A part that failed is not a snapshot: its rows did not go away.
    if (result.data.problems.length === 0) {
      this.#snapshots.set(key, { lists: result.data, chatRan });
      this.#own.clear();
    }
    this.lists = result.data;
    this.stale = false;
  }

  /** Opens the dialog of a change: exactly what it would run (no process). */
  async plan(action: LibraryAction, projectId: ProjectId | null = this.projectId): Promise<void> {
    const profileId = this.profileId;
    // One change at a time: a running one is never replaced.
    if (!profileId || this.flow?.phase === 'running') return;
    const flow = new ActionFlow(action, projectId, this.#gate());
    this.flow = flow;
    this.reloaded = null;
    const result = await this.#deps.port().preview(profileId, projectId, action);
    if (this.flow !== flow) return;
    if (result.status === 'ok') {
      flow.preview = result.data;
      flow.gate.show();
      flow.phase = 'review';
    } else {
      flow.error = result.error;
      flow.phase = 'failed';
    }
  }

  /**
   * The scope or an option picked in the review: the command changes, so it is previewed again
   * in place. Until that answer nothing can run, so what is shown is always what would run.
   */
  async replan(action: LibraryAction, projectId: ProjectId | null): Promise<void> {
    const flow = this.flow;
    const profileId = this.profileId;
    if (!profileId || !flow || flow.phase !== 'review' || flow.planning) return;
    flow.planning = true;
    const result = await this.#deps.port().preview(profileId, projectId, action);
    flow.planning = false;
    if (this.flow !== flow || flow.phase !== 'review') return;
    if (result.status === 'ok') {
      flow.action = action;
      flow.projectId = projectId;
      flow.preview = result.data;
      flow.share = false;
      flow.error = null;
      flow.gate.show();
    } else {
      flow.error = result.error;
      flow.phase = 'failed';
    }
  }

  cancelFlow(): void {
    // A running command is never cut short (it may be refreshing the account's login).
    if (this.flow && this.flow.phase !== 'running') this.flow = null;
  }

  /**
   * The button of the review or of the shown command (a click). On the adopted default login
   * it only leads to the extra question; anywhere else it runs.
   */
  async confirm(event: UserEvent): Promise<void> {
    const flow = this.flow;
    if (!flow || (flow.phase !== 'review' && flow.phase !== 'shown') || !flow.gate.takes(event)) return;
    if (!flow.preview || flow.preview.policyLocked || flow.planning) return;
    if (flow.phase === 'shown') {
      const shown = flow.outcome?.shownCommand;
      if (!shown || shown.truncated || flow.action.kind !== 'install') return;
      if (flow.action.acceptSha256 !== shown.sha256) return;
    }
    if (flow.preview.ownSetup) {
      flow.gate.show();
      flow.phase = 'ownSetup';
    } else await this.#run(flow, false);
  }

  /** "This changes your own Claude Code setup outside Monolith": yes (a second click). */
  async confirmOwnSetup(event: UserEvent): Promise<void> {
    const flow = this.flow;
    if (flow?.phase !== 'ownSetup' || !flow.gate.takes(event)) return;
    await this.#run(flow, true);
  }

  async #run(flow: ActionFlow, ownSetupConfirmed: boolean): Promise<void> {
    const profileId = this.profileId;
    if (!profileId) return;
    flow.phase = 'running';
    flow.error = null;
    const { action, projectId, share } = flow;
    const result = await this.#deps.port().run(profileId, projectId, action, share, ownSetupConfirmed);
    if (result.status !== 'ok') {
      flow.error = result.error;
      flow.phase = 'failed';
      return;
    }
    const outcome = result.data;
    flow.outcome = outcome;
    if (outcome.ok) {
      for (const id of ownIds(action, outcome)) this.#own.add(id);
      if (this.profileId === profileId && this.lists) {
        this.lists = applyOutcome(this.lists, action, outcome);
        this.stale = true;
      }
      if (action.kind === 'marketplaceAdd' && this.opened?.officialOffer && this.profileId === profileId)
        void this.show(profileId, this.projectId);
      flow.phase = 'done';
      // After a change the same holds: until V2 the rows are patched and Refresh asks again.
      if (this.opened?.listsOnOpen && this.profileId === profileId) void this.#readLists();
    } else if (outcome.shownCommand && action.kind === 'install') {
      // The next click accepts exactly what is shown now (an earlier hash is gone), and the
      // dialog shows the command line that click runs.
      const accept = { ...action, acceptSha256: outcome.shownCommand.sha256 };
      const next = await this.#deps.port().preview(profileId, projectId, accept);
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

  /** "Not now" on the official marketplace's offer. */
  async dismissOfficial(): Promise<void> {
    const profileId = this.profileId;
    if (!profileId) return;
    const result = await this.#deps.port().dismissOfficial(profileId);
    if (result.status === 'ok' && this.opened && this.profileId === profileId)
      this.opened = { ...this.opened, officialOffer: false };
  }

  /** "Reload in open chats of this account" (a click). */
  async reloadChats(event: UserEvent): Promise<void> {
    const profileId = this.profileId;
    if (!clicked(event) || !profileId || this.reloading) return;
    this.reloading = true;
    const result = await this.#deps.port().reloadChats(profileId);
    this.reloading = false;
    if (result.status === 'ok') this.reloaded = result.data;
    else if (this.flow) this.flow.error = result.error;
  }

  /** Opens a plugin's options (a click: the CLI is asked for them). */
  async openOptions(id: string, projectId: ProjectId | null, event: UserEvent): Promise<void> {
    const profileId = this.profileId;
    if (!clicked(event) || !profileId || this.options?.phase === 'saving') return;
    const flow = new OptionsFlow(id, projectId, this.#gate());
    this.options = flow;
    const result = await this.#deps.port().options(profileId, projectId, id);
    if (this.options !== flow) return;
    if (result.status === 'ok') {
      flow.options = result.data;
      flow.gate.show();
      flow.phase = 'form';
    } else {
      flow.error = result.error;
      flow.phase = 'failed';
    }
  }

  closeOptions(): void {
    if (this.options?.phase === 'saving') return;
    if (this.options) this.options.typed = {};
    this.options = null;
  }

  /** Save in the form (a click); the adopted default login is asked once more first. */
  async saveOptions(values: Record<string, string>, event: UserEvent): Promise<void> {
    const flow = this.options;
    const profileId = this.profileId;
    if (!flow || !profileId || Object.keys(values).length === 0) return;
    if ((flow.phase !== 'form' && flow.phase !== 'ownSetup') || !flow.gate.takes(event)) return;
    const own = this.opened?.ownSetup ?? true;
    if (own && flow.phase === 'form') {
      flow.gate.show();
      flow.phase = 'ownSetup';
      return;
    }
    flow.phase = 'saving';
    const result = await this.#deps.port().saveOptions(profileId, flow.projectId, flow.id, values, own);
    // Whatever it said, nothing typed stays in memory.
    flow.typed = {};
    if (result.status !== 'ok') {
      flow.error = result.error;
      flow.phase = 'failed';
      return;
    }
    flow.result = result.data;
    flow.phase = result.data.ok ? 'saved' : 'failed';
    if (result.data.ok) this.stale = true;
  }

  async #mcp<T>(
    what: 'list' | 'probe',
    event: UserEvent,
    ask: (profileId: ProfileId, projectId: ProjectId | null) => Promise<Result<T>>,
    keep: (data: T) => void,
  ): Promise<void> {
    const profileId = this.profileId;
    if (!clicked(event) || !profileId || this.mcpBusy) return;
    const open = this.#open;
    this.mcpBusy = what;
    this.mcpError = null;
    const result = await ask(profileId, this.projectId);
    this.mcpBusy = null;
    if (open !== this.#open) return;
    if (result.status === 'ok') keep(result.data);
    else this.mcpError = result.error;
  }

  /** "Show claude mcp list" (a click): the CLI's own text, kept only while the view is open. */
  mcpList(event: UserEvent): Promise<void> {
    return this.#mcp(
      'list',
      event,
      (p, project) => this.#deps.port().mcpList(p, project),
      (data) => (this.mcpText = data),
    );
  }

  /** "Check now" (a click): starts Claude Code without a message and asks for its servers. */
  mcpProbe(event: UserEvent): Promise<void> {
    return this.#mcp(
      'probe',
      event,
      (p, project) => this.#deps.port().mcpProbe(p, project),
      (data) => (this.probe = data),
    );
  }
}
