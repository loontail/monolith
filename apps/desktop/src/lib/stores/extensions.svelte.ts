// What a chat's CLI has loaded, a sub-store of the session store (W2-00b; W3-02a,
// docs/design/extensions.md): the `/` menu's commands (`commandsChanged`), init's plugins,
// load errors, skills and agents, the `initialize` catalog, and the MCP servers as the
// latest `mcp_status` reported them. Shown only; nothing here runs on its own (C4):
// `viewRead` is called only by an open, visible Extensions view (`McpReads`), the MCP
// actions only from their buttons.
//
// W3-02b: the chat's own extension choices (from `extensionChoicesChanged`, which the chat's
// history replays), the plugins its account has installed (read once when the tab opens),
// and the two dialogs a choice may open: a plugin reload Claude Code held ("Apply now" or "At
// the next start") and the restart for choices only a launch applies. Every change is a click.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import {
  EMPTY_CHOICES,
  type ChatEvent,
  type ExtensionChoices,
  type LoadedInit,
  type McpServerView,
  type SessionCatalog,
} from '$lib/chat/events';
import { loadedNames, type LoadedNames } from '$lib/extensions/model';
import { Gate, READ_MS, type UserEvent } from '$lib/gate.svelte';
import { call } from '$lib/runtime';
import type {
  CacheImpact,
  ChoiceAnswer,
  CommandError,
  ExtensionChange,
  InstalledPlugin,
  McpRead,
  McpSignInEvent,
  ReloadWhat,
  Result,
  SessionId,
} from '$lib/runtime';
import { emptyInit, type SessionPart, type SessionsContext } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/** One chat's MCP sign-in, as its dialog shows it. */
export interface McpSignIn {
  server: string;
  /** `ownSetup`: the adopted default login asks once more before anything starts (D5). */
  phase: 'starting' | 'ownSetup' | 'browser' | 'ended' | 'reconnected' | 'failed';
  exitCode: number | null;
  /** The server's status after the reconnect. */
  status: string | null;
  error: CommandError | null;
  /** The user confirmed that it changes their own setup. */
  confirmed: boolean;
  /** The question's button: a double-click never answers it. */
  gate: Gate;
}

/** A server's switch that waits for "This changes your own Claude Code setup" (D5). */
export interface McpToggleAsk {
  readonly server: string;
  readonly enabled: boolean;
  /** The question's button: a double-click never answers it. */
  readonly gate: Gate;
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
  /** The question a server's switch asks on the adopted default login, while it is open. */
  toggleAsk = $state.raw<McpToggleAsk | null>(null);
  /** W3-02b: the chat's own extension choices (what its next start writes). */
  choices = $state.raw<ExtensionChoices>(EMPTY_CHOICES);
  /** The running process lacks some choices ("Apply now" restarts it). */
  pending = $state(false);
  /** The plugins the account has installed (`plugin list --json`), once read; null before. */
  installed = $state.raw<InstalledPlugin[] | null>(null);
  installedError = $state.raw<CommandError | null>(null);
  /** A plugin reload Claude Code held: the dialog asks "Apply now" or "At the next start". */
  held = $state.raw<CacheImpact | null>(null);
  /** The restart dialog ("Apply now" for choices only a launch applies) is open. */
  restartAsk = $state(false);
  /** Choices with a click on its way (`plugin:<id>`, `skill:<name>`, …). */
  readonly choosing = new SvelteSet<string>();
  /** Why the last click of a choice, a reload or the restart failed. */
  choiceError = $state.raw<CommandError | null>(null);
  /** A reload or the restart is on its way. */
  working = $state<ReloadWhat | 'restart' | null>(null);
  /** What the chat's first init in this window listed (rule 11's "new in this chat" marks). */
  baseline = $state.raw<LoadedNames | null>(null);
}

/** The key of a choice in `choosing`. */
export function choiceKey(change: ExtensionChange): string {
  switch (change.kind) {
    case 'plugin':
      return `plugin:${change.id}`;
    case 'connectors':
      return 'connectors';
    case 'outputStyle':
      return 'outputStyle';
    default:
      return `${change.kind}:${change.name}`;
  }
}

