// A chat's options (model, permission mode, effort and Ultracode) and the model catalogs, a
// sub-store of the session store. The chips change them only on the user's pick
// (hard constraint 4); what the CLI reports (model and mode changes, its catalog, the effort it applies)
// updates what the chips show.
//
// Honest chips: a running chat's chips show what its CLI
// reports; a pick on its way shows with a spinner and nothing else changes until the CLI
// took it (`applied: now`); a refused pick rolls back; a pick for the next start says so
// ("Applies when the chat resumes"). The stored options (what the next start uses) come
// from the runtime: on open (`session_options`) and with every change's answer. A
// stopped chat takes a pick at once. The first Fable pick of a chat asks first.

import { untrack } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { ChatEvent } from '$lib/chat/events';
import { isFable } from '$lib/chat/models';
import { call } from '$lib/runtime';
import {
  BYPASS_MODE,
  DEFAULT_OPTIONS,
  PERMISSION_MODES,
  type ApplyOutcome,
  type ChatMode,
  type ChatOptions,
  type CommandError,
  type EffectiveSettings,
  type Effort,
  type EffortSettings,
  type ModelInfo,
  type PermissionMode,
  type ProfileId,
  type Result,
  type SessionId,
  type SettingsApplied,
} from '$lib/runtime/types';
import {
  emptyInit,
  type InitInfo,
  type SessionAction,
  type SessionPart,
  type SessionsContext,
} from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/** The chips a pick can change. */
export type OptionKind = 'model' | 'mode' | 'effort';

/** Picks that apply when the chat resumes, by chip (the note under the composer). */
export interface NextStart {
  model?: string | null;
  mode?: ChatMode;
  effort?: EffortSettings;
  /** What the running process has of the effort, from before the first of these picks. */
  effortRuns?: EffortSettings;
}

/** One chat's options and what its CLI reported about them (`session.parts.options`). */
export class SessionOptions {
  /** The stored options: what the next start or resume uses; model and mode apply live. */
  options = $state.raw<ChatOptions>(DEFAULT_OPTIONS);
  /** The model catalog this chat's CLI reported (`modelsChanged`); empty until it did. */
  models = $state.raw<ModelInfo[]>([]);
  /** The effort the CLI reports it applies (`get_settings`), when it said. */
  effective = $state.raw<EffectiveSettings | null>(null);
  /** A pick on its way to the running CLI: its chip shows it with a spinner. */
  pending = $state.raw<{ kind: OptionKind; options: ChatOptions } | null>(null);
  /** Picks that apply when the chat resumes (cleared when a process starts). */
  nextStart = $state.raw<NextStart>({});
  /** A Fable pick that waits for the user's confirmation: its model value. */
  fableAsk = $state.raw<{ model: string | null } | null>(null);
  /** Picks made in this run: a stored read that started before one does not undo it. */
  picks = 0;
}

/** What the chips of a chat show (pure: the chat view and the header read the same). */
export interface ChipView {
  /** The model row the menu checks: the pick on its way, else the stored choice. */
  model: string | null;
  /** The model the running CLI reports (the chip names it), or null. */
  runningModel: string | null;
  /** The permission mode the chip shows: the pick on its way, the reported one, the stored one. */
  mode: string;
  effort: Effort | null;
  /** The Ultracode switch. */
  ultracode: boolean;
  /** Ultracode is picked, and the running model does not have it: it stays off. */
  ultracodeOff: boolean;
  /** The chip whose pick is on its way. */
  pending: OptionKind | null;
}

/**
 * The chips of a chat: what runs now while a process runs, else what the next start uses.
 * `withPending: false` leaves a pick on its way out (the header shows what runs).
 */
export function chipView(
  session: {
    running: boolean;
    init: InitInfo | null;
    parts: {
      options: Pick<SessionOptions, 'options' | 'pending'> & { effective?: EffectiveSettings | null };
    };
  },
  withPending = true,
): ChipView {
  const stored = session.parts.options.options;
  const pending = withPending ? session.parts.options.pending : null;
  const picked = pending?.options ?? stored;
  const reportedMode = session.running ? (session.init?.permissionMode ?? null) : null;
  return {
    model: picked.model,
    runningModel: session.running && pending?.kind !== 'model' ? (session.init?.model ?? null) : null,
    mode:
      pending?.kind === 'mode'
        ? (picked.permissionMode ?? 'default')
        : (reportedMode ?? stored.permissionMode ?? session.init?.permissionMode ?? 'default'),
    effort: picked.effort ?? session.init?.effort ?? null,
    ultracode: picked.ultracode === true,
    ultracodeOff:
      picked.ultracode === true &&
      session.running &&
      pending === null &&
      session.parts.options.effective?.ultracodeAvailable === false,
    pending: pending?.kind ?? null,
  };
}

