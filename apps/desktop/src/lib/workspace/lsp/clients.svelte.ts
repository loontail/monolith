// The editor's language servers (W4-10): which server serves an open file, the L16 first-start
// confirmation, and the servers' lifecycle.
//
// When a buffer's language is known (editor/buffer.ts, BUFFER_SERVICES) and the language is on
// (Settings, Editor and terminal; one without a server is not):
//   1. the folder is the project's, or the worktree's (the chat folder), never an added
//      folder, an attachment or a picked file;
//   2. `lsp_launch_preview` says what would start and whether the folder is trusted and the
//      launch confirmed. Untrusted: nothing starts. Not confirmed: the editor shows the
//      confirmation card, and only its Start click (`lsp_confirm_start`) starts the server.
//      Confirmed: it starts (one server per launch and folder, shared by its languages);
//   3. the buffer gets the server's extensions (features.ts) and opens on the server.
// A language that is switched off ends the servers no other language uses; one whose server was
// updated starts anew, with the files of every language on that server.

import { SvelteMap } from 'svelte/reactivity';
import type { EditorView } from '@codemirror/view';
import { getIndentUnit, indentUnit } from '@codemirror/language';
import type { RootInfo, WsScope } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import { app, links, lsp, notices, sessions, settings, worktrees } from '$lib/stores';
import { parseOpenedText, workspace } from '$lib/workspace';
import type { Buffer } from '$lib/workspace/editor/buffer';
import { EDIT_MAX_BYTES } from '$lib/workspace/editor/setup';
import { files } from '$lib/workspace/files';
import { filesPanel } from '$lib/workspace/filesPanel.svelte';
import { jumps, openFile } from '$lib/workspace/open';
import { activeLsp } from './active.svelte';
import { applyPlan, bufferChanges, type EditBuffer, type EditHost, planEdit, type Refusal } from './edits';
import { clientExtensions, type FeatureHost, lspSlot, serves } from './features';
import { servedLanguage, type ServedLanguage } from './languages';
import { hostPort, type LaunchPreview, type LspFolder } from './port';
import { problems } from './problems.svelte';
import type { LanguageHealth } from './rows';
import type { ApplyWorkspaceEditResult, CodeAction, TextEdit, WorkspaceEdit } from './protocol';
import { LspServer } from './server.svelte';
import { languageSettings } from './settings.svelte';
import { lspUi } from './ui.svelte';
import { fileUri, joinWin, uriKey, uriPath, within } from './uri';

/** What a folder's language server is doing for the editor. */
export type FolderState =
  | { kind: 'checking' }
  /** Nothing installed, or switched off (Settings). */
  | { kind: 'notConfigured'; message: string }
  /** The folder has no Monolith trust: no server starts (C10). */
  | { kind: 'untrusted'; preview: LaunchPreview }
  /** Waiting for the user's Start (L16). */
  | { kind: 'confirm'; preview: LaunchPreview }
  /** "Not now" on the card: asked again after a restart of the app. */
  | { kind: 'declined'; preview: LaunchPreview }
  | { kind: 'error'; code: string; message: string }
  | { kind: 'server'; server: LspServer };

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

