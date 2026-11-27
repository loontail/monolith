// What a project gives its new worktrees (Settings › Projects, the card "New worktree";
// docs/design/redesign/git-profiles.md 2.5, 6.16): the files they copy (the patterns of
// `.worktreeinclude`, with the file's version) and the command their first chat runs in a terminal.
// Read when a project's page shows the card; written only by the Save of its two dialogs. The core
// checks every pattern and the version again, and keeps the command where the repository cannot set it.

import { SvelteMap } from 'svelte/reactivity';
import type { CommandErrorKind } from '$lib/ipc/bindings';
import type { Api, ProjectId, ProjectWorktree, ProjectWorktreeChange } from '$lib/ipc/client';

export type WorktreeSetupApi = Pick<Api, 'projectWorktreeGet' | 'projectWorktreeSet'>;

/** At most this many patterns, as the core takes them. */
export const MAX_PATTERNS = 50;
/** The longest command, in characters. */
export const MAX_COMMAND = 500;
const MAX_PATTERN = 260;

/** Why the core refused: its code, its kind and its message (said in words by the code where it can). */
export interface SetupError {
  readonly code: string | null;
  readonly kind?: CommandErrorKind;
  readonly message: string;
}

/** What a Save became: done, or refused with the core's code and what it named. */
export type Saved = { ok: true } | ({ ok: false } & SetupError);

export type PatternProblem = 'notRelative' | 'patternInvalid';

/** The patterns of the field: one per line, without blank lines. */
export function patternsOf(text: string): string[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** Why a pattern cannot be one of a new worktree's (the core says which names are protected). */
export function patternProblem(pattern: string): PatternProblem | null {
  // eslint-disable-next-line no-control-regex -- a line break or a tab has no place in a pattern
  if ([...pattern].length > MAX_PATTERN || /[\u0000-\u001f\u007f]/u.test(pattern)) return 'patternInvalid';
  const negated = pattern.startsWith('!') ? pattern.slice(1) : pattern;
  const body = negated.startsWith('/') ? negated.slice(1) : negated;
  const rooted = /^[/\\]/u.test(body) || /^[a-z]:/iu.test(body);
  if (rooted || body === '' || body.split(/[/\\]/u).includes('..')) return 'notRelative';
  return null;
}

/** Why a command cannot be a new worktree's: none (empty clears it), too long, or more than a line. */
export function commandProblem(command: string): 'commandInvalid' | null {
  // eslint-disable-next-line no-control-regex -- a line break would end the command early
  const control = /[\u0000-\u001f\u007f]/u.test(command);
  return control || [...command.trim()].length > MAX_COMMAND ? 'commandInvalid' : null;
}

export class WorktreeSetupStore {
  /** By project, as it was read last. */
  readonly known = new SvelteMap<ProjectId, ProjectWorktree>();
  /** Why a project's could not be read. */
  readonly failed = new SvelteMap<ProjectId, SetupError>();

  readonly #api: () => WorktreeSetupApi;
  /** The last read of each project: an earlier answer that comes later is no news. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  readonly #reads = new Map<ProjectId, number>();

  constructor(api: () => WorktreeSetupApi) {
    this.#api = api;
  }

  of(id: ProjectId): ProjectWorktree | undefined {
    return this.known.get(id);
  }

  async load(id: ProjectId): Promise<void> {
    const read = (this.#reads.get(id) ?? 0) + 1;
    this.#reads.set(id, read);
    const reply = await this.#call(() => this.#api().projectWorktreeGet(id));
    if (this.#reads.get(id) !== read) return;
    if (reply.status === 'ok') {
      this.known.set(id, reply.data);
      this.failed.delete(id);
    } else this.failed.set(id, reply.error);
  }

  /** "Try again" of a card that could not be read: why stays until the answer. */
  retry(id: ProjectId): Promise<void> {
    return this.load(id);
  }

  /** Copy files' Save: the patterns, from the version of the file they were edited from. */
  savePatterns(
    id: ProjectId,
    patterns: readonly string[],
    version: ProjectWorktree['version'],
  ): Promise<Saved> {
    return this.#save(id, { patterns: [...patterns], version: version ?? null });
  }

  /** Run's Save: the command; an empty one is none. */
  saveRun(id: ProjectId, run: string): Promise<Saved> {
    return this.#save(id, { run });
  }

  async #save(id: ProjectId, change: ProjectWorktreeChange): Promise<Saved> {
    // An answer of a read from before the save is no news.
    this.#reads.set(id, (this.#reads.get(id) ?? 0) + 1);
    const reply = await this.#call(() => this.#api().projectWorktreeSet(id, change));
    if (reply.status === 'error') return { ok: false, ...reply.error };
    this.known.set(id, reply.data);
    this.failed.delete(id);
    return { ok: true };
  }

  async #call<T>(
    run: () => Promise<
      | { status: 'ok'; data: T }
      | {
          status: 'error';
          error: { code?: string | null; kind?: CommandErrorKind; message: string };
        }
    >,
  ): Promise<{ status: 'ok'; data: T } | { status: 'error'; error: SetupError }> {
    try {
      const reply = await run();
      if (reply.status === 'ok') return reply;
      const { code, kind, message } = reply.error;
      return { status: 'error', error: { code: code ?? null, ...(kind ? { kind } : {}), message } };
    } catch (e) {
      return { status: 'error', error: { code: null, message: e instanceof Error ? e.message : String(e) } };
    }
  }
}
