// The passwords of encrypted archives (a 7z's AES, a zip's ZipCrypto or WinZip AES). Monolith's own
// dialog asks for one when an archive needs it (its listing, an entry, an extraction, an add, a
// change inside it or of its password); the core checks it and keeps it in its memory for that
// archive while its tab is open. Nothing on this side keeps it: the dialog's field
// is cleared as it closes, and only the keys of the archives the core holds a password for are
// remembered here, to tell the core to forget it when the tab closes. Only the user's typing and click
// give a password.

import type { RootInfo } from '$lib/ipc/bindings';
import { workspace } from '$lib/workspace';

/** An archive by its root and path (as `archiveKey` names it). */
const keyOf = (root: Pick<RootInfo, 'id'>, path: string): string => `${root.id}|${path}`;

/** The question of the password dialog. */
export interface PasswordAsk {
  root: RootInfo;
  path: string;
  /** The archive's name, as its tab names it. */
  name: string;
  /** The last one typed was wrong. */
  wrong: boolean;
  /** It is being checked. */
  busy: boolean;
  /** Why it could not be checked (an error code), apart from a wrong password. */
  failed: string | null;
}

export class ArchiveLocks {
  ask = $state.raw<PasswordAsk | null>(null);
  #answer: ((unlocked: boolean) => void) | null = null;
  /** Archives whose password the core holds, by key. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  #held = new Set<string>();

  /**
   * Asks for the archive's password until the core takes one (true) or the user cancels (false).
   * One question at a time: another archive's waits for none and gets false.
   */
  request(root: RootInfo, path: string): Promise<boolean> {
    if (this.ask) return Promise.resolve(false);
    const name = path.slice(path.lastIndexOf('/') + 1) || path;
    this.ask = { root, path, name, wrong: false, busy: false, failed: null };
    return new Promise<boolean>((resolve) => (this.#answer = resolve));
  }

  /** The user's answer: the password typed (checked by the core), or Cancel. */
  async submit(password: string): Promise<void> {
    const ask = this.ask;
    if (!ask || ask.busy || !password) return;
    this.ask = { ...ask, busy: true, failed: null };
    const r = await workspace.archiveUnlock(ask.root.id, ask.path, password).catch(() => null);
    // Kept by the core: forgotten when the tab closes, even where the question went meanwhile.
    if (r?.status === 'ok' && r.data) this.#held.add(keyOf(ask.root, ask.path));
    if (this.ask?.path !== ask.path || this.ask.root.id !== ask.root.id) return;
    if (r?.status === 'ok' && r.data) {
      this.#end(true);
      return;
    }
    this.ask =
      r?.status === 'ok'
        ? { ...ask, busy: false, wrong: true, failed: null }
        : { ...ask, busy: false, wrong: false, failed: r?.error.code ?? 'other' };
  }

  cancel(): void {
    this.#end(false);
  }

  #end(unlocked: boolean): void {
    const answer = this.#answer;
    this.ask = null;
    this.#answer = null;
    answer?.(unlocked);
  }

  /** The core took a new password for the archive (one the user set): forgotten with its tab. */
  kept(root: Pick<RootInfo, 'id'>, path: string): void {
    this.#held.add(keyOf(root, path));
  }

  /** The core holds the archive's password. */
  holds(root: Pick<RootInfo, 'id'>, path: string): boolean {
    return this.#held.has(keyOf(root, path));
  }

  /** The archive's tab closed: the core forgets its password. */
  forget(root: Pick<RootInfo, 'id'>, path: string): void {
    if (!this.#held.delete(keyOf(root, path))) return;
    void workspace.archiveLock(root.id, path).catch(() => {});
  }
}

export const archiveLocks = new ArchiveLocks();
