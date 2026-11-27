// The editor's language servers (W4-10; files-editor.md 2.15, 5.5): which server serves an open
// file, and the servers' lifecycle.
//
// When a buffer's language is known (editor/buffer.ts, BUFFER_SERVICES) and the language is on
// (Settings, Editor and terminal: its switch or its Install is the consent to run its server):
//   1. the folder is the project's, or the worktree's (the chat folder), never an added
//      folder, an attachment or a picked file;
//   2. `lsp_launch_preview` says what would start and whether the folder is trusted. Untrusted:
//      nothing starts, and the file's strip offers Trust this folder. A program that lies in the
//      folder itself is repository code: it waits for the user's Review of exactly its command
//      line (strip 14, `lsp_confirm_start`). Anything else starts at once (one server per launch
//      and folder, shared by its languages);
//   3. the buffer gets the server's extensions (features.ts) and opens on the server.
// A language that is switched off ends the servers no other language uses; one whose server was
// updated starts anew, with the files of every language on that server; a folder that is trusted,
// or installed for, is looked at again. Nothing here shows a notice that no click of the user is
// behind.

import { SvelteMap } from 'svelte/reactivity';
import type { EditorView } from '@codemirror/view';
import { getIndentUnit, indentUnit } from '@codemirror/language';
import type { RootInfo, WsScope } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import { i18n } from '$lib/i18n/index.svelte';
import { app, layout, links, lsp, notices, sessions, settings, worktrees } from '$lib/stores';
import { parseOpenedText, workspace } from '$lib/workspace';
import type { Buffer } from '$lib/workspace/editor/buffer';
import { EDIT_MAX_BYTES } from '$lib/workspace/editor/setup';
import { files } from '$lib/workspace/files';
import { jumps, openFile } from '$lib/workspace/open';
import { activeLsp } from './active.svelte';
import { applyPlan, bufferChanges, type EditBuffer, type EditHost, planEdit, type Refusal } from './edits';
import { clientExtensions, type FeatureHost, lspSlot, serves } from './features';
import { servedLanguage, type ServedLanguage } from './languages';
import { hostPort, type LaunchPreview, type LspFolder } from './port';
import { problems } from './problems.svelte';
import { referenceOrder, references, type ReferenceItem } from './references.svelte';
import type { LanguageHealth } from './rows';
import type { ApplyWorkspaceEditResult, CodeAction, Location, TextEdit, WorkspaceEdit } from './protocol';
import { LspServer } from './server.svelte';
import { languageSettings } from './settings.svelte';
import { lspUi } from './ui.svelte';
import { fileUri, joinWin, uriKey, uriPath, within } from './uri';

/** What a folder's language server is doing for the editor. */
export type FolderState =
  | { kind: 'checking' }
  /** Its server is not installed (Settings, Editor and terminal offers Install). */
  | { kind: 'notConfigured'; message: string }
  /** Its language is switched off (Settings). */
  | { kind: 'off' }
  /** The folder has no Monolith trust: no server starts (C10; strip 13). */
  | { kind: 'untrusted'; preview: LaunchPreview }
  /** Its program lies in the folder: it waits for the user's Review (strip 14). */
  | { kind: 'needsReview'; preview: LaunchPreview }
  /** It could not be looked at, or its Start failed: it never ran. */
  | { kind: 'error'; code: string; message: string }
  | { kind: 'server'; server: LspServer };

/** States that are looked at again after an install, a switch or a trust. */
function again(state: FolderState): boolean {
  return (
    state.kind === 'notConfigured' ||
    state.kind === 'off' ||
    state.kind === 'error' ||
    state.kind === 'untrusted'
  );
}

interface Entry {
  key: string;
  served: ServedLanguage;
  folder: LspFolder;
  buffers: Set<Buffer>;
}

interface Attached {
  served: ServedLanguage;
  entry: string | null;
  uri: string;
  /** The buffer's editor has the server's features now. */
  on: boolean;
}

