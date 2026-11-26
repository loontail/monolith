// What a chat's CLI has loaded, a sub-store of the session store (docs/design/extensions.md): the
// `/` menu's commands (`commandsChanged`), init's plugins, load errors, skills and agents, the
// `initialize` catalog, the MCP servers as the latest `mcp_status` reported them, and what the user
// turned off for this chat. Nothing here runs on its own (C4): `viewRead` is called only by an open,
// visible Context panel (`ContextReads`), everything else only from its button.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import {
  EMPTY_CHOICES,
  type ChatEvent,
  type ExtensionChoices,
  type LoadedInit,
  type McpServerView,
  type SessionCatalog,
} from '$lib/chat/events';
import { call } from '$lib/runtime';
import type {
  CommandError,
  ExtensionChange,
  McpRead,
  McpSignInEvent,
  Result,
  SessionId,
  TerminalSize,
  TerminalSource,
} from '$lib/runtime';
import { emptyInit, type SessionPart, type SessionsContext } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/**
 * One chat's MCP sign-in (the CLI's own, `claude mcp login`), as its server's detail shows it, from
 * the click until the chat reconnected the server (then it is gone) or how it failed. `ended`: the
 * CLI ended with 0 and the reconnect, part of the same click, runs.
 */
export interface McpSignIn {
  readonly server: string;
  readonly phase: 'starting' | 'browser' | 'console' | 'ended' | 'failed';
  readonly exitCode: number | null;
  readonly error: CommandError | null;
}

/** A sign-in's reconnect finished: what an open Context view follows (`ContextReads.after`). */
export type SignInReconnected = (id: SessionId, read: McpRead) => void;

/** The thing a click is about, as `busy` and `errors` know it (and the panel: context/model.ts). */
export const serverKey = (name: string): string => `server:${name}`;
export const skillKey = (name: string): string => `skill:${name}`;
export const pluginKey = (id: string): string => `plugin:${id}`;

/** One chat's extension state (`session.parts.extensions`). */
export class SessionExtensions {
  /** Init's plugins, load errors, skills and agents (the latest init). */
  loaded = $state.raw<LoadedInit | null>(null);
  /** When the latest init came (its MCP servers are `session.init.mcpServers`). */
  initAt = $state(0);
  /** The `initialize` catalog of the latest process. */
  catalog = $state.raw<SessionCatalog | null>(null);
  /** The latest `mcp_status` rows, and when they came (null before any). */
  servers = $state.raw<McpServerView[] | null>(null);
  serversAt = $state<number | null>(null);
  /** The panel's read is on its way. */
  viewing = $state(false);
  /** Why the panel's last read was not answered. */
  viewError = $state.raw<CommandError | null>(null);
  /** Things with a click on its way. */
  readonly busy = new SvelteSet<string>();
  /** Why a thing's last click failed. */
  readonly errors = new SvelteMap<string, CommandError>();
  /** The MCP sign-in of this chat, while it runs or says how it ended. */
  signIn = $state.raw<McpSignIn | null>(null);
  /** The sign-in's console, while the user drives it there. */
  signInConsole = $state.raw<TerminalSource | null>(null);
  /** What the user turned off for this chat (what its next start writes). */
  choices = $state.raw<ExtensionChoices>(EMPTY_CHOICES);
  /** What of it the latest process was launched with. */
  launched = $state.raw<ExtensionChoices>(EMPTY_CHOICES);
  /** The running process lacks some of the choices: it restarts at the next message. */
  pending = $state(false);
}

