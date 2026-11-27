// One hosted language server for one folder (W4-10): its LSPClient, the transport over the
// host channel, its open files, and its lifecycle.
//
// - Start: `lsp_start` (the gates are Rust's: trust, the Review of a program inside the folder).
//   A server that was
//   already running (the webview reloaded) is stopped and started fresh, since a new client
//   cannot take over another client's session (`initialize` runs once per process).
// - `initialize` and `initialized` are lsp-client's; `shutdown` and `exit` are sent here before
//   `lsp_stop`.
// - A crash restarts the server once by itself; after a second one it stays down and the UI
//   offers Restart (a click).
// - The last file closing stops the server after an idle delay (C4 does not apply: this
//   writes nothing anywhere, it only ends a process Monolith started).
// - Diagnostics: what the server pushes, and where it offers pull diagnostics what the client asks
//   for after each change (diagnostics.ts), go together to the editor and the Problems list.

import { LSPClient, type LSPClientExtension } from '@codemirror/lsp-client';
import type { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { CommandError } from '$lib/runtime/types';
import { type DiagnosticReport, ServerDiagnostics } from './diagnostics';
import type { HostEvent, LaunchPreview, LspFolder, LspHostPort } from './port';
import { plainHtml } from './plain';
import type { ProblemSource, ProblemsStore } from './problems.svelte';
import type { ApplyWorkspaceEditResult, PublishDiagnosticsParams, WorkspaceEdit } from './protocol';
import { type RequestDeps, serverRequests } from './requests';
import { HostTransport } from './transport';
import { fileUri } from './uri';
import { MonolithWorkspace, type LspBuffer } from './workspace';

export type ServerStatus = 'starting' | 'running' | 'restarting' | 'crashed' | 'stopped' | 'failed';

/** The last file closed: the server stops after this long without one. */
export const IDLE_MS = 3 * 60 * 1000;
/** `shutdown` gets this long before the process is ended anyway. */
export const SHUTDOWN_MS = 2000;
/** Requests wait this long (servers index large folders before they answer). */
export const REQUEST_TIMEOUT_MS = 30000;
/** What a server asked to show is kept to this many messages, newest last. */
export const MESSAGES_KEPT = 50;

/** A `window/showMessage` or `window/showMessageRequest`: kept for Output, never put on screen by itself. */
export interface ServerMessage {
  /** LSP's MessageType: 1 error, 2 warning, 3 info, 4 log. */
  type: number;
  text: string;
}

export interface ServerDeps {
  port: () => LspHostPort;
  problems: ProblemsStore;
  /** The URI's tab target (the guard), for the Problems list. */
  resolve: ProblemSource['resolve'];
  displayFile(uri: string): Promise<EditorView | null>;
  /** The editor extensions of this server's buffers (features.ts), given the server. */
  extensions(server: LspServer): (Extension | LSPClientExtension)[];
  /** Server requests' UI (tabs, the link dialog). */
  requests: Pick<RequestDeps, 'openFile' | 'openExternal'>;
  /** The plan, preview and apply of an edit (the editor's edit flow). */
  previewEdit(server: LspServer, edit: WorkspaceEdit, label: string): Promise<ApplyWorkspaceEditResult>;
  /** The status changed (the clients reconfigure their buffers). */
  changed(server: LspServer): void;
}

/** `initializationOptions` for servers that need them (docs/design/lsp.md §3, notes). */
export function initializationOptions(preview: LaunchPreview): unknown {
  const launch = preview.launch;
  if (launch.server === 'typescript-language-server' && launch.source === 'managed') {
    // The install's own TypeScript, not the project's (a project's TypeScript is repository
    // code, C10): `<install>\node_modules\typescript\lib`.
    const script = launch.args[0] ?? '';
    const at = script.replaceAll('/', '\\').toLowerCase().lastIndexOf('\\node_modules\\');
    if (at > 0) return { tsserver: { path: `${script.slice(0, at)}\\node_modules\\typescript\\lib` } };
  }
  // The same: not the project's Svelte, and its svelte.config.js does not run.
  if (launch.server === 'svelte-language-server') return { isTrusted: false };
  return undefined;
}

/** Marks a `publishDiagnostics` this client delivers itself (never on the wire). */
const DELIVERED = '__monolithDelivered';
type Delivered = Record<typeof DELIVERED, boolean>;

export class LspServer {
  readonly key: string;
  readonly folder: LspFolder;
  readonly folderPath: string;
  readonly language: string;
  readonly preview: LaunchPreview;
  readonly client: LSPClient;
  readonly workspace: MonolithWorkspace;
  status = $state<ServerStatus>('starting');
  error = $state<string | null>(null);
  /** How often it ended by itself since the user last started it. */
  crashes = $state(0);
  /** What it asked to show, for its Output (in memory only). */
  messages: ServerMessage[] = [];
  hostId = $state<string | null>(null);
  readonly #deps: ServerDeps;
  readonly #source: ProblemSource;
  readonly #diagnostics: ServerDiagnostics;
  #transport: HostTransport | null = null;
  /** Automatic restarts used since the last start the user made. */
  #restarts = 0;
  #stopping = false;
  #solicited: string | null = null;
  #idle: ReturnType<typeof setTimeout> | null = null;
  #generation = 0;

  constructor(key: string, language: string, folder: LspFolder, preview: LaunchPreview, deps: ServerDeps) {
    this.key = key;
    this.language = language;
    this.folder = folder;
    this.folderPath = preview.folder;
    this.preview = preview;
    this.#deps = deps;
    this.#source = {
      key,
      name: preview.launch.name,
      projectId: folder.projectId,
      folder: preview.folder,
      resolve: (uri) => deps.resolve(uri),
    };
    let workspace: MonolithWorkspace | null = null;
    this.client = new LSPClient({
      rootUri: fileUri(preview.folder),
      initializationOptions: initializationOptions(preview),
      timeout: REQUEST_TIMEOUT_MS,
      // lsp-client writes documentation through innerHTML: only escaped text reaches it (§9.2).
      sanitizeHTML: plainHtml,
      workspace: (client) =>
        (workspace = new MonolithWorkspace(client, { displayFile: (uri) => deps.displayFile(uri) })),
      notificationHandlers: {
        // Server messages are content: not echoed to the console (brief §9.5).
        'window/logMessage': () => true,
        // Kept for Output, never put on screen by itself (2.15: no popup without a click behind it);
        // lsp-client's own handler would open a panel over the first editor.
        'window/showMessage': (_client, params: { type?: unknown; message?: unknown } | null) => {
          if (typeof params?.message === 'string')
            this.said(typeof params.type === 'number' ? params.type : 3, params.message);
          return true;
        },
        'textDocument/publishDiagnostics': (_client, params: PublishDiagnosticsParams) => {
          // What this client delivers itself (the server's pushed and pulled lists together) goes on
          // to lsp-client's own handler, which marks the open editor.
          if ((params as Partial<Delivered> | null)?.[DELIVERED] === true) return false;
          if (params && typeof params.uri === 'string' && Array.isArray(params.diagnostics))
            this.#diagnostics.pushed(params.uri, params.diagnostics, params.version ?? null);
          return true;
        },
      },
      unhandledNotification: () => undefined,
      extensions: deps.extensions(this),
    });
    this.workspace = workspace as unknown as MonolithWorkspace;
    this.#diagnostics = new ServerDiagnostics({
      pulls: () =>
        this.running &&
        !!(this.client.serverCapabilities as Record<string, unknown> | null)?.diagnosticProvider,
      ask: (uri, previousResultId) =>
        this.client
          .request<unknown, DiagnosticReport | null>('textDocument/diagnostic', {
            textDocument: { uri },
            ...(previousResultId === null ? {} : { previousResultId }),
          })
          .catch(() => null),
      deliver: (uri, diagnostics, version) => {
        deps.problems.publish(this.#source, uri, diagnostics);
        const params = { uri, diagnostics, ...(version === null ? {} : { version }), [DELIVERED]: true };
        this.#transport?.receive(
          JSON.stringify({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params }),
        );
      },
    });
  }

  get name(): string {
    return this.preview.launch.name;
  }

  get running(): boolean {
    return this.status === 'running';
  }

  #set(status: ServerStatus, error: string | null = null): void {
    this.status = status;
    this.error = error;
    this.#deps.changed(this);
  }

  /** Starts the process and the protocol session; false when either failed. */
  async start(): Promise<boolean> {
    this.#stopping = false;
    this.#set(this.status === 'restarting' ? 'restarting' : 'starting');
    const generation = ++this.#generation;
    const port = this.#deps.port();
    let transport: HostTransport | null = null;
    // Only the newest process of this start speaks: an attached one's late messages and its
    // exit (it is stopped below) must not look like this server's.
    let attempt = 0;
    const onMessage = (n: number) => (body: ArrayBuffer) => {
      if (n === attempt) transport?.receive(body);
    };
    const onEvent = (n: number) => (event: HostEvent) => {
      if (n === attempt && generation === this.#generation) this.#ended(event);
    };
    attempt = 1;
    let started = await port.start(this.language, this.folder, onMessage(1), onEvent(1));
    if (started.status === 'ok' && started.data.attached) {
      // Another client's session (the webview reloaded): start over.
      attempt = 2;
      await port.stop(started.data.hostId);
      started = await port.start(this.language, this.folder, onMessage(2), onEvent(2));
    }
    if (generation !== this.#generation) {
      // A newer start (or a stop) took over meanwhile.
      if (started.status === 'ok') void port.stop(started.data.hostId);
      return false;
    }
    if (started.status !== 'ok') {
      this.#set('failed', started.error.message || started.error.code || started.error.kind);
      return false;
    }
    const hostId = started.data.hostId;
    this.hostId = hostId;
    transport = new HostTransport(
      hostId,
      port,
      serverRequests({
        rootUri: fileUri(this.folderPath),
        folderName: this.folderPath.split('\\').pop() ?? this.folderPath,
        solicited: () => this.#solicited,
        preview: (edit, label) => this.#deps.previewEdit(this, edit, label),
        showMessage: (type, text) => this.said(type, text),
        refreshDiagnostics: () => this.#diagnostics.refresh(),
        ...this.#deps.requests,
      }),
      (e: CommandError) => {
        if (e.code === 'notRunning' || e.code === 'unknownHost') transport?.close();
      },
      (message) => this.#diagnostics.sent(message),
    );
    this.#transport = transport;
    if (this.client.connected) this.client.disconnect();
    this.client.connect(transport);
    try {
      await this.client.initializing;
    } catch (e) {
      if (generation === this.#generation)
        this.#set('failed', `initialize: ${(e as { message?: string })?.message ?? String(e)}`);
      return false;
    }
    if (generation !== this.#generation || transport.closed) return false;
    this.#set('running');
    return true;
  }

  /** The process ended (the host's event). */
  #ended(event: HostEvent): void {
    this.#transport?.close();
    this.#diagnostics.clear();
    this.#deps.problems.clear(this.key);
    if (this.#stopping) {
      this.#set('stopped');
      return;
    }
    const why =
      event.kind === 'failed'
        ? `${event.code}: ${event.message}`
        : `exited with code ${event.code ?? 'unknown'}`;
    this.crashes++;
    if (this.#restarts < 1) {
      this.#restarts++;
      this.#set('restarting', why);
      void this.start();
      return;
    }
    this.#set('crashed', why);
  }

  /** Restart (the user's click): a fresh process, with one automatic restart again. */
  async restart(): Promise<boolean> {
    await this.stop();
    this.#restarts = 0;
    this.crashes = 0;
    return this.start();
  }

  /** `shutdown`, `exit`, then `lsp_stop` (which ends the job after a grace period). */
  async stop(): Promise<void> {
    this.#stopping = true;
    this.#cancelIdle();
    const transport = this.#transport;
    const hostId = this.hostId;
    if (transport && !transport.closed && this.status === 'running') {
      const shutdown = this.client.request('shutdown', null).catch(() => undefined);
      await Promise.race([shutdown, new Promise((r) => setTimeout(r, SHUTDOWN_MS))]);
      try {
        transport.send(JSON.stringify({ jsonrpc: '2.0', method: 'exit' }));
      } catch {
        // Already gone.
      }
      await transport.flushed();
    }
    transport?.close();
    if (this.client.connected) this.client.disconnect();
    if (hostId) await this.#deps.port().stop(hostId);
    this.#diagnostics.clear();
    this.#deps.problems.clear(this.key);
    if (this.status !== 'stopped') this.#set('stopped');
  }

  /** A buffer of this server's language opened in its folder. */
  add(uri: string, languageId: string, buffer: LspBuffer): void {
    this.#cancelIdle();
    this.workspace.add(uri, languageId, buffer);
  }

  /** The buffer's tab closed; the last one starts the idle stop. */
  remove(buffer: LspBuffer, onIdle: () => void): void {
    this.workspace.remove(buffer);
    if (this.workspace.files.length > 0) return;
    this.#cancelIdle();
    this.#idle = setTimeout(() => {
      this.#idle = null;
      if (this.workspace.files.length === 0) void this.stop().then(onIdle);
    }, IDLE_MS);
  }

  /** Its language was switched off: it ends now when no other one uses it. */
  async stopUnused(onStopped: () => void): Promise<void> {
    if (this.workspace.files.length > 0) return;
    this.#cancelIdle();
    await this.stop();
    onStopped();
  }

  #cancelIdle(): void {
    if (this.#idle) clearTimeout(this.#idle);
    this.#idle = null;
  }

  /** Runs a command the user picked, with this server's `applyEdit` solicited meanwhile. */
  async solicit<T>(label: string, fn: () => Promise<T>): Promise<T> {
    this.#solicited = label;
    try {
      return await fn();
    } finally {
      this.#solicited = null;
    }
  }

  /** A message the server asked to show: kept for Output, at most `MESSAGES_KEPT`. */
  said(type: number, text: string): void {
    this.messages.push({ type, text: text.length > 4000 ? `${text.slice(0, 4000)}…` : text });
    if (this.messages.length > MESSAGES_KEPT) this.messages.splice(0, this.messages.length - MESSAGES_KEPT);
  }

  /** The server's stderr (the Output dialog), from memory. */
  async output(): Promise<string> {
    if (!this.hostId) return '';
    const r = await this.#deps.port().output(this.hostId);
    return r.status === 'ok' ? r.data : '';
  }
}