const notConfiguredCodes = new Set(['notInstalled', 'unknownLanguage', 'runtimeMissing']);
/** A Review's Start refused for these: the folder is looked at again (`#evaluate`). */
const lookedAtAnew = new Set(['launchChanged', 'notNeeded', 'trustRequired', 'switchedOff']);

const t = i18n.t;

/** A reference list reads the lines of at most this many files that are not open. */
const REFERENCE_FILES = 32;

/** The language's server folder for a file tab: the project's, or the worktree's. */
export async function folderOf(scope: WsScope, root: RootInfo): Promise<LspFolder | null> {
  if (root.kind !== 'project' && root.kind !== 'worktree' && root.kind !== 'chatCwd') return null;
  if (scope.kind === 'chat') {
    const session = app.chat(scope.id)?.session;
    if (!session) return null;
    if (root.kind === 'project')
      return session.worktreeId ? null : { projectId: session.projectId, worktreeId: null };
    return session.worktreeId ? { projectId: session.projectId, worktreeId: session.worktreeId } : null;
  }
  if (root.kind === 'project') return { projectId: scope.id, worktreeId: null };
  await worktrees.ensure();
  const w = [...worktrees.byId.values()].find(
    (x) => x.projectId === scope.id && x.path.toLowerCase() === root.path.toLowerCase(),
  );
  return w ? { projectId: scope.id, worktreeId: w.id } : null;
}

/** A buffer as an edit target. */
function editBuffer(b: Buffer): EditBuffer {
  return {
    get text() {
      return b.state.doc;
    },
    get writable() {
      return b.doc.writable;
    },
    change: (changes, userEvent) => b.apply({ changes: [...changes], userEvent }),
  };
}

/** The loaded buffer of the file at an absolute path, in any open tab. */
function bufferAt(path: string): Buffer | null {
  const key = path.toLowerCase();
  for (const doc of files.docs.values())
    if (doc.buffer && doc.status === 'ready' && doc.path.toLowerCase() === key) return doc.buffer as Buffer;
  return null;
}

const REFUSAL = {
  empty: 'lsp.msg.refused.empty',
  outsideRoots: 'lsp.msg.refused.outsideRoots',
  fileOperations: 'lsp.msg.refused.fileOperations',
  readOnly: 'lsp.msg.refused.readOnly',
  unreadable: 'lsp.msg.refused.unreadable',
  badEdits: 'lsp.msg.refused.badEdits',
  versionMismatch: 'lsp.msg.refused.versionMismatch',
} as const satisfies Readonly<Record<Refusal, string>>;

export class LspClients {
  /** Per (language, folder). */
  readonly states = new SvelteMap<string, FolderState>();
  /** Which entry a document (by its tab key) belongs to. */
  readonly byDoc = new SvelteMap<string, string>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #entries = new Map<string, Entry>();
  /** Running servers by launch fingerprint and folder (shared by the launch's languages). */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #servers = new Map<string, LspServer>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #attached = new Map<Buffer, Attached>();

