// The permission rules of an account: Settings, Permissions reads them
// when it opens or its account changes, and takes one out or puts it back on a click, the user's own
// (a trusted event). They come from files, so no chat has to run. What was removed is remembered here as
// the core's name for it: the page cannot put in a rule that was not there. The clicks on the rules of
// one file go one after another, each with what the one before left of the file.

import { clicked, type UserEvent } from '@monolith/design-system/gate';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { CommandError, FileProblem, ProfileId, SettingsPlace, ShownFile } from '$lib/runtime/types';
import { afterRemoval, afterUndo, merged, placeKey, type RuleItem } from '$lib/permissions/model';

export interface RulesDeps {
  rt: () => Runtime;
  /** The user's own setup may be changed (asked once); true for every other account. */
  ownSetup: (profileId: ProfileId) => Promise<boolean>;
  /** Opens a project's settings file in the editor. */
  openFile: (file: ShownFile, projectId: string) => void;
}

export class RulesStore {
  readonly #deps: RulesDeps;
  /** The account that is shown. */
  profileId = $state<ProfileId | null>(null);
  /** The rules were read; those of another account are not shown meanwhile. */
  ready = $state(false);
  loading = $state(false);
  /** Why the last read failed; it stays while the rules are read again. */
  error = $state.raw<CommandError | null>(null);
  items = $state.raw<readonly RuleItem[]>([]);
  problems = $state.raw<readonly FileProblem[]>([]);
  /** There are more than are listed. */
  truncated = $state(false);
  /** Why a file was not shown, by its place. */
  notShown = $state.raw<{ file: SettingsPlace; error: CommandError } | null>(null);
  #lastKey = 0;
  /** The read that counts: an earlier one that comes late is not used. */
  #turn = 0;
  /** What the page showed of an account when it closed. */
  #last: {
    profileId: ProfileId;
    items: readonly RuleItem[];
    problems: readonly FileProblem[];
    truncated: boolean;
  } | null = null;
  /** The last change sent for each file, by its place. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  readonly #changes = new Map<string, Promise<void>>();

  constructor(deps: RulesDeps) {
    this.#deps = deps;
  }

  /**
   * The page opened, or its account changed: the rules anew, nothing removed is remembered. The rules
   * the page showed last for this account show at once meanwhile (`#last`), so coming back to the page
   * never waits for them.
   */
  async open(profileId: ProfileId): Promise<void> {
    const last = this.#last?.profileId === profileId ? this.#last : null;
    this.profileId = profileId;
    this.ready = last !== null;
    this.error = null;
    this.items = last?.items ?? [];
    this.problems = last?.problems ?? [];
    this.truncated = last?.truncated ?? false;
    this.notShown = null;
    await this.read();
  }

  /** The page closed: what it showed of the account is kept for its next look, without its clicks. */
  close(): void {
    this.#turn += 1;
    const profileId = this.profileId;
    if (profileId && this.ready)
      this.#last = {
        profileId,
        items: this.items.filter((i) => i.gone === null).map((i) => ({ ...i, busy: false, failed: null })),
        problems: this.problems,
        truncated: this.truncated,
      };
    this.profileId = null;
    this.ready = false;
    this.loading = false;
    this.error = null;
    this.items = [];
    this.problems = [];
  }

  /** Forgets what the page showed last (between tests). */
  forget(): void {
    this.#last = null;
  }

  /** The rules as the files are now; what was removed stays. */
  async read(): Promise<void> {
    const profileId = this.profileId;
    if (!profileId) return;
    const turn = ++this.#turn;
    this.loading = true;
    const result = await call(() => this.#deps.rt().permissions.list(profileId));
    if (turn !== this.#turn) return;
    this.loading = false;
    if (result.status === 'error') {
      this.error = result.error;
      return;
    }
    this.error = null;
    this.items = merged(this.items, result.data, () => ++this.#lastKey);
    this.problems = result.data.problems;
    this.truncated = result.data.truncated;
    this.ready = true;
  }

  #item(key: number): RuleItem | undefined {
    return this.items.find((i) => i.key === key);
  }

  #set(key: number, change: Partial<RuleItem>): void {
    this.items = this.items.map((i) => (i.key === key ? { ...i, ...change } : i));
  }

  /**
   * The user's click on a row: the account may be changed (asked once), and it is the row's file's
   * turn. The row is busy from the click on; `change` gets the row as the changes before it left it.
   */
  async #change(
    key: number,
    event: UserEvent,
    change: (profileId: ProfileId, item: RuleItem) => Promise<void>,
  ): Promise<void> {
    const profileId = this.profileId;
    const item = this.#item(key);
    if (!clicked(event) || !profileId || !item || item.busy || item.row.locked) return;
    this.#set(key, { busy: true, failed: null });
    if (!(await this.#deps.ownSetup(profileId))) {
      this.#set(key, { busy: false });
      return;
    }
    const file = placeKey(item.row.file);
    const run = async () => {
      const now = this.#item(key);
      if (this.profileId === profileId && now) await change(profileId, now);
    };
    const before = this.#changes.get(file) ?? Promise.resolve();
    const mine = before.then(run, run);
    this.#changes.set(file, mine);
    await mine;
    if (this.#changes.get(file) === mine) this.#changes.delete(file);
  }

  /** X: the rule leaves its file; its row stays, with Undo. */
  async remove(key: number, event: UserEvent): Promise<void> {
    await this.#change(key, event, async (profileId, { row }) => {
      const { file, list, index, raw, etag } = row;
      const done = await call(() =>
        this.#deps.rt().permissions.remove(profileId, { file, list, index, raw, etag }, true),
      );
      if (this.profileId !== profileId) return;
      if (done.status === 'ok') {
        this.items = afterRemoval(this.items, key, done.data);
        return;
      }
      this.#set(key, { busy: false, failed: done.error });
      // The row's place is another one now, or there is none any more.
      if (done.error.code === 'settingsChanged' || done.error.code === 'notFound') await this.read();
    });
  }

  /** Undo: the rule is back at its place. */
  async undo(key: number, event: UserEvent): Promise<void> {
    if (!this.#item(key)?.gone) return;
    await this.#change(key, event, async (profileId, { row, gone }) => {
      if (!gone) return;
      const done = await call(() => this.#deps.rt().permissions.restore(profileId, gone, true));
      if (this.profileId !== profileId) return;
      if (done.status === 'error') {
        this.#set(key, { busy: false, failed: done.error });
        return;
      }
      this.items = afterUndo(this.items, key, done.data);
      // Something else had changed the file: its other rules may stand elsewhere.
      if (row.etag !== done.data.before) await this.read();
    });
  }

  /** "Open" and "Show in folder" of a file that cannot be read, on the user's click. */
  async show(file: SettingsPlace, event: UserEvent): Promise<void> {
    const profileId = this.profileId;
    if (!clicked(event) || !profileId) return;
    this.notShown = null;
    const shown = await call(() => this.#deps.rt().permissions.showFile(profileId, file));
    if (shown.status === 'error') this.notShown = { file, error: shown.error };
    else if (shown.data && 'projectId' in file) this.#deps.openFile(shown.data, file.projectId);
  }
}
