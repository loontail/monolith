// A chat's options (model, permission mode, effort and Ultracode) and the model catalogs, a
// sub-store of the session store (W2-00b). The chips change them only on the user's pick
// (C4); what the CLI reports (model and mode changes, its catalog, the effort it applies)
// updates what the chips show.

import { SvelteMap } from 'svelte/reactivity';
import type { ChatEvent } from '$lib/chat/events';
import { call } from '$lib/runtime';
import {
  BYPASS_MODE,
  DEFAULT_OPTIONS,
  PERMISSION_MODES,
  type ChatMode,
  type ChatOptions,
  type EffectiveSettings,
  type EffortSettings,
  type ModelInfo,
  type PermissionMode,
  type ProfileId,
  type SessionId,
} from '$lib/runtime/types';
import { emptyInit, type SessionPart, type SessionsContext } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/** One chat's options and what its CLI reported about them (`session.parts.options`). */
export class SessionOptions {
  /** What the chips chose: the next start or resume uses it; model and mode apply live. */
  options = $state.raw<ChatOptions>(DEFAULT_OPTIONS);
  /** The model catalog this chat's CLI reported (`modelsChanged`); empty until it did. */
  models = $state.raw<ModelInfo[]>([]);
  /** The effort the CLI reports it applies (`get_settings`), when it said. */
  effective = $state.raw<EffectiveSettings | null>(null);
}

export class OptionsStore implements SessionPart {
  /** Each account's model catalog as its CLI last reported it (the home composer's list). */
  readonly profileModels = new SvelteMap<ProfileId, ModelInfo[]>();

  readonly #ctx: SessionsContext;

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

  /** Reads an account's model catalog (`profile_models`); a read, nothing reaches the CLI. */
  async loadProfileModels(profileId: ProfileId): Promise<void> {
    if (!this.#ctx.rt().available) return;
    const result = await call(() => this.#ctx.rt().profiles.models(profileId));
    if (result.status === 'ok' && (result.data.length > 0 || !this.profileModels.has(profileId)))
      this.profileModels.set(profileId, result.data);
  }

  /** The models a chat offers: its own CLI's catalog, else its account's last one. */
  catalog(session: LiveSession | undefined, profileId: ProfileId | null): ModelInfo[] {
    if (session && session.models.length > 0) return session.models;
    return (profileId ? this.profileModels.get(profileId) : undefined) ?? [];
  }

  /**
   * The model chip: the runtime applies it now while the process runs, else at the next
   * start (it keeps the chat's options).
   */
  async setModel(id: SessionId, model: string | null): Promise<void> {
    const session = this.#ctx.ensure(id);
    const before = session.options;
    session.options = { ...session.options, model };
    const ok = await this.#ctx.action(session, 'model', () => this.#ctx.rt().sessions.setModel(id, model));
    if (!ok && session.options.model === model) session.options = before;
  }

  /**
   * The mode chip. A mode the running CLI refuses (`auto` on its model) is not kept, nor is
   * Bypass the runtime refuses (no opt-in, policy; the CLI's own text when it refuses).
   */
  async setPermissionMode(id: SessionId, mode: ChatMode): Promise<void> {
    const session = this.#ctx.ensure(id);
    const before = session.options;
    session.options = { ...session.options, permissionMode: mode };
    const ok = await this.#ctx.action(session, 'mode', () =>
      this.#ctx.rt().sessions.setPermissionMode(id, mode),
    );
    if (!ok && session.options.permissionMode === mode) session.options = before;
  }

  /**
   * The effort chip and the Ultracode switch: both go together (the CLI turns Ultracode off
   * on an effort change that leaves it out). Now while the process runs, else at the next
   * start; a change the CLI refuses is not kept.
   */
  async applySettings(id: SessionId, settings: EffortSettings): Promise<void> {
    const session = this.#ctx.ensure(id);
    const before = session.options;
    session.options = { ...session.options, effort: settings.effort, ultracode: settings.ultracode };
    let effective: EffectiveSettings | null = null;
    const ok = await this.#ctx.action(session, 'effort', async () => {
      const result = await this.#ctx.rt().sessions.applySettings(id, settings);
      if (result.status === 'ok') effective = result.data.effective;
      return result;
    });
    if (!ok) {
      if (session.options.effort === settings.effort && session.options.ultracode === settings.ultracode)
        session.options = before;
      return;
    }
    if (effective) session.effective = effective;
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
      case 'settingsReported':
        session.effective = event.effective;
        break;
      case 'effortChanged':
        session.options = { ...session.options, effort: event.effort, ultracode: event.ultracode };
        if (event.effective) session.effective = event.effective;
        break;
      case 'modelChanged':
        session.init = { ...(session.init ?? emptyInit()), model: event.model };
        break;
      case 'modeChanged':
        session.init = { ...(session.init ?? emptyInit()), permissionMode: event.permissionMode };
        // The CLI changed the mode (e.g. "Approve and accept edits"): it is the chat's now.
        // Bypass only while the chat is opted in (W3-03); a launch that could not use it
        // reports Manual, which replaces the pick.
        if (
          PERMISSION_MODES.includes(event.permissionMode as PermissionMode) ||
          (event.permissionMode === BYPASS_MODE && session.parts.bypass.optIn)
        )
          session.options = { ...session.options, permissionMode: event.permissionMode as ChatMode };
        break;
      default:
        break;
    }
  }
}