  constructor() {
    languageSettings.listen((languages) => void this.#languagesChanged(languages));
    lsp.listen(() => void this.retry());
    sessions.onTrust(
      (projectId, trusted) => void (trusted ? this.#trusted(projectId) : this.#trustTakenBack(projectId)),
    );
  }

  // ---- Buffers ----

  /** A buffer's language is known: find or start its server. */
  async attach(buffer: Buffer): Promise<void> {
    const doc = buffer.doc;
    const served = servedLanguage(doc.name);
    if (!served || buffer.band !== 'full' || !doc.root || this.#attached.has(buffer)) return;
    const uri = fileUri(doc.path);
    const attached: Attached = { served, entry: null, uri, on: false };
    this.#attached.set(buffer, attached);
    await languageSettings.load();
    // Its tab closed meanwhile, or its language was switched and it is looked at again.
    const gone = () => this.#attached.get(buffer) !== attached;
    if (gone() || !languageSettings.enabled(served.language)) return;
    const folder = await folderOf(doc.target.scope, doc.root);
    if (!folder || gone()) return;
    const key = `${served.language}|${folder.projectId}|${folder.worktreeId ?? ''}`;
    let entry = this.#entries.get(key);
    if (!entry) {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
      entry = { key, served, folder, buffers: new Set() };
      this.#entries.set(key, entry);
    }
    entry.buffers.add(buffer);
    attached.entry = key;
    this.byDoc.set(doc.key, key);
    const state = this.states.get(key);
    if (state?.kind === 'server') this.#join(state.server, buffer);
    else if (!state || again(state)) await this.#evaluate(entry);
  }

  /** The buffer's tab closed. */
  detach(buffer: Buffer): void {
    const a = this.#attached.get(buffer);
    this.#attached.delete(buffer);
    if (!a?.entry) return;
    this.byDoc.delete(buffer.doc.key);
    const entry = this.#entries.get(a.entry);
    entry?.buffers.delete(buffer);
    const state = this.states.get(a.entry);
    if (state?.kind === 'server') state.server.remove(buffer, () => this.#forget(state.server));
  }

  /** Its file has another name: its server closes the old one and opens the new one. */
  renamed(buffer: Buffer, oldKey: string): void {
    if (!this.#attached.has(buffer)) return;
    this.#configure(buffer, null);
    this.detach(buffer);
    this.byDoc.delete(oldKey);
    void this.attach(buffer);
  }

  /** The state of a document's server (the file's strip and popover read it). */
  stateOf(docKey: string): FolderState | null {
    const key = this.byDoc.get(docKey);
    return key ? (this.states.get(key) ?? null) : null;
  }

  entryKeyOf(docKey: string): string | null {
    return this.byDoc.get(docKey) ?? null;
  }

  /**
   * Trust this folder (a click): the trust dialog, which says that language servers run the
   * project's code. Its server is looked for again once the folder is trusted (`#trusted`).
   */
  trust(entryKey: string, event: { isTrusted: boolean }): void {
    const folder = this.#entries.get(entryKey)?.folder;
    if (!event.isTrusted || !folder) return;
    sessions.askTrust(folder.projectId, 'lsp', async () => undefined, null, folder.worktreeId);
  }

  /**
   * A folder of the project was trusted (here, from a chat, or in Settings): the servers that waited
   * for it start; the ones that run go on.
   */
  async #trusted(projectId: string): Promise<void> {
    for (const entry of this.#entriesOf((e) => e.folder.projectId === projectId)) {
      const state = this.states.get(entry.key);
      if (entry.buffers.size > 0 && state?.kind === 'untrusted') await this.#evaluate(entry);
    }
  }

  // ---- Starting ----

  async #evaluate(entry: Entry): Promise<void> {
    this.states.set(entry.key, { kind: 'checking' });
    const r = await hostPort().preview(entry.served.language, entry.folder);
    if (r.status === 'error') {
      const code = r.error.code ?? r.error.kind;
      this.states.set(
        entry.key,
        code === 'switchedOff'
          ? { kind: 'off' }
          : notConfiguredCodes.has(code)
            ? { kind: 'notConfigured', message: r.error.message }
            : { kind: 'error', code, message: r.error.message },
      );
      return;
    }
    const preview = r.data;
    if (!preview.trusted) this.states.set(entry.key, { kind: 'untrusted', preview });
    else if (preview.needsConfirm) this.states.set(entry.key, { kind: 'needsReview', preview });
    else await this.#launch(entry, preview);
  }

  /**
   * Start in the Review of a program inside the folder (a click): records the confirmation for
   * exactly the launch the dialog showed, and starts it.
   */
  async review(entryKey: string, event: { isTrusted: boolean }): Promise<void> {
    const state = this.states.get(entryKey);
    const entry = this.#entries.get(entryKey);
    if (!event.isTrusted || !entry || state?.kind !== 'needsReview') return;
    const r = await hostPort().confirm(entry.served.language, entry.folder, state.preview.fingerprint);
    if (r.status === 'error') {
      const code = r.error.code ?? r.error.kind;
      // What it would run changed, needs nothing any more, the folder lost its trust, the language
      // was switched off or its server is gone meanwhile: it is looked at anew, and says so itself.
      if (lookedAtAnew.has(code) || notConfiguredCodes.has(code)) {
        await this.#evaluate(entry);
        return;
      }
      // The confirmation could not be recorded: the user's Start says why.
      this.states.set(entryKey, { kind: 'error', code, message: r.error.message });
      notices.push(
        'error',
        t('lsp.msg.startFailed', { server: state.preview.launch.name, reason: r.error.message }),
      );
      return;
    }
    await this.#launch(entry, r.data);
  }

  async #launch(entry: Entry, preview: LaunchPreview): Promise<void> {
    const serverKey = `${preview.fingerprint}|${preview.folder.toLowerCase()}`;
    let server = this.#servers.get(serverKey);
    if (!server) {
      server = this.#newServer(serverKey, entry, preview);
      this.#servers.set(serverKey, server);
      this.states.set(entry.key, { kind: 'server', server });
      for (const b of entry.buffers) this.#join(server, b);
      await server.start();
      return;
    }
    this.states.set(entry.key, { kind: 'server', server });
    for (const b of entry.buffers) this.#join(server, b);
    if (server.status === 'stopped' || server.status === 'failed') await server.start();
  }

  #join(server: LspServer, buffer: Buffer): void {
    const a = this.#attached.get(buffer);
    if (!a) return;
    server.add(a.uri, a.served.languageId, buffer);
    this.#configure(buffer, server);
  }

  /** The buffer's editor gets (or loses) the server's features. */
  #configure(buffer: Buffer, server: LspServer | null): void {
    const a = this.#attached.get(buffer);
    if (!a) return;
    const on = !!server && (server.status === 'running' || server.status === 'starting');
    if (on === a.on) return;
    a.on = on;
    buffer.apply({
      effects: lspSlot.reconfigure(on && server ? server.client.plugin(a.uri, a.served.languageId) : []),
    });
  }