export class ExtensionsStore implements SessionPart {
  readonly #ctx: SessionsContext;
  /** Cancels the running browser sign-in per chat. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not shown
  readonly #cancel = new Map<SessionId, () => void>();
  readonly #now: (() => number) | undefined;

  /** `now`: a clock in ms (tests pass their own). */
  constructor(ctx: SessionsContext, now?: () => number) {
    this.#ctx = ctx;
    this.#now = now;
  }

  /**
   * The read of an open Extensions view (D1): `opened` when it opens, then the follow-ups the
   * answer's `nextInMs` asks for. Only `McpReads` calls it, for a view the user opened and sees.
   */
  async viewRead(id: SessionId, opened: boolean): Promise<McpRead | null> {
    const result = await call(() => this.#ctx.rt().extensions.view(id, opened));
    return result.status === 'ok' ? result.data : null;
  }

  /**
   * Turn off / Turn on, the user's click: the server off or on for this chat (W3-02b), and in
   * the running CLI while `MCP_TOGGLE_LIVE` (`mcp_toggle`). Returns the open view's next read. On
   * the adopted default login the core refuses it until the user confirmed it (`confirmToggle`).
   */
  toggle(session: LiveSession, server: string, enabled: boolean): Promise<McpRead | null> {
    return this.#toggle(session, server, enabled, false);
  }

  /** "This changes your own Claude Code setup outside Monolith": yes (its own click). */
  async confirmToggle(session: LiveSession, event: UserEvent): Promise<McpRead | null> {
    const part = session.parts.extensions;
    const ask = part.toggleAsk;
    if (!ask?.gate.takes(event)) return null;
    part.toggleAsk = null;
    return this.#toggle(session, ask.server, ask.enabled, true);
  }

  /** The question closed without an answer: nothing changed. */
  closeToggle(session: LiveSession): void {
    session.parts.extensions.toggleAsk = null;
  }

  async #toggle(
    session: LiveSession,
    server: string,
    enabled: boolean,
    confirmed: boolean,
  ): Promise<McpRead | null> {
    const part = session.parts.extensions;
    return this.#click(session, server, async () => {
      const r = await this.#ctx.rt().extensions.toggle(session.id, server, enabled, confirmed);
      if (r.status === 'ok') {
        this.#took(session, r.data);
        return { status: 'ok', data: r.data.mcp ?? null };
      }
      if (confirmed || r.error.code !== 'ownSetupConfirm') return r;
      const gate = new Gate(READ_MS, this.#now);
      gate.show();
      part.toggleAsk = { server, enabled, gate };
      return { status: 'ok', data: null };
    });
  }

  /** The chat's choices after an answer (the event that follows says the same). */
  #took(session: LiveSession, answer: ChoiceAnswer): void {
    const part = session.parts.extensions;
    part.choices = answer.choices;
    part.pending = answer.pending;
    if (answer.applied === 'held')
      part.held = answer.cacheImpact ?? { serversAdded: [], serversRemoved: [], lspToolChange: null };
  }

  /**
   * One per-chat choice, the user's click (W3-02b). A plugin reload Claude Code holds opens
   * the held dialog (`part.held`); nothing else happens until the user picks there.
   */
  async choose(session: LiveSession, change: ExtensionChange): Promise<ChoiceAnswer | null> {
    const part = session.parts.extensions;
    const key = choiceKey(change);
    if (part.choosing.has(key)) return null;
    part.choosing.add(key);
    part.choiceError = null;
    const result = await call(() => this.#ctx.rt().extensions.choose(session.id, change));
    part.choosing.delete(key);
    if (result.status === 'error') {
      part.choiceError = result.error;
      return null;
    }
    this.#took(session, result.data);
    return result.data;
  }

  /** The installed plugins, read when an Extensions view opens (once per open). */
  async loadInstalled(session: LiveSession): Promise<void> {
    const part = session.parts.extensions;
    const result = await call(() => this.#ctx.rt().extensions.plugins(session.id));
    if (result.status === 'error') {
      part.installedError = result.error;
      return;
    }
    part.installedError = null;
    part.installed = result.data;
  }

  /** Reload, the user's click (plugins hold: a reload that costs the cache asks first). */
  async reload(session: LiveSession, what: ReloadWhat): Promise<boolean> {
    return this.#reload(session, what, what === 'plugins');
  }

  async #reload(session: LiveSession, what: ReloadWhat, hold: boolean): Promise<boolean> {
    const part = session.parts.extensions;
    if (part.working) return false;
    part.working = what;
    part.choiceError = null;
    const result = await call(() => this.#ctx.rt().extensions.reload(session.id, what, hold));
    part.working = null;
    if (result.status === 'error') {
      part.choiceError = result.error;
      return false;
    }
    if (result.data.held)
      part.held = result.data.cacheImpact ?? { serversAdded: [], serversRemoved: [], lspToolChange: null };
    return true;
  }

  /**
   * The held dialog's answer, the user's click: "Apply now" reloads without the hold (the next
   * message re-reads the conversation without its cache); "At the next start" leaves it there.
   */
  async answerHeld(session: LiveSession, now: boolean): Promise<void> {
    const part = session.parts.extensions;
    if (!now) {
      part.held = null;
      return;
    }
    if (await this.#reload(session, 'plugins', false)) part.held = null;
  }

  /** "Apply now" for choices only a launch applies: the restart dialog's click. */
  async restart(session: LiveSession): Promise<boolean> {
    const part = session.parts.extensions;
    if (part.working) return false;
    part.working = 'restart';
    part.choiceError = null;
    const result = await call(() => this.#ctx.rt().extensions.restart(session.id));
    part.working = null;
    if (result.status === 'error') {
      part.choiceError = result.error;
      return false;
    }
    part.restartAsk = false;
    part.pending = false;
    return true;
  }

  /** Reconnect (`mcp_reconnect`), the user's click. */
  async reconnect(session: LiveSession, server: string): Promise<McpRead | null> {
    return this.#click(session, server, () => this.#ctx.rt().extensions.reconnect(session.id, server));
  }

  async #click(
    session: LiveSession,
    server: string,
    run: () => Promise<Result<McpRead | null>>,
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

  /**
   * "Sign in" (the user's click): the CLI's own `claude mcp login` in the browser. On the adopted
   * default login the core refuses it until the user confirmed it (`confirmSignIn`).
   */
  signIn(session: LiveSession, server: string): Promise<boolean> {
    return this.#signIn(session, server, false);
  }

  /** "This changes your own Claude Code setup outside Monolith": yes (its own click). */
  async confirmSignIn(session: LiveSession, event: UserEvent): Promise<boolean> {
    const current = session.parts.extensions.signIn;
    if (current?.phase !== 'ownSetup' || !current.gate.takes(event)) return false;
    return this.#signIn(session, current.server, true);
  }

  async #signIn(session: LiveSession, server: string, confirmed: boolean): Promise<boolean> {
    const part = session.parts.extensions;
    this.#cancel.get(session.id)?.();
    const gate = new Gate(READ_MS, this.#now);
    const fresh = { server, exitCode: null, status: null, error: null, confirmed, gate };
    part.signIn = { ...fresh, phase: 'starting' };
    const onEvent = (event: McpSignInEvent): void => this.onSignInEvent(session, server, event);
    const result = await call(() => this.#ctx.rt().extensions.signIn(session.id, server, confirmed, onEvent));
    if (result.status === 'error') {
      // The dialog was closed meanwhile: nothing to ask.
      if (part.signIn?.gate !== gate) return false;
      const asks = !confirmed && result.error.code === 'ownSetupConfirm';
      if (asks) gate.show();
      part.signIn = asks
        ? { ...fresh, phase: 'ownSetup' }
        : { ...fresh, phase: 'failed', error: result.error };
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
        part.baseline ??= loadedNames(event.loaded, event.mcpServers);
        break;
      case 'catalog':
        part.catalog = event.catalog;
        break;
      case 'extensionChoices':
        part.choices = event.choices;
        part.pending = event.pending;
        break;
      case 'processStarted':
        // A launch writes every choice: nothing is pending for the new process.
        part.pending = false;
        break;
      case 'extensionsReloaded':
        if (event.what === 'plugins' && !event.held) part.pending = false;
        if (event.what === 'outputStyles' && part.catalog && event.outputStyles)
          part.catalog = {
            ...part.catalog,
            outputStyle: event.outputStyle,
            outputStyles: event.outputStyles,
          };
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