/** Whether a pick of a plate is on its way, or applies with the next message. */
export interface PlateMark {
  pending: boolean;
  later: boolean;
}

const settingsOf = (options: ChatOptions): EffortSettings => ({
  effort: options.effort ?? null,
  ultracode: options.ultracode === true,
});

/**
 * The effort and Ultracode go to the CLI as one pick: what it changed marks the level and
 * Ultracode (the model's plate, and Ultracode's row in its menu), from what the pick on its way or
 * the next start holds against what runs.
 */
export function effortMarks(
  part: Pick<SessionOptions, 'options' | 'pending' | 'nextStart'>,
): Record<'level' | 'ultracode', PlateMark> {
  const going = part.pending?.kind === 'effort' ? settingsOf(part.pending.options) : null;
  // While a pick is on its way, the stored options are still those before it.
  const before = settingsOf(part.options);
  const next = part.nextStart.effort;
  const runs = part.nextStart.effortRuns;
  const levelGoes = going !== null && going.effort !== before.effort;
  const ultracodeGoes = going !== null && going.ultracode !== before.ultracode;
  return {
    // A pick that changes neither still shows its spinner, on the level's plate.
    level: {
      pending: levelGoes || (going !== null && !ultracodeGoes),
      later: next !== undefined && (runs === undefined || next.effort !== runs.effort),
    },
    ultracode: {
      pending: ultracodeGoes,
      later: next !== undefined && runs !== undefined && next.ultracode !== runs.ultracode,
    },
  };
}

const ACTION: Readonly<Record<OptionKind, SessionAction>> = {
  model: 'model',
  mode: 'mode',
  effort: 'effort',
};

/** Where the chats with a confirmed Fable pick are remembered (a per-window convenience). */
const FABLE_KEY = 'monolith.fable.confirmed';
const MAX_IDS = 500;

function loadIds(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(FABLE_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list)
      ? list.filter((x): x is string => typeof x === 'string').slice(0, MAX_IDS)
      : [];
  } catch {
    return [];
  }
}

function saveIds(ids: Iterable<string>): void {
  try {
    globalThis.localStorage?.setItem(FABLE_KEY, JSON.stringify([...ids].slice(-MAX_IDS)));
  } catch {
    // No storage (private window, tests): the set lives for this run.
  }
}

export class OptionsStore implements SessionPart {
  /** Each account's model catalog as its CLI last reported it (the home composer's list). */
  readonly profileModels = new SvelteMap<ProfileId, ModelInfo[]>();
  /** Chats where the user confirmed Fable once: it is not asked again there. */
  readonly fableConfirmed = new SvelteSet<SessionId>(loadIds());
  /** An account's catalog being read, or why it could not be. */
  readonly #catalogs = new SvelteMap<ProfileId, 'loading' | CommandError>();

  readonly #ctx: SessionsContext;

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

