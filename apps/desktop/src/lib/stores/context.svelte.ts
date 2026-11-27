// The Context panel's part of a chat (context-tools.md 5), a sub-store of the session store: what
// the settings files say (`session_context_files`), the hook runs and the Log, both read from the
// chat's events (replayed and live alike), the facts of its process starts, and what the panel has
// open. Nothing here runs on its own (C4): `readFiles` is called by `ContextReads` and by a "Try
// again" click; `wake` and `openFile` only from their buttons.

import { SvelteMap } from 'svelte/reactivity';
import type { ChatEvent } from '$lib/chat/events';
import { LogProjector, type LogItem } from '$lib/context/log';
import type { HookRun } from '$lib/context/model';
import type { ContextFile, ContextFiles } from '$lib/ipc/bindings';
import { call } from '$lib/runtime';
import type { CommandError, SessionId } from '$lib/runtime/types';
import { needsTrust } from '$lib/sessions/state';
import type { SessionPart, SessionsContext } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/** At most this many hook runs are kept per chat (the newest). */
export const HOOK_RUNS_CAP = 1000;

/** One chat's Context state (`session.parts.context`). */
export class SessionContext {
  /** What the settings files say; null before the first read. */
  files = $state.raw<ContextFiles | null>(null);
  filesError = $state.raw<CommandError | null>(null);
  filesBusy = $state(false);
  /** The files were asked for again while they were read: they are read once more after that. */
  filesAgain = false;
  /** Hook runs, oldest first. */
  hookRuns = $state.raw<HookRun[]>([]);
  /** The live reason of a run that failed or blocked a call, by the run's id (never stored). */
  readonly hookProblems = new SvelteMap<string, string>();
  readonly #log = new LogProjector();
  #logVersion = $state(0);
  /** The Log as it was at `#logAt`: a new array for every version, so what reads it sees the change. */
  #logCopy: readonly LogItem[] = [];
  #logAt = -1;
  /** The process starts seen; the running process is the last. */
  starts = $state(0);
  /** The first start, and how often the conversation was resumed after it. */
  firstStart = $state<number | null>(null);
  resumes = $state(0);
  cliVersion = $state<string | null>(null);
  addDirs = $state.raw<string[]>([]);
  /** The layers the CLI read its settings from (`settingsReported`). */
  sources = $state.raw<string[] | null>(null);
  /** A compaction runs. */
  compacting = $state(false);
  /** The thing whose detail is open (`server:<name>`, …); one at a time. */
  openItem = $state<string | null>(null);
  /** The Skills group shows every skill (until the window closes). */
  showAll = $state(false);
  /** "Start" runs, or why it was refused. */
  waking = $state(false);
  wakeError = $state.raw<CommandError | null>(null);
  /** Why the last instruction file did not open. */
  openError = $state.raw<{ path: string; error: CommandError } | null>(null);

  /** The Log's lines, oldest first: a copy of the projector's capped list, one per added line. */
  get log(): readonly LogItem[] {
    const version = this.#logVersion;
    if (this.#logAt !== version) {
      this.#logCopy = this.#log.items.slice();
      this.#logAt = version;
    }
    return this.#logCopy;
  }

  /** Older lines of the Log were dropped. */
  get logDropped(): boolean {
    void this.#logVersion;
    return this.#log.dropped;
  }

  /** Reads one event into the Log. */
  project(event: ChatEvent): void {
    if (this.#log.push(event)) this.#logVersion += 1;
  }
}

export class ContextStore implements SessionPart {
  readonly #ctx: SessionsContext;

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

  /**
   * What the settings files say for this chat: on the panel's open, focus, a new process or a change
   * Monolith made, or "Try again". One read at a time; one asked for meanwhile follows it, so a
   * change made while the files were read is not lost.
   */
  async readFiles(id: SessionId): Promise<void> {
    const part = this.#ctx.live.get(id)?.parts.context;
    if (!part) return;
    if (part.filesBusy) {
      part.filesAgain = true;
      return;
    }
    part.filesBusy = true;
    do {
      part.filesAgain = false;
      const result = await call(() => this.#ctx.rt().extensions.files(id));
      if (result.status === 'ok') {
        part.files = result.data;
        part.filesError = null;
      } else part.filesError = result.error;
    } while (part.filesAgain);
    part.filesBusy = false;
  }

  /** "Start": the chat's process without a message. A folder that needs trust asks first. */
  async wake(session: LiveSession): Promise<boolean> {
    const part = session.parts.context;
    if (part.waking) return false;
    part.waking = true;
    part.wakeError = null;
    const result = await call(() => this.#ctx.rt().extensions.wake(session.id));
    part.waking = false;
    if (result.status === 'ok') return true;
    const project = this.#ctx.hooks.projectOf(session.id);
    if (needsTrust(result.error) && project) {
      this.#ctx.askTrust(project, 'start', () => this.wake(session), session.id);
      return false;
    }
    part.wakeError = result.error;
    return false;
  }

  /** An instruction or skill file, the user's click: where it opens, or null (the reason stays). */
  async openFile(session: LiveSession, path: string): Promise<ContextFile | null> {
    const part = session.parts.context;
    part.openError = null;
    const result = await call(() => this.#ctx.rt().extensions.openFile(session.id, path));
    if (result.status === 'ok') return result.data;
    part.openError = { path, error: result.error };
    return null;
  }

  onEvent(session: LiveSession, event: ChatEvent): void {
    const part = session.parts.context;
    part.project(event);
    switch (event.type) {
      case 'processStarted':
        part.starts += 1;
        if (part.firstStart === null) part.firstStart = event.ts;
        else if (event.resumed) part.resumes += 1;
        part.cliVersion = event.cliVersion ?? part.cliVersion;
        part.addDirs = event.addDirs;
        part.hookProblems.clear();
        part.compacting = false;
        break;
      case 'processExited':
        part.compacting = false;
        break;
      case 'settingsReported':
        part.sources = event.sources;
        break;
      case 'compaction':
        part.compacting = event.phase === 'started';
        break;
      case 'hookRun': {
        const run: HookRun = {
          id: event.hookId,
          event: event.event,
          name: event.name,
          outcome: event.outcome,
          exitCode: event.exitCode,
          startedAt: event.startedAt,
          durationMs: event.durationMs,
          process: part.starts,
          order: event.order,
        };
        const runs = [...part.hookRuns, run];
        part.hookRuns = runs.length > HOOK_RUNS_CAP ? runs.slice(runs.length - HOOK_RUNS_CAP) : runs;
        break;
      }
      case 'hookProblem':
        part.hookProblems.set(event.hookId, event.text);
        break;
      default:
        break;
    }
  }
}