export class ExtensionsStore implements SessionPart {
  readonly #ctx: SessionsContext;
  /** Cancels the running browser sign-in per chat. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not shown
  readonly #cancel = new Map<SessionId, () => void>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- listeners, not shown
  readonly #reconnected = new Set<SignInReconnected>();

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

  /**
   * The read of an open Context panel (D1): `opened` when it opens, its window comes back or a turn
   * ended, else a follow-up the answer's `nextInMs` asked for. Only `ContextReads` calls it.
   */
  async viewRead(id: SessionId, opened: boolean): Promise<McpRead | null> {
    const asking = this.#ctx.live.get(id)?.parts.extensions;
    if (asking) asking.viewing = true;
    const result = await call(() => this.#ctx.rt().extensions.view(id, opened));
    const part = this.#ctx.live.get(id)?.parts.extensions;
    if (part) {
      part.viewing = false;
      part.viewError = result.status === 'ok' ? null : result.error;
    }
    return result.status === 'ok' ? result.data : null;
  }

  /** "Turn off here" or "Turn on here", the user's click. */
  async choose(session: LiveSession, key: string, change: ExtensionChange): Promise<boolean> {
    const answer = await this.#click(session, key, () =>
      this.#ctx.rt().extensions.choose(session.id, change),
    );
    if (!answer) return false;
    session.parts.extensions.choices = answer.choices;
    session.parts.extensions.pending = answer.pending;
    return true;
  }

  /** A failed plugin's Reload, the user's click: the chat's plugins are loaded again. */
  async reload(session: LiveSession, key: string): Promise<boolean> {
    return (await this.#click(session, key, () => this.#ctx.rt().extensions.reload(session.id))) !== null;
  }

  /** Reconnect or Restart (`mcp_reconnect`), the user's click: when the panel may read again. */
  reconnect(session: LiveSession, server: string): Promise<McpRead | null> {
    return this.#click(session, serverKey(server), () =>
      this.#ctx.rt().extensions.reconnect(session.id, server),
    );
  }