const notConfiguredCodes = new Set(['switchedOff', 'notInstalled', 'unknownLanguage', 'runtimeMissing']);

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
    // A language server never edits a file agents read as they start (files-editor.md 2.13).
    get writable() {
      return b.doc.writable && !b.doc.guarded;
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

const REFUSAL: Readonly<Record<Refusal, string>> = {
  empty: 'The language server proposed no changes.',
  outsideRoots: 'The change touches a file outside this folder, so it was not applied.',
  fileOperations:
    'The change creates, renames or deletes files, which Monolith does not apply from a language server.',
  readOnly: 'The change touches a file that is read-only here, so it was not applied.',
  unreadable: 'A file the change touches could not be read, so it was not applied.',
  badEdits: 'The language server sent overlapping or malformed edits, so nothing was applied.',
  versionMismatch: 'The file changed since the language server computed the change. Try again.',
};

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
  }

  // ---- Buffers ----

  /** A buffer's language is known: find, confirm or start its server. */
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
    else if (!state || state.kind === 'notConfigured' || state.kind === 'error' || state.kind === 'untrusted')
      await this.#evaluate(entry);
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

  /** The state of a document's server (the editor's card and the file popover read it). */
  stateOf(docKey: string): FolderState | null {
    const key = this.byDoc.get(docKey);
    return key ? (this.states.get(key) ?? null) : null;
  }

  entryKeyOf(docKey: string): string | null {
    return this.byDoc.get(docKey) ?? null;
  }

  /** The switch of a file's language is off. */
  isOff(name: string): boolean {
    const served = servedLanguage(name);
    return served !== null && !languageSettings.enabled(served.language);
  }

  /** Opens the folder's trust review (a click); its server is looked for again after "Trust". */
  trust(entryKey: string): void {
    const folder = this.#entries.get(entryKey)?.folder;
    if (!folder) return;
    sessions.askTrust(folder.projectId, 'lsp', () => this.retry(entryKey), null, folder.worktreeId);
  }

  // ---- Starting ----

  async #evaluate(entry: Entry): Promise<void> {
    this.states.set(entry.key, { kind: 'checking' });
    const r = await hostPort().preview(entry.served.language, entry.folder);
    if (r.status === 'error') {
      const code = r.error.code ?? r.error.kind;
      this.states.set(
        entry.key,
        notConfiguredCodes.has(code)
          ? { kind: 'notConfigured', message: r.error.message }
          : { kind: 'error', code, message: r.error.message },
      );
      return;
    }
    const preview = r.data;
    if (!preview.trusted) this.states.set(entry.key, { kind: 'untrusted', preview });
    else if (!preview.confirmed) this.states.set(entry.key, { kind: 'confirm', preview });
    else await this.#launch(entry, preview);
  }

  /** The card's Start (a click, L16): records the confirmation for exactly this launch. */
  async confirm(entryKey: string, event: { isTrusted: boolean }): Promise<void> {
    const state = this.states.get(entryKey);
    const entry = this.#entries.get(entryKey);
    if (!event.isTrusted || !entry || (state?.kind !== 'confirm' && state?.kind !== 'declined')) return;
    const r = await hostPort().confirm(entry.served.language, entry.folder, state.preview.fingerprint);
    if (r.status === 'error') {
      if (r.error.code === 'launchChanged') await this.#evaluate(entry);
      else
        this.states.set(entryKey, {
          kind: 'error',
          code: r.error.code ?? r.error.kind,
          message: r.error.message,
        });
      return;
    }
    await this.#launch(entry, r.data);
  }

  /** "Start…" after Not now: the confirmation card again. */
  ask(entryKey: string): void {
    const state = this.states.get(entryKey);
    if (state?.kind === 'declined') this.states.set(entryKey, { kind: 'confirm', preview: state.preview });
  }

  /** The card's Not now: nothing starts in this run unless the user asks. */
  decline(entryKey: string): void {
    const state = this.states.get(entryKey);
    if (state?.kind === 'confirm') this.states.set(entryKey, { kind: 'declined', preview: state.preview });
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

  /** Looks again at folders that had no server (after an install or a trust). */
  async retry(entryKey?: string): Promise<void> {
    for (const entry of this.#entries.values()) {
      if (entryKey && entry.key !== entryKey) continue;
      if (entry.buffers.size === 0) continue;
      const state = this.states.get(entry.key);
      if (!state || state.kind === 'notConfigured' || state.kind === 'error' || state.kind === 'untrusted')
        await this.#evaluate(entry);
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

  /** Output (a click): the server's stderr, from memory. */
  async showOutput(entryKey: string, event: { isTrusted: boolean }): Promise<void> {
    const state = this.states.get(entryKey);
    if (!event.isTrusted || state?.kind !== 'server') return;
    lspUi.output = { name: state.server.name, text: await state.server.output() };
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

  /** The user trusted a project's folders, or took that back. */
  async trustChanged(projectId: string): Promise<void> {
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
    // A guarded file is written only as the user typed it: no server edit reaches it.
    if (!a?.entry || !settings.get('editor.formatOnSave') || !buffer.doc.writable || buffer.doc.guarded)
      return;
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
      displayFile: (uri) => this.#display(projectScope, uri, true),
      extensions: (server) => clientExtensions(this.#features(server)),
      requests: {
        openFile: async (uri, takeFocus) => (await this.#display(projectScope, uri, takeFocus)) !== null,
        openExternal: (uri) => void links.request(uri),
        showMessage: (type, message) => notices.push(type === 1 ? 'error' : 'info', message),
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
        for (const [buffer] of this.#attached)
          if (buffer.view === view) return buffer.doc.writable && !buffer.doc.guarded;
        return false;
      },
      mark: () => jumps.mark(),
      notify: (kind, text) => void notices.push(kind, text),
      resolve: (uri) => this.#resolveTarget(projectScope, uri),
      references: { looking: (symbol, retry) => filesPanel.looking(symbol, retry) },
    };
  }

  #pick(view: EditorView, actions: CodeAction[]): Promise<CodeAction | null> {
    const head = view.state.selection.main.head;
    const c = view.coordsAtPos(head);
    return lspUi.pick({ x: c?.left ?? 0, y: c?.bottom ?? 0 }, actions);
  }

  /** The plan, the preview and, on Apply, the edit (rename, code actions, applyEdit). */
  async previewEdit(host: EditHost, edit: WorkspaceEdit, label: string): Promise<ApplyWorkspaceEditResult> {
    const planned = await planEdit(edit, label, host);
    if (!planned.ok) {
      const text = REFUSAL[planned.reason];
      if (planned.reason !== 'empty') notices.push('error', text);
      else notices.push('info', text);
      return { applied: false, failureReason: text };
    }
    if (!(await lspUi.ask(planned.plan)))
      return { applied: false, failureReason: 'The user cancelled the change.' };
    const r = await applyPlan(planned.plan, host, 'lsp.edit');
    if (r.refused) {
      const text = 'A file changed since the preview, so nothing was applied. Try again.';
      notices.push('error', text);
      return { applied: false, failureReason: text };
    }
    if (r.failed.length) {
      notices.push('error', `Not written: ${r.failed.map((f) => `${f.display} (${f.code})`).join(', ')}`);
      return { applied: false, failureReason: 'Some files could not be written.' };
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

  /** Opens a file of the folder as a tab and waits for its editor (go to definition). */
  async #display(scope: WsScope, uri: string, focus: boolean): Promise<EditorView | null> {
    const path = uriPath(uri);
    const open = path ? bufferAt(path) : null;
    const r = await this.#resolve(scope, uri);
    if (!r) {
      notices.push('info', 'That file is outside this folder, so it does not open here.');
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
