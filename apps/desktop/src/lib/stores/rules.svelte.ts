// The permission rules of an account (docs/design/permissions.md): Settings, Permissions reads them
// when it opens or its account changes, and takes one out or puts it back on a click. They come from
// files, so no chat has to run. What was removed is remembered here as the core's name for it: the page
// cannot put in a rule that was not there.

import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { CommandError, FileProblem, ProfileId, SettingsPlace, ShownFile } from '$lib/runtime/types';
import { afterRemoval, afterUndo, merged, type RuleItem } from '$lib/permissions/model';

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

  constructor(deps: RulesDeps) {
    this.#deps = deps;
  }

  /** The page opened, or its account changed: the rules anew, nothing is remembered. */
  async open(profileId: ProfileId): Promise<void> {
    this.profileId = profileId;
    this.ready = false;
    this.error = null;
    this.items = [];
    this.problems = [];
    this.truncated = false;
    this.notShown = null;
    await this.read();
  }

  /** The page closed. */
  close(): void {
    this.#turn += 1;
    this.profileId = null;
    this.ready = false;
    this.loading = false;
    this.error = null;
    this.items = [];
    this.problems = [];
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

  /** The account may be changed; the row is busy until `#done`. */
  async #begin(key: number): Promise<ProfileId | null> {
    const profileId = this.profileId;
    const item = this.#item(key);
    if (!profileId || !item || item.busy || item.row.locked) return null;
    this.#set(key, { busy: true, failed: null });
    if (await this.#deps.ownSetup(profileId)) {
      if (this.profileId === profileId && this.#item(key)) return profileId;
      return null;
    }
    this.#set(key, { busy: false });
    return null;
  }

  /** X: the rule leaves its file; its row stays, with Undo. */
  async remove(key: number): Promise<void> {
    const profileId = await this.#begin(key);
    const row = this.#item(key)?.row;
    if (!profileId || !row) return;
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
  }

  /** Undo: the rule is back at its place. */
  async undo(key: number): Promise<void> {
    const gone = this.#item(key)?.gone;
    const profileId = gone ? await this.#begin(key) : null;
    if (!profileId || !gone) return;
    const etag = this.#item(key)?.row.etag;
    const done = await call(() => this.#deps.rt().permissions.restore(profileId, gone, true));
    if (this.profileId !== profileId) return;
    if (done.status === 'error') {
      this.#set(key, { busy: false, failed: done.error });
      return;
    }
    this.items = afterUndo(this.items, key, done.data);
    // Something else had changed the file: its other rules may stand elsewhere.
    if (etag !== done.data.before) await this.read();
  }

  /** "Open" and "Show in folder" of a file that cannot be read. */
  async show(file: SettingsPlace): Promise<void> {
    const profileId = this.profileId;
    if (!profileId) return;
    this.notShown = null;
    const shown = await call(() => this.#deps.rt().permissions.showFile(profileId, file));
    if (shown.status === 'error') this.notShown = { file, error: shown.error };
    else if (shown.data && 'projectId' in file) this.#deps.openFile(shown.data, file.projectId);
  }
}