  /** "Turn on" for a server that Claude Code keeps off for the project, the user's click. */
  enable(session: LiveSession, server: string): Promise<McpRead | null> {
    return this.#click(session, serverKey(server), () =>
      this.#ctx.ownSetup(session.id, (confirmed) =>
        this.#ctx.rt().extensions.enable(session.id, server, confirmed),
      ),
    );
  }

  /** One click on a thing: one at a time, its failure kept with it; null: refused, or not confirmed. */
  async #click<T>(
    session: LiveSession,
    key: string,
    run: () => Promise<Result<T> | null>,
  ): Promise<T | null> {
    const part = session.parts.extensions;
    if (part.busy.has(key)) return null;
    part.busy.add(key);
    part.errors.delete(key);
    try {
      const result = await run();
      if (result?.status === 'error') part.errors.set(key, result.error);
      return result?.status === 'ok' ? (result.data ?? (true as T)) : null;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      part.errors.set(key, { kind: 'platform', code: null, message });
      return null;
    } finally {
      part.busy.delete(key);
    }
  }

  // ---- Sign in ----

  /** "Sign in", the user's click: the CLI's own `claude mcp login`, in the browser. */
  async signIn(session: LiveSession, server: string): Promise<boolean> {
    const part = session.parts.extensions;
    this.cancelSignIn(session);
    const started: McpSignIn = { server, phase: 'starting', exitCode: null, error: null };
    part.signIn = started;
    const result = await this.#ctx.ownSetup(session.id, (confirmed) =>
      call(() =>
        this.#ctx
          .rt()
          .extensions.signIn(session.id, server, confirmed, (event) =>
            this.onSignInEvent(session, server, event),
          ),
      ),
    );
    if (result?.status === 'ok') this.#cancel.set(session.id, () => result.data.cancel());
    // It was cancelled, or another one was started meanwhile.
    if (part.signIn?.server !== server || part.signIn.phase !== 'starting') {
      if (part.signIn === null) this.cancelSignIn(session);
      return false;
    }
    if (result === null) part.signIn = null;
    else if (result.status === 'error') part.signIn = { ...started, phase: 'failed', error: result.error };
    else part.signIn = { ...started, phase: 'browser' };
    return result?.status === 'ok';
  }

  /** "In a console", the user's click: the same sign-in, in a console the user drives. */
  async signInConsole(session: LiveSession, server: string, size: TerminalSize): Promise<boolean> {
    const part = session.parts.extensions;
    this.cancelSignIn(session);
    const started: McpSignIn = { server, phase: 'console', exitCode: null, error: null };
    part.signIn = started;
    const result = await this.#ctx.ownSetup(session.id, (confirmed) =>
      call(() => this.#ctx.rt().extensions.signInConsole(session.id, server, confirmed, size)),
    );
    if (part.signIn !== started) {
      if (result?.status === 'ok') result.data.close();
      return false;
    }
    if (result?.status === 'ok') {
      part.signInConsole = result.data;
      return true;
    }
    part.signIn = result === null ? null : { ...started, phase: 'failed', error: result.error };
    return false;
  }

  /**
   * The sign-in's events (the browser's, or the console's terminal events). After the reconnect it
   * is over: the detail shows the server as the reconnect's `mcp_status` reported it, with its own
   * buttons again, and an open Context view follows a server that is still pending.
   */
  onSignInEvent(session: LiveSession, server: string, event: McpSignInEvent): void {
    const part = session.parts.extensions;
    const current = part.signIn;
    if (!current || current.server !== server) return;
    if (event.type === 'exited') {
      this.#cancel.delete(session.id);
      const phase = event.exitCode === 0 ? 'ended' : 'failed';
      part.signIn = { ...current, phase, exitCode: event.exitCode };
      return;
    }
    this.cancelSignIn(session);
    const read: McpRead = { asked: true, nextInMs: event.nextInMs };
    for (const listener of this.#reconnected) listener(session.id, read);
  }

  /** Calls `listener` after every sign-in's reconnect; the returned function stops that. */
  onSignInReconnected(listener: SignInReconnected): () => void {
    this.#reconnected.add(listener);
    return () => this.#reconnected.delete(listener);
  }

  /** Cancel, or the console closed: the sign-in ends. */
  cancelSignIn(session: LiveSession): void {
    const part = session.parts.extensions;
    this.#cancel.get(session.id)?.();
    this.#cancel.delete(session.id);
    part.signInConsole?.close();
    part.signInConsole = null;
    part.signIn = null;
  }

  /**
   * The console's Cancel, Close or Esc. While its CLI runs the sign-in ends. After a 0 the
   * reconnect's word could only come through the console's view: the sign-in is over, and the row
   * shows the server as the reconnect's `mcp_status` reports it. After a failure what it said
   * stays with the row.
   */
  closeConsole(session: LiveSession): void {
    const part = session.parts.extensions;
    const phase = part.signIn?.phase;
    if (phase === 'console' || phase === 'ended') {
      this.cancelSignIn(session);
      return;
    }
    part.signInConsole?.close();
    part.signInConsole = null;
  }

  onEvent(session: LiveSession, event: ChatEvent): void {
    const part = session.parts.extensions;
    switch (event.type) {
      case 'commands':
        session.init = { ...(session.init ?? emptyInit()), commands: event.commands };
        break;
      case 'init':
        if (event.reset) break;
        part.loaded = event.loaded;
        part.initAt = event.ts;
        break;
      case 'catalog':
        part.catalog = event.catalog;
        break;
      case 'extensionChoices':
        part.choices = event.choices;
        part.pending = event.pending;
        // A skill goes to the running process at once.
        part.launched = { ...part.launched, skillsOff: event.choices.skillsOff };
        break;
      case 'processStarted':
        // A launch writes every choice: nothing is pending for the new process.
        part.launched = part.choices;
        part.pending = false;
        break;
      case 'pluginsReloaded': {
        const plugins = event.plugins;
        if (!part.loaded || !plugins) break;
        const failed = part.loaded.pluginErrors.filter(
          (e) => event.errorCount > 0 && !plugins.some((p) => p.name === e.plugin || p.id === e.plugin),
        );
        part.loaded = { ...part.loaded, plugins, pluginErrors: failed };
        break;
      }
      case 'mcpStatus':
        part.servers = event.servers;
        part.serversAt = event.ts;
        break;
      default:
        break;
    }
  }
}