  /** A server's status changed: its buffers follow (no features while it is down). */
  #changed(server: LspServer): void {
    for (const [buffer, a] of this.#attached) {
      if (!a.entry) continue;
      const state = this.states.get(a.entry);
      if (state?.kind === 'server' && state.server === server) this.#configure(buffer, server);
    }
  }

  #forget(server: LspServer): void {
    // A newer server of the same launch may hold the key already.
    if (this.#servers.get(server.key) === server) this.#servers.delete(server.key);
    for (const [key, state] of this.states)
      if (state.kind === 'server' && state.server === server) this.states.delete(key);
    for (const [key, entry] of this.#entries) if (entry.buffers.size === 0) this.#entries.delete(key);
  }

  /** Looks again at folders that had no server (after an install, a switch or a trust). */
  async retry(entryKey?: string): Promise<void> {
    for (const entry of this.#entries.values()) {
      if (entryKey && entry.key !== entryKey) continue;
      if (entry.buffers.size === 0) continue;
      const state = this.states.get(entry.key);
      if (!state || again(state)) await this.#evaluate(entry);
    }
  }

  /** Restart (a click): after a crash, or to pick up a changed setting. */
  async restart(entryKey: string, event: { isTrusted: boolean }): Promise<void> {
    const state = this.states.get(entryKey);
    if (!event.isTrusted) return;
    if (state?.kind === 'server') await state.server.restart();
    else {
      const entry = this.#entries.get(entryKey);
      if (entry) await this.#evaluate(entry);
    }
  }

  /** Stop (a click): the server ends; its files keep their text, without features. */
  async stop(entryKey: string, event: { isTrusted: boolean }): Promise<void> {
    const state = this.states.get(entryKey);
    if (event.isTrusted && state?.kind === 'server') await state.server.stop();
  }

  /** Output (a click): the server's stderr and what it asked to show, from memory. */
  async showOutput(entryKey: string, event: { isTrusted: boolean }): Promise<void> {
    const state = this.states.get(entryKey);
    if (!event.isTrusted || state?.kind !== 'server') return;
    const server = state.server;
    lspUi.output = { name: server.name, text: await server.output(), messages: [...server.messages] };
  }

  /** Languages were switched, or their server is another one now (all of one change at once). */
  async #languagesChanged(languages: readonly string[]): Promise<void> {
    const off = languages.filter((l) => !languageSettings.enabled(l));
    const on = languages.filter((l) => languageSettings.enabled(l));
    const work = off.length > 0 ? [this.#switchedOff(off)] : [];
    if (on.length > 0) {
      work.push(this.#again(this.#entriesOf((e) => on.includes(e.served.language))));
      // Their files without a server (and one whose attach is still reading the languages).
      for (const [buffer, a] of [...this.#attached]) {
        if (a.entry || !on.includes(a.served.language)) continue;
        this.#attached.delete(buffer);
        work.push(this.attach(buffer));
      }
    }
    await Promise.all(work);
  }

  /** Their files lose their servers; a server another language still uses keeps running. */
  async #switchedOff(languages: readonly string[]): Promise<void> {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local lookup
    const left = new Set<LspServer>();
    for (const [buffer, a] of [...this.#attached]) {
      if (!a.entry || !languages.includes(a.served.language)) continue;
      const state = this.states.get(a.entry);
      if (state?.kind === 'server') left.add(state.server);
      this.#configure(buffer, null);
      this.detach(buffer);
      this.#attached.set(buffer, { ...a, entry: null, on: false });
    }
    // Their entries go with their files: none is left pointing at a server it does not use.
    for (const entry of this.#entriesOf(
      (e) => languages.includes(e.served.language) && e.buffers.size === 0,
    )) {
      const state = this.states.get(entry.key);
      if (state?.kind === 'server') left.add(state.server);
      this.states.delete(entry.key);
      this.#entries.delete(entry.key);
    }
    await Promise.all([...left].map((server) => server.stopUnused(() => this.#forget(server))));
  }

  #entriesOf(which: (entry: Entry) => boolean): Entry[] {
    return [...this.#entries.values()].filter(which);
  }

  /**
   * What runs for these entries ends, and their folders are looked at again, with every other
   * entry on a server that ends (a language that shares its launch). An entry without files is
   * dropped: a server it shares with open files keeps running, one only it had ends.
   */
  async #again(entries: readonly Entry[]): Promise<void> {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local lookup
    const servers = new Set<LspServer>();
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local lookup
    const again = new Set<Entry>();
    for (const entry of entries) {
      const state = this.states.get(entry.key);
      if (entry.buffers.size > 0) {
        again.add(entry);
        if (state?.kind === 'server') servers.add(state.server);
        continue;
      }
      if (state?.kind === 'server' && state.server.workspace.files.length === 0) servers.add(state.server);
      this.states.delete(entry.key);
      this.#entries.delete(entry.key);
    }
    for (const entry of this.#entries.values()) {
      const state = this.states.get(entry.key);
      if (entry.buffers.size > 0 && state?.kind === 'server' && servers.has(state.server)) again.add(entry);
    }
    for (const server of servers) {
      await server.stop();
      this.#forget(server);
    }
    await Promise.all(
      [...again].map((entry) => {
        this.#entries.set(entry.key, entry);
        return this.#evaluate(entry);
      }),
    );
  }

  /** The user took the project's trust back (Settings, Projects): its servers end, and wait for it. */
  async #trustTakenBack(projectId: string): Promise<void> {
    await this.#again(this.#entriesOf((e) => e.folder.projectId === projectId));
  }

  // ---- What Settings says about a language ----

  /** How its servers are that should run and do not. */
  health(language: string): LanguageHealth | null {
    for (const [key, state] of this.states) {
      if (!key.startsWith(`${language}|`)) continue;
      if (state.kind === 'error' && state.code === 'tampered') return { kind: 'tampered' };
      if (state.kind !== 'server') continue;
      const { status, crashes, error } = state.server;
      if (status === 'crashed') return { kind: 'crashed', crashes };
      if (status === 'failed') return { kind: 'failed', reason: error ?? '' };
    }
    return null;
  }

  /** "Try again" (a click): its servers start anew. */
  async restartLanguage(language: string, event: { isTrusted: boolean }): Promise<void> {
    for (const key of [...this.states.keys()])
      if (key.startsWith(`${language}|`)) await this.restart(key, event);
  }

  // ---- Format on save ----

  /** Before a save that formats: the server formats the file (Settings, Format on save). */
  async beforeSave(buffer: Buffer): Promise<void> {
    const a = this.#attached.get(buffer);
    if (!a?.entry || !settings.get('editor.formatOnSave') || !buffer.doc.writable) return;
    const state = this.states.get(a.entry);
    if (state?.kind !== 'server' || !state.server.running) return;
    const server = state.server;
    if (!serves(server.client, 'documentFormattingProvider')) return;
    server.client.sync();
    const doc = buffer.state.doc;
    const unit = getIndentUnit(buffer.state);
    let edits: TextEdit[] | null;
    try {
      edits = await Promise.race([
        server.client.request<unknown, TextEdit[] | null>('textDocument/formatting', {
          textDocument: { uri: a.uri },
          options: { tabSize: unit, insertSpaces: buffer.state.facet(indentUnit).indexOf('\t') < 0 },
        }),
        new Promise<null>((r) => setTimeout(() => r(null), 2500)),
      ]);
    } catch {
      return;
    }
    if (!edits?.length || !buffer.state.doc.eq(doc)) return;
    const changes = bufferChanges(doc, edits);
    if (changes) buffer.apply({ changes, userEvent: 'format' });
  }

  // ---- What servers' features need ----

  #newServer(key: string, entry: Entry, preview: LaunchPreview): LspServer {
    const projectScope: WsScope = { kind: 'project', id: entry.folder.projectId };
    const host = (server: LspServer): EditHost => this.#editHost(projectScope, server);
    return new LspServer(key, entry.served.language, entry.folder, preview, {
      port: hostPort,
      problems,
      resolve: (uri) => this.#resolveTarget(projectScope, uri),
      displayFile: (uri) => this.#display(projectScope, uri, true, true),
      extensions: (server) => clientExtensions(this.#features(server)),
      requests: {
        // The server asks by itself: what it may not open is refused without a word.
        openFile: async (uri, takeFocus) =>
          (await this.#display(projectScope, uri, takeFocus, false)) !== null,
        openExternal: (uri) => void links.request(uri),
      },
      previewEdit: (server, edit, label) => this.previewEdit(host(server), edit, label),
      changed: (server) => this.#changed(server),
    });
  }

  #features(server: LspServer): FeatureHost {
    const projectScope: WsScope = { kind: 'project', id: server.folder.projectId };
    return {
      // A getter: the client is made with these extensions, before it is assigned.
      get client() {
        return server.client;
      },
      previewEdit: (edit, label) => this.previewEdit(this.#editHost(projectScope, server), edit, label),
      solicit: (label, fn) => server.solicit(label, fn),
      diagnostics: (uri) => problems.raw(uri),
      pickAction: (view, actions) => this.#pick(view, actions),
      writable: (view) => {
        for (const [buffer] of this.#attached) if (buffer.view === view) return buffer.doc.writable;
        return false;
      },
      mark: () => jumps.mark(),
      references: (title, ask) => void this.references(projectScope, title, ask),
      notify: (kind, text) => void notices.push(kind, text),
    };
  }

  /**
   * Shift+F12: the Files panel shows References at once and fills it when the server answers. Only
   * places in the folder's roots are listed (the guard); the lines of open files and of the first
   * other files are read for the list.
   */
  async references(scope: WsScope, title: string, ask: () => Promise<Location[] | null>): Promise<void> {
    const run = references.looking(title, () => void this.references(scope, title, ask));
    layout.openPanel('files', { list: 'references' });
    let found: Location[] | null;
    try {
      found = await ask();
    } catch (e) {
      references.failed(run, (e as { message?: string })?.message ?? String(e));
      return;
    }
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local lookup
    const byUri = new Map<string, Location[]>();
    for (const location of found ?? []) {
      if (typeof location?.uri !== 'string' || !location.range) continue;
      const list = byUri.get(location.uri) ?? [];
      list.push(location);
      byUri.set(location.uri, list);
    }
    const items: ReferenceItem[] = [];
    let read = 0;
    for (const [uri, places] of byUri) {
      const r = await this.#resolve(scope, uri);
      if (!r) continue;
      const lines = await this.#linesOf(r, read < REFERENCE_FILES);
      if (lines && !bufferAt(joinWin(r.target.base, r.target.path))) read++;
      for (const { range } of places) {
        const line = range.start.line + 1;
        const to = range.end.line === range.start.line ? range.end.character : range.start.character;
        const text = lines?.[range.start.line];
        items.push({
          target: r.target,
          line,
          columns: [range.start.character, Math.max(range.start.character, to)],
          ...(text === undefined ? {} : { text: text.length > 400 ? `${text.slice(0, 400)}…` : text }),
        });
      }
    }
    references.show(run, referenceOrder(items));
  }

  /** The lines of a file: its open buffer's, else read when `read` allows it; null otherwise. */
  async #linesOf(r: { target: TabTarget; root: RootInfo }, read: boolean): Promise<string[] | null> {
    const open = bufferAt(joinWin(r.target.base, r.target.path));
    if (open) return open.state.doc.toJSON();
    if (!read) return null;
    try {
      const f = await workspace.fsOpenText(r.root.id, r.target.path, null, EDIT_MAX_BYTES);
      return f.status === 'ok' ? parseOpenedText(f.data).text.split(/\r\n|\r|\n/u) : null;
    } catch {
      return null;
    }
  }

  #pick(view: EditorView, actions: CodeAction[]): Promise<CodeAction | null> {
    const head = view.state.selection.main.head;
    const c = view.coordsAtPos(head);
    return lspUi.pick({ x: c?.left ?? 0, y: c?.bottom ?? 0 }, actions, () => view.focus());
  }

  /** The plan, the preview and, on Apply, the edit (rename, code actions, applyEdit). */
  async previewEdit(host: EditHost, edit: WorkspaceEdit, label: string): Promise<ApplyWorkspaceEditResult> {
    const planned = await planEdit(edit, label, host);
    if (!planned.ok) {
      const text = t(REFUSAL[planned.reason]);
      notices.push(planned.reason === 'empty' ? 'info' : 'error', text);
      return { applied: false, failureReason: text };
    }
    if (!(await lspUi.ask(planned.plan))) return { applied: false, failureReason: t('lsp.msg.cancelled') };
    const r = await applyPlan(planned.plan, host, 'lsp.edit');
    if (r.refused) {
      const text = t('lsp.msg.changedSince');
      notices.push('error', text);
      return { applied: false, failureReason: text };
    }
    if (r.failed.length) {
      const files = r.failed.map((f) => `${f.display} (${f.code})`).join(', ');
      notices.push('error', t('lsp.msg.notWritten', { files }));
      return { applied: false, failureReason: t('lsp.msg.notWritten', { files }) };
    }
    return { applied: true };
  }

  #editHost(scope: WsScope, server: LspServer): EditHost {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
    const rootPaths = new Map<string, RootInfo>();
    return {
      resolve: async (uri) => {
        const r = await this.#resolve(scope, uri);
        if (r) rootPaths.set(r.root.id, r.root);
        return r
          ? { target: r.target, rootId: r.root.id, display: r.target.path.replaceAll('/', '\\') }
          : null;
      },
      buffer: (target) => {
        const b = bufferAt(joinWin(target.base, target.path));
        return b ? editBuffer(b) : null;
      },
      syncedVersion: (uri) => server.workspace.versionOf(uri),
      read: async (rootId, path) => {
        const r = await workspace.fsOpenText(rootId, path, null, EDIT_MAX_BYTES);
        if (r.status !== 'ok') return null;
        const f = parseOpenedText(r.data);
        const readOnlyRoot = rootPaths.get(rootId)?.readOnly ?? true;
        return {
          text: f.text,
          version: f.version,
          meta: f.meta,
          writable: f.access === 'writable' && !readOnlyRoot,
        };
      },
      tags: async (rootId, paths) => {
        const r = await workspace.fsStat(rootId, paths);
        return r.status === 'ok' ? r.data.map((i) => i.stat?.version.tag ?? null) : paths.map(() => null);
      },
      write: async (rootId, path, text, meta, expected) => {
        const r = await workspace.fsWriteText(
          rootId,
          path,
          text,
          { encoding: meta.encoding, bom: meta.bom },
          expected,
          false,
        );
        return r.status === 'ok' ? null : (r.error.code ?? r.error.kind);
      },
    };
  }

  /** A URI in the scope's roots, through the core's guard (`fs_resolve`). */
  async #resolve(scope: WsScope, uri: string): Promise<{ target: TabTarget; root: RootInfo } | null> {
    const path = uriPath(uri);
    if (!path) return null;
    const r = await workspace.fsResolve(scope, [path]);
    const found = r.status === 'ok' ? r.data[0] : null;
    if (!found || found.isDir) return null;
    const roots = await files.roots(scope);
    const root =
      roots.find((x) => x.id === found.root) ??
      (await files.roots(scope, true)).find((x) => x.id === found.root);
    if (!root) return null;
    return { target: { scope, base: root.path, path: found.path }, root };
  }

  async #resolveTarget(scope: WsScope, uri: string): Promise<TabTarget | null> {
    return (await this.#resolve(scope, uri))?.target ?? null;
  }

  /**
   * Opens a file of the folder as a tab and waits for its editor (go to definition). `say`: the
   * user's own jump, which hears why a file does not open.
   */
  async #display(scope: WsScope, uri: string, focus: boolean, say: boolean): Promise<EditorView | null> {
    const path = uriPath(uri);
    const open = path ? bufferAt(path) : null;
    const r = await this.#resolve(scope, uri);
    if (!r) {
      if (say) notices.push('info', t('lsp.msg.outside'));
      return null;
    }
    openFile(r.target, null, {
      mode: 'edit',
      keep: true,
      background: !focus,
      focus: focus ? 'editor' : 'none',
    });
    const want = uriKey(uri);
    for (let i = 0; i < 100; i++) {
      const b = open?.view ? open : bufferAt(joinWin(r.target.base, r.target.path));
      if (b?.view && uriKey(fileUri(b.doc.path)) === want) return b.view;
      await new Promise((res) => setTimeout(res, 50));
    }
    return null;
  }
}

/** Whether `path` lies in the folder a server serves (exported for tests). */
export const inFolder = within;

export const lspClients = new LspClients();
activeLsp.clients = lspClients;