  /**
   * Reads an account's model catalog (`profile_models`); a read, nothing reaches the CLI. What it
   * reads and writes of its own state is never a dependency of the effect that calls it: the read's
   * end would start it again.
   */
  async loadProfileModels(profileId: ProfileId): Promise<void> {
    const starts = untrack(() => {
      if (!this.#ctx.rt().available || this.#catalogs.get(profileId) === 'loading') return false;
      this.#catalogs.set(profileId, 'loading');
      return true;
    });
    if (!starts) return;
    const result = await call(() => this.#ctx.rt().profiles.models(profileId));
    if (result.status === 'error') {
      this.#catalogs.set(profileId, result.error);
      return;
    }
    this.#catalogs.delete(profileId);
    if (result.data.length > 0 || !this.profileModels.has(profileId))
      this.profileModels.set(profileId, result.data);
  }

  /**
   * The user opened the model menu of an account whose catalog is not known (no chat of it has run:
   * an account just linked, or the one a chat moved to), or pressed its Try again: the account's
   * CLI names its catalog from a process of its own (`profile_models_check`), which ends with it.
   * Called from the user's click only.
   */
  async checkProfileModels(profileId: ProfileId): Promise<void> {
    if (!this.#ctx.rt().available || this.#catalogs.get(profileId) === 'loading') return;
    this.#catalogs.set(profileId, 'loading');
    const result = await call(() => this.#ctx.rt().profiles.checkModels(profileId));
    if (result.status === 'error') {
      this.#catalogs.set(profileId, result.error);
      return;
    }
    this.#catalogs.delete(profileId);
    // An empty answer leaves the catalog a chat of the account told meanwhile.
    if (result.data.length > 0 || !this.profileModels.has(profileId))
      this.profileModels.set(profileId, result.data);
  }

  /** The account's catalog is being read, or why it could not be; null: neither. */
  catalogState(profileId: ProfileId): 'loading' | CommandError | null {
    return this.#catalogs.get(profileId) ?? null;
  }

  /** The models a chat offers: its own CLI's catalog, else its account's last one. */
  catalog(session: LiveSession | undefined, profileId: ProfileId | null): ModelInfo[] {
    if (session && session.models.length > 0) return session.models;
    return (profileId ? this.profileModels.get(profileId) : undefined) ?? [];
  }

  /**
   * The chat's stored options (`session_options`) when the view opens it: the chips
   * show what the next start uses before the replay ends. A read; nothing reaches the CLI.
   */
  async loadStored(session: LiveSession): Promise<void> {
    const part = session.parts.options;
    const picks = part.picks;
    const result = await call(() => this.#ctx.rt().sessions.options(session.id));
    if (result.status === 'ok' && part.picks === picks && part.pending === null) part.options = result.data;
  }

  // -------------------------------------------------------------------------------------
  // Picks (each one the user's, hard constraint 4)

  /**
   * The model menu's pick. The first Fable pick of a chat asks first: nothing is
   * sent until the user confirms. Returns whether it asked.
   */
  pickModel(id: SessionId, model: string | null, catalog: readonly ModelInfo[]): boolean {
    const session = this.#ctx.ensure(id);
    const part = session.parts.options;
    if (this.#asksFable(session, model, catalog)) {
      part.fableAsk = { model };
      return true;
    }
    part.fableAsk = null;
    void this.setModel(id, model);
    return false;
  }

  /** "Use Fable" in the confirmation: confirmed for this chat, then the pick goes on. */
  async confirmFable(id: SessionId): Promise<void> {
    const session = this.#ctx.ensure(id);
    const ask = session.parts.options.fableAsk;
    session.parts.options.fableAsk = null;
    if (!ask) return;
    this.markFable(id);
    await this.setModel(id, ask.model);
  }

  /** "Keep" in the confirmation: nothing changes and nothing is sent. */
  cancelFable(id: SessionId): void {
    const session = this.#ctx.live.get(id);
    if (session) session.parts.options.fableAsk = null;
  }

  /** The chat counts as confirmed for Fable (asked here, or in the home draft it came from). */
  markFable(id: SessionId): void {
    if (this.fableConfirmed.has(id)) return;
    this.fableConfirmed.add(id);
    saveIds(this.fableConfirmed);
  }

  /** A Fable pick asks unless this chat was confirmed or already runs or chose Fable. */
  #asksFable(session: LiveSession, model: string | null, catalog: readonly ModelInfo[]): boolean {
    if (!isFable(catalog, model) || this.fableConfirmed.has(session.id)) return false;
    const view = chipView(session);
    const already =
      (view.model !== null && isFable(catalog, view.model)) ||
      (view.runningModel !== null && isFable(catalog, view.runningModel));
    if (already) this.markFable(session.id);
    return !already;
  }

  /**
   * The model chip: the runtime applies it now while the process runs, else at the next
   * start (it keeps the chat's options). Called on the user's pick (or its confirmation).
   */
  async setModel(id: SessionId, model: string | null): Promise<void> {
    await this.#change(id, 'model', { model }, () => this.#ctx.rt().sessions.setModel(id, model));
  }

  /**
   * The mode chip. A mode the running CLI refuses (`auto` on its model) is not kept, nor is
   * Bypass the runtime refuses (no opt-in, policy; the CLI's own text when it refuses). False:
   * it was not set (refused, or another pick was on its way).
   */
  async setPermissionMode(id: SessionId, mode: ChatMode): Promise<boolean> {
    const result = await this.#change(id, 'mode', { permissionMode: mode }, () =>
      this.#ctx.rt().sessions.setPermissionMode(id, mode),
    );
    return result?.status === 'ok';
  }

  /**
   * The effort chip and the Ultracode switch: both go together (the CLI turns Ultracode off
   * on an effort change that leaves it out). Now while the process runs, else at the next
   * start; a change the CLI refuses is not kept.
   */
  async applySettings(id: SessionId, settings: EffortSettings): Promise<void> {
    const result = await this.#change(
      id,
      'effort',
      { effort: settings.effort, ultracode: settings.ultracode },
      () => this.#ctx.rt().sessions.applySettings(id, settings),
    );
    const session = this.#ctx.live.get(id);
    if (session && result?.status === 'ok' && result.data.effective)
      session.effective = result.data.effective;
  }

  /**
   * One pick: a running chat shows it pending until the CLI's answer, a stopped one takes it
   * at once. The answer's stored options are what the chips keep; a refusal rolls back.
   */
  async #change<T extends ApplyOutcome | SettingsApplied>(
    id: SessionId,
    kind: OptionKind,
    patch: Partial<ChatOptions>,
    run: () => Promise<Result<T>>,
  ): Promise<Result<T> | null> {
    const session = this.#ctx.ensure(id);
    const part = session.parts.options;
    if (session.pending || part.pending) return null;
    const before = part.options;
    const next: ChatOptions = { ...before, ...patch };
    const stopped = !session.running;
    part.picks++;
    if (stopped) part.options = next;
    else part.pending = { kind, options: next };
    const result = await this.#ctx.control(session, ACTION[kind], run);
    part.pending = null;
    if (!result || result.status === 'error') {
      if (part.options === next) part.options = before;
      return result;
    }
    const { applied, options } = result.data;
    part.options = options ?? (applied === 'now' || stopped ? next : part.options);
    part.nextStart = withNote(part.nextStart, kind, applied === 'nextStart' ? next : null, before);
    return result;
  }

  /**
   * The user removes one of the chat's Folders (the Folders tab): the next start no longer
   * passes it as `--add-dir`. Nothing reaches a running CLI.
   */
  async removeFolder(id: SessionId, folder: string): Promise<boolean> {
    const session = this.#ctx.ensure(id);
    const result = await call(() => this.#ctx.rt().sessions.removeFolder(id, folder));
    if (result.status !== 'ok') return false;
    session.options = { ...session.options, addDirs: result.data };
    return true;
  }

  onEvent(session: LiveSession, event: ChatEvent): void {
    const part = session.parts.options;
    switch (event.type) {
      case 'folders':
        session.options = { ...session.options, addDirs: event.folders };
        break;
      case 'models': {
        if (event.models.length === 0) break;
        session.models = event.models;
        const profile = this.#ctx.hooks.profileOf?.(session.id);
        if (profile) this.profileModels.set(profile, event.models);
        break;
      }
      case 'replayDone':
        // The stored options are what the next start uses, unless the user picked
        // since the view opened.
        if (event.options && part.picks === 0 && part.pending === null) part.options = event.options;
        break;
      case 'processStarted':
        // A new process starts with the stored options: nothing waits for the next start.
        if (!session.replaying) part.nextStart = {};
        break;
      case 'settingsReported':
        session.effective = event.effective;
        break;
      case 'effortChanged':
        // The runtime's own record of a change; the pick's answer set the stored options.
        if (event.effective) session.effective = event.effective;
        break;
      case 'modelChanged':
        // What the running CLI runs now; a change for the next start is not what it runs.
        if (event.applied !== 'nextStart') {
          session.init = { ...(session.init ?? emptyInit()), model: event.model };
          // Ultracode depends on the model: not known for this one until the CLI says it.
          if (session.effective) session.effective = { ...session.effective, ultracodeAvailable: null };
        }
        break;
      case 'modeChanged':
        if (event.applied === 'nextStart') break;
        session.init = { ...(session.init ?? emptyInit()), permissionMode: event.permissionMode };
        // The CLI changed the mode on its own (e.g. "Approve and accept edits"): the next
        // resume uses it too (the runtime keeps it), and the chip shows it. Bypass only while
        // the chat is opted in; a launch that could not use it reports Manual, which
        // replaces the pick. A pick of Bypass that waits for its restart stays: the process
        // reports the mode it still runs in.
        if (
          !event.requested &&
          !(session.parts.bypass.restartPending && part.options.permissionMode === BYPASS_MODE) &&
          (PERMISSION_MODES.includes(event.permissionMode as PermissionMode) ||
            (event.permissionMode === BYPASS_MODE && session.parts.bypass.optIn))
        )
          part.options = { ...part.options, permissionMode: event.permissionMode as ChatMode };
        break;
      default:
        break;
    }
  }
}

/** The note's picks with `kind` set (to the pick) or cleared (null). */
function withNote(
  note: NextStart,
  kind: OptionKind,
  next: ChatOptions | null,
  before: ChatOptions,
): NextStart {
  const out: NextStart = { ...note };
  if (kind === 'model') {
    if (next) out.model = next.model;
    else delete out.model;
  } else if (kind === 'mode') {
    if (next?.permissionMode) out.mode = next.permissionMode;
    else delete out.mode;
  } else if (next) {
    out.effort = { effort: next.effort, ultracode: next.ultracode === true };
    out.effortRuns = note.effortRuns ?? settingsOf(before);
  } else {
    delete out.effort;
    delete out.effortRuns;
  }
  return out;
}
