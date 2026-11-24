// What a chat's CLI has loaded, a sub-store of the session store (W2-00b; W3-02a,
// docs/design/extensions.md): the `/` menu's commands (`commandsChanged`), init's plugins,
// load errors, skills and agents, the `initialize` catalog, and the MCP servers as the
// latest `mcp_status` reported them. Shown only; nothing here runs on its own (C4):
// `viewRead` is called only by an open, visible Extensions view (`McpReads`), the MCP
// actions only from their buttons.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { ChatEvent, LoadedInit, McpServerView, SessionCatalog } from '$lib/chat/events';
import { call } from '$lib/runtime';
import type { CommandError, McpRead, McpSignInEvent, Result, SessionId } from '$lib/runtime';
import { emptyInit, type SessionPart, type SessionsContext } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/** One chat's MCP sign-in, as its dialog shows it. */
export interface McpSignIn {
  server: string;
  phase: 'starting' | 'browser' | 'ended' | 'reconnected' | 'failed';
  exitCode: number | null;
  /** The server's status after the reconnect. */
  status: string | null;
  error: CommandError | null;
}

/** One chat's extension state (`session.parts.extensions`). */
export class SessionExtensions {
  /** Init's plugins, load errors, skills, agents and output style (the latest init). */
  loaded = $state.raw<LoadedInit | null>(null);
  /** When the latest init came (its MCP servers are `session.init.mcpServers`). */
  initAt = $state(0);
  /** The `initialize` catalog of the latest process. */
  catalog = $state.raw<SessionCatalog | null>(null);
  /** The latest `mcp_status` rows, and when they came (null before any). */
  servers = $state.raw<McpServerView[] | null>(null);
  serversAt = $state<number | null>(null);
  /** Servers with a click on its way (Turn off, Reconnect). */
  readonly busy = new SvelteSet<string>();
  /** Why a server's last click failed. */
  readonly errors = new SvelteMap<string, CommandError>();
  /** The MCP sign-in of this chat, while its dialog is open. */
  signIn = $state.raw<McpSignIn | null>(null);
}

export class ExtensionsStore implements SessionPart {
  readonly #ctx: SessionsContext;
  /** Cancels the running browser sign-in per chat. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not shown
  readonly #cancel = new Map<SessionId, () => void>();

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

  /**
   * The read of an open Extensions view (D1): `opened` when it opens, then the follow-ups the
   * answer's `nextInMs` asks for. Only `McpReads` calls it, for a view the user opened and sees.
   */
  async viewRead(id: SessionId, opened: boolean): Promise<McpRead | null> {
    const result = await call(() => this.#ctx.rt().extensions.view(id, opened));
    return result.status === 'ok' ? result.data : null;
  }

  /** Turn off / Turn on (`mcp_toggle`), the user's click. Returns the answer, or null. */
  async toggle(session: LiveSession, server: string, enabled: boolean): Promise<McpRead | null> {
    return this.#click(session, server, () => this.#ctx.rt().extensions.toggle(session.id, server, enabled));
  }

  /** Reconnect (`mcp_reconnect`), the user's click. */
  async reconnect(session: LiveSession, server: string): Promise<McpRead | null> {
    return this.#click(session, server, () => this.#ctx.rt().extensions.reconnect(session.id, server));
  }

  async #click(
    session: LiveSession,
    server: string,
    run: () => Promise<Result<McpRead>>,
  ): Promise<McpRead | null> {
    const part = session.parts.extensions;
    if (part.busy.has(server)) return null;
    part.busy.add(server);
    part.errors.delete(server);
    const result = await call(run);
    part.busy.delete(server);
    if (result.status === 'error') {
      part.errors.set(server, result.error);
      return null;
    }
    return result.data;
  }

  /** "Sign in" (the user's click): the CLI's own `claude mcp login` in the browser. */
  async signIn(session: LiveSession, server: string): Promise<boolean> {
    const part = session.parts.extensions;
    this.#cancel.get(session.id)?.();
    part.signIn = { server, phase: 'starting', exitCode: null, status: null, error: null };
    const onEvent = (event: McpSignInEvent): void => this.onSignInEvent(session, server, event);
    const result = await call(() => this.#ctx.rt().extensions.signIn(session.id, server, onEvent));
    if (result.status === 'error') {
      part.signIn = { server, phase: 'failed', exitCode: null, status: null, error: result.error };
      return false;
    }
    this.#cancel.set(session.id, () => result.data.cancel());
    if (part.signIn?.server === server && part.signIn.phase === 'starting')
      part.signIn = { ...part.signIn, phase: 'browser' };
    return true;
  }

  /** The sign-in's events (the browser's, or the console's terminal events). */
  onSignInEvent(session: LiveSession, server: string, event: McpSignInEvent): void {
    const part = session.parts.extensions;
    const current = part.signIn;
    if (!current || current.server !== server) return;
    if (event.type === 'exited') {
      this.#cancel.delete(session.id);
      part.signIn = {
        ...current,
        phase: event.exitCode === 0 ? 'ended' : 'failed',
        exitCode: event.exitCode,
      };
    } else part.signIn = { ...current, phase: 'reconnected', status: event.status };
  }

  /** Cancel, or the switch to the console: the browser sign-in ends. */
  cancelSignIn(session: LiveSession): void {
    this.#cancel.get(session.id)?.();
    this.#cancel.delete(session.id);
  }

  /** The dialog closed. */
  closeSignIn(session: LiveSession): void {
    this.cancelSignIn(session);
    session.parts.extensions.signIn = null;
  }

  onEvent(session: LiveSession, event: ChatEvent): void {
    const part = session.parts.extensions;
    switch (event.type) {
      case 'commands':
        session.init = { ...(session.init ?? emptyInit()), commands: event.commands };
        break;
      case 'init':
        part.loaded = event.loaded;
        part.initAt = event.ts;
        break;
      case 'catalog':
        part.catalog = event.catalog;
        break;
      case 'mcpStatus':
        part.servers = event.servers;
        part.serversAt = event.ts;
        break;
      default:
        break;
    }
  }
}
