// An open file's text: its CodeMirror state, the version the disk had when it was
// read or saved, and the save, reload and conflict paths. A buffer outlives its view: the
// tab strip unmounts hidden tabs, and the state (undo history included) waits here until
// the tab shows again.
//
// - Save: the lines joined with their own breaks (`eol.ts`), written by `fs_write_text`
//   with the file's encoding and BOM and the version it was read at. The core refuses a
//   lossy encode, and returns `conflict` and writes nothing when the disk changed.
// - Disk changes (the watcher): a clean buffer reloads by diff (`reload.ts`) with the
//   changed lines lit for a moment; a dirty one keeps its text and raises the strip (Keep mine,
//   Use the disk version, Compare). Keep mine is a version-checked write, only on the click.
// - Drafts (drafts.svelte.ts): last time's edits come back over the file as it is now
//   (the `restored` strip), or as a conflict when it changed in between. A guarded file is written only by
//   the user's own save (`byUser`).
// - An unsaved new file has no file: the user's save asks the system's save dialog for a place
//   in its project (`ws_save_as`), and the tab becomes that file's.

import { isolateHistory } from '@codemirror/commands';
import {
  type ChangeSpec,
  countColumn,
  EditorSelection,
  EditorState,
  type StateEffect,
  type Text,
  Transaction,
  type TransactionSpec,
} from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { LanguageDescription } from '@codemirror/language';
import { i18n } from '$lib/i18n/index.svelte';
import type { FileAccess, FileVersion, SaveEncoding, SavedAs, TextFile, TextMeta } from '$lib/ipc/bindings';
import { targetId, type TabRef, type TabTarget } from '$lib/layout/strip';
import { app, layout, notices, worktrees } from '$lib/stores';
import { onLook } from '$lib/theme.svelte';
import { type OpenedText, parseOpenedText, workspace } from '$lib/workspace';
import { defaultRoot } from '../goto';
import {
  convertEols,
  type EolKind,
  eolExtension,
  eolField,
  eolMapOf,
  sameBreaks,
  serialize,
  summarize,
} from '../eol';
import { chosenEncoding } from '../fileFacts';
import { convertedIndent, DEFAULT_INDENT, detectIndent, type Indentation } from '../indent';
import { languageFor, languageNamed, loadLanguage } from './languages';
import { planReload } from '../reload';
import type { OutlineItem } from '../outline';
import type {
  BufferHandle,
  DocStatus,
  FileDoc,
  FilesStore,
  KeptText,
  SaveOptions,
  SaveOutcome,
  TextView,
} from '../store.svelte';
import { editorFocus } from '../editorFocus.svelte';
import { findField } from './find';
import { changedLines, FLASH_MS, flashLines } from './flash';
import { outlineOf } from './outline';
import { BUFFER_SERVICES } from './services';
import { editorCommands } from '../lsp/features';
import { darkExtension } from './theme';
import {
  type Band,
  bandFor,
  compartments,
  type Compartments,
  EDIT_MAX_BYTES,
  indentExtension,
  languageExtension,
  longestLine,
  pageNonce,
  readOnlyExtension,
  setup,
  whitespaceExtension,
  wrapExtension,
} from './setup';

const fallbackEol = (meta: TextMeta): EolKind | undefined =>
  meta.eol === 'lf' || meta.eol === 'crlf' || meta.eol === 'cr' ? meta.eol : undefined;

/** A text as a buffer starts from: a file as read, or nothing yet (no version). */
type Start = Omit<TextFile, 'version'> & { version: FileVersion | null };

/**
 * A text without a file, empty: an unsaved new file (no version), or a file deleted under kept
 * edits (the version they were made on).
 */
function blank(kept: KeptText | null, version: FileVersion | null): Start {
  return {
    text: '',
    meta: {
      encoding: kept?.encoding ?? 'UTF-8',
      source: 'requested',
      bom: kept?.bom ?? false,
      eol: 'none',
      finalNewline: false,
      lossy: false,
    },
    version,
  };
}

/** The file is still the version a draft's edits were made on. */
function madeOn(base: FileVersion | null, now: FileVersion): boolean {
  if (base === null) return false;
  return base.sha256 && now.sha256 ? base.sha256 === now.sha256 : base.tag === now.tag;
}

/** What a buffer that holds a draft's text has of its file: the encoding the edits were made in. */
function keptMeta(meta: TextMeta, kept: KeptText): TextMeta {
  if (meta.encoding === kept.encoding && meta.bom === kept.bom && !meta.lossy) return meta;
  const same = meta.encoding === kept.encoding;
  return {
    ...meta,
    encoding: kept.encoding,
    bom: kept.bom,
    source: same ? meta.source : 'requested',
    lossy: false,
  };
}

function begin(doc: FileDoc, store: FilesStore, file: Start, access: FileAccess): Buffer {
  doc.access = access;
  doc.buffer?.dispose();
  const buffer = new Buffer(doc, store, file);
  doc.buffer = buffer;
  doc.status = 'ready';
  return buffer;
}

/**
 * Reads a tab's file into a buffer (or sets why it cannot be edited), with last time's draft of it
 * over the text when there is one.
 */
export async function loadDoc(
  doc: FileDoc,
  store: FilesStore,
  encoding: string | null = null,
): Promise<void> {
  doc.status = 'loading';
  // Its tab closed while it was read: nothing more is made of it, and its draft stays for the next
  // start (no buffer, no language server, no claim of a draft nobody saw).
  const closed = () => store.get(doc.key) !== doc;
  const draft = await store.drafts.find(doc);
  if (closed()) return;
  if (doc.untitled !== null) {
    const buffer = begin(doc, store, blank(draft?.kept ?? null, null), 'writable');
    if (draft) {
      buffer.restore(draft.kept.text);
      store.drafts.claim(doc, draft.id, false);
    }
    return;
  }
  // Last time's edits that cannot go over the file as it is now (its folder is gone, it is no text
  // the editor takes any more, it could not be read) come back as an unsaved new file of its project.
  const elsewhere = async (status: DocStatus): Promise<void> => {
    doc.status = status;
    if (draft && !closed()) await store.drafts.rehome(doc, draft);
  };
  const root = await store.place(doc);
  if (!root) return elsewhere('gone');
  const path = doc.target.path;
  // One call, with the text as a raw body (no JSON for 5 MB of text); files over the editor's limit
  // are refused before they are read.
  const read = (asked: string | null) => workspace.fsOpenText(root.id, path, asked, EDIT_MAX_BYTES);
  let file: OpenedText;
  try {
    const opened = await read(encoding);
    if (closed()) return;
    if (opened.status !== 'ok') {
      const code = opened.error.code ?? '';
      if (code === 'notFound' && draft) {
        // Deleted while its edits were kept: they come back, and Save again writes them.
        const buffer = begin(doc, store, blank(draft.kept, draft.kept.baseVersion), 'writable');
        buffer.restore(draft.kept.text);
        doc.deleted = true;
        doc.conflict = 'deleted';
        store.drafts.claim(doc, draft.id, false);
        return;
      }
      if (code === 'tooLarge') {
        const stat = await workspace.fsStat(root.id, [path]);
        doc.bytes = stat.status === 'ok' ? (stat.data[0]?.stat?.size ?? 0) : 0;
      }
      return await elsewhere(
        code === 'binary'
          ? 'binary'
          : code === 'notFound'
            ? 'gone'
            : code === 'tooLarge'
              ? 'tooLarge'
              : code === 'denied'
                ? 'refused'
                : 'failed',
      );
    }
    file = parseOpenedText(opened.data);
    // The edits were made in an encoding the file is not told by now (a Reopen with): it is read in
    // theirs, as it was then. A file that changed meanwhile too, while its own encoding is only a
    // guess, so the disk side of the conflict reads as the edits do (a byte order mark or valid
    // UTF-8 stands); a reading that loses characters gives way to the guess.
    const made = draft !== null && madeOn(draft.kept.baseVersion, file.version);
    if (
      draft &&
      encoding === null &&
      file.meta.encoding !== draft.kept.encoding &&
      (made || file.meta.source === 'guess')
    ) {
      const again = await read(draft.kept.encoding);
      const theirs = again.status === 'ok' ? parseOpenedText(again.data) : null;
      if (theirs && (made || !theirs.meta.lossy)) file = theirs;
    }
  } catch {
    return elsewhere('failed');
  }
  if (closed()) return;
  try {
    doc.bytes = file.version.size;
    const buffer = begin(doc, store, file, file.access);
    if (!draft) return;
    const came = buffer.restoreDraft(draft.kept, file);
    store.drafts.claim(doc, draft.id, came === 'restored');
    // The file says what the draft said: nothing to bring back.
    if (came === 'same') store.drafts.drop(doc);
  } catch {
    doc.status = 'failed';
  }
}

/** The folder an unsaved new file's save dialog opens in: the chat's worktree, else the project's. */
function placeOf(projectId: string): string | undefined {
  const chat = layout.chatId ? app.chat(layout.chatId) : undefined;
  if (chat?.session.projectId !== projectId || !chat.session.worktreeId) return undefined;
  return worktrees.get(chat.session.worktreeId)?.path;
}

export class Buffer implements BufferHandle {
  doc: FileDoc;
  readonly store: FilesStore;
  state: EditorState;
  view: EditorView | null = null;
  readonly c: Compartments = compartments();
  /** The disk as last read or written; no version for a text that has no file. */
  disk: { version: FileVersion | null; meta: TextMeta };
  /** The disk's text while a conflict waits for the user. */
  pending: TextFile | null = null;
  #savedDoc: Text;
  #savedBreaks: Uint8Array;
  /** Where the view was scrolled when it went (mapped through changes meanwhile). */
  #scroll: StateEffect<unknown> | null = null;
  band: Band;
  indentation: Indentation;
  #saveAgain = false;
  /** An unsaved new file's save dialog is open. */
  #choosing = false;
  #checkAgain = false;
  #checking: Promise<void> | null = null;
  #disposed = false;
  #unlook: () => void;

  constructor(doc: FileDoc, store: FilesStore, file: Start) {
    this.doc = doc;
    this.store = store;
    this.disk = { version: file.version, meta: file.meta };
    const text = file.text;
    this.band = bandFor(doc.bytes || text.length, longestLine(text));
    this.indentation = detectIndent(text, DEFAULT_INDENT);
    const map = eolMapOf(text, fallbackEol(file.meta));
    const readOnly = !this.#canWrite(file.meta);
    this.state = EditorState.create({
      doc: text,
      extensions: [
        setup(this.c, {
          band: this.band,
          readOnly,
          indent: this.indentation,
          language: null,
          wrap: store.view.wrap,
          whitespace: store.view.whitespace,
          name: doc.name,
          nonce: pageNonce(),
        }),
        eolExtension(map),
      ],
    });
    this.#savedDoc = this.state.doc;
    this.#savedBreaks = map.breaks;
    doc.meta = file.meta;
    doc.lossy = file.meta.lossy;
    doc.band = this.band;
    doc.indentation = this.indentation;
    doc.isDirty = false;
    doc.find = this.state.field(findField);
    this.#facts(true);
    this.#unlook = onLook(() => this.#relook());
    void this.#detectLanguage(text.slice(0, 200));
    for (const service of BUFFER_SERVICES) service.attach(this);
  }

  /** The text as it was last read from the file or written to it. */
  get saved(): Text {
    return this.#savedDoc;
  }

  /** The breaks of that text, as `eol.ts` keeps them: `savedBreaks[i]` follows its line `i + 1`. */
  get savedBreaks(): Uint8Array {
    return this.#savedBreaks;
  }

  /** The app's look changed: CodeMirror's dark or light rules, and new sizes to measure. */
  #relook(): void {
    this.apply({ effects: this.c.dark.reconfigure(darkExtension()) });
    this.view?.requestMeasure();
  }

  #canWrite(meta: TextMeta): boolean {
    if (this.doc.untitled !== null) return true;
    const a = this.doc.access;
    return (
      !meta.lossy &&
      (a === 'writable' || a === 'readOnlyAttribute' || a === 'guarded') &&
      !(this.doc.root?.readOnly ?? false)
    );
  }

  /** The language its name and its first line say. */
  async #detectLanguage(start: string): Promise<void> {
    const firstLine = start.slice(0, 200).split(/\r\n?|\n/u)[0] ?? '';
    const desc = languageFor(this.doc.name, firstLine);
    this.doc.autoLanguage = desc?.name ?? null;
    await this.#useLanguage(desc);
  }

  async #useLanguage(desc: LanguageDescription | null): Promise<void> {
    this.doc.language = desc?.name ?? null;
    if (this.band !== 'full') return;
    const support = desc ? await loadLanguage(desc) : null;
    // Another one was picked while this one loaded.
    if (this.#disposed || this.doc.language !== (desc?.name ?? null)) return;
    this.apply({ effects: this.c.language.reconfigure(languageExtension(this.band, support)) });
  }

  // ---- The view ----

  attach(view: EditorView): void {
    this.view = view;
    if (this.#scroll) view.dispatch({ effects: this.#scroll });
    this.#scroll = null;
  }

  detach(): void {
    const view = this.view;
    if (!view) return;
    this.state = view.state;
    this.#scroll = view.scrollSnapshot();
    this.view = null;
  }

  /** Every transaction goes through here, with or without a view. */
  apply(spec: TransactionSpec): void {
    if (this.#disposed) return;
    if (this.view) {
      this.view.dispatch(spec);
      return;
    }
    const tr = this.state.update(spec);
    this.state = tr.state;
    if (this.#scroll && tr.docChanged) this.#scroll = this.#scroll.map(tr.changes) ?? null;
    this.afterUpdate([tr]);
  }

  /** The view's (or `apply`'s) transactions were applied. */
  afterUpdate(trs: readonly Transaction[]): void {
    if (this.view) this.state = this.view.state;
    let edited = false;
    let changed = false;
    let moved = false;
    for (const tr of trs) {
      // A converted line break is an edit of the file, though the text stays.
      const breaks = tr.startState.field(eolField, false) !== tr.state.field(eolField, false);
      if (tr.docChanged || breaks) changed = true;
      if (tr.selection) moved = true;
      if ((tr.docChanged || breaks) && !tr.isUserEvent('reload')) edited = true;
    }
    if (changed) {
      this.doc.edits++;
      this.#refreshDirty();
    }
    if (changed || moved) this.#facts(changed);
    const find = this.state.field(findField);
    if (find !== this.doc.find) this.doc.find = find;
    if (edited) {
      // Editing a preview tab keeps it (as a double click does).
      const tab = layout.tabs.find((t) => t.id === this.doc.key);
      if (tab?.preview) layout.keep(tab.id);
      if (this.doc.saveError) this.doc.saveError = null;
      // A failed Save with is not tried again by what saves next; the read-only one still asks.
      if (this.doc.triedEncoding && !this.doc.askOverwrite) this.doc.triedEncoding = null;
      if (this.doc.isDirty) this.store.autosave.edited(this.doc);
    }
  }

  #refreshDirty(): void {
    const state = this.state;
    const same = state.doc.eq(this.#savedDoc) && sameBreaks(state.field(eolField).breaks, this.#savedBreaks);
    this.doc.isDirty = !same;
  }

  /** What the file popover shows. */
  #facts(eols: boolean): void {
    const state = this.state;
    const sel = state.selection;
    const main = sel.main;
    const line = state.doc.lineAt(main.head);
    this.doc.cursor = {
      line: line.number,
      col: countColumn(line.text.slice(0, main.head - line.from), state.tabSize) + 1,
      ranges: sel.ranges.length,
      selected: sel.ranges.reduce((n, r) => n + (r.to - r.from), 0),
    };
    if (eols) this.doc.eolKind = summarize(state.field(eolField));
  }

  /** The first line on screen (kept by a crude reload). */
  #topLine(): number | undefined {
    const view = this.view;
    if (!view) return undefined;
    const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop);
    return view.state.doc.lineAt(block.from).number;
  }

  // ---- Saving ----

  /** Saves in the file's own encoding: a Save with that waited to be tried again is not any more. */
  save(options: SaveOptions = {}): Promise<SaveOutcome> {
    this.doc.triedEncoding = null;
    return this.#write(options);
  }

  async #write(options: SaveOptions): Promise<SaveOutcome> {
    const doc = this.doc;
    if (doc.untitled !== null) return this.#saveAs(options);
    if (this.#disposed || !doc.root || !this.#canWrite(this.disk.meta)) return 'skipped';
    // A guarded file changes only by the user's own save.
    if (doc.guarded && options.byUser !== true) return 'skipped';
    if (doc.saving) {
      this.#saveAgain = true;
      return 'skipped';
    }
    // Format on save, where it is on: the user's own Ctrl+S and Save All, and the save when
    // the focus leaves the file. What fails there costs the formatting, never the save.
    if (options.format)
      for (const service of BUFFER_SERVICES)
        try {
          await service.beforeSave?.(this);
        } catch (e) {
          console.warn(`before a save: ${service.id} failed`, e);
        }
    if (this.#disposed || doc.saving || options.wanted?.() === false) return 'skipped';
    const state = this.state;
    const text = serialize(state);
    const savedDoc = state.doc;
    const savedBreaks = state.field(eolField).breaks;
    doc.saving = true;
    doc.saveError = null;
    this.store.autosave.cancel(doc.key);
    const expected = doc.deleted ? null : this.disk.version;
    let outcome: SaveOutcome;
    try {
      const r = await workspace.fsWriteText(
        doc.root.id,
        doc.target.path,
        text,
        { encoding: this.disk.meta.encoding, bom: this.disk.meta.bom },
        expected,
        options.overwriteReadOnly === true,
        options.byUser === true && doc.guarded,
      );
      doc.saving = false;
      if (r.status === 'ok') {
        this.disk = { version: r.data, meta: this.disk.meta };
        this.#savedDoc = savedDoc;
        this.#savedBreaks = savedBreaks;
        doc.deleted = false;
        doc.conflict = null;
        doc.askOverwrite = false;
        this.pending = null;
        // The attribute is gone; a guarded file stays guarded.
        if (options.overwriteReadOnly && doc.access === 'readOnlyAttribute') doc.access = 'writable';
        this.#refreshDirty();
        // The text is on disk: the draft that held it goes.
        if (!doc.isDirty && doc.draft) this.store.drafts.drop(doc);
        outcome = 'saved';
      } else {
        const code = r.error.code ?? 'unavailable';
        if (code === 'conflict') {
          await this.#checkDisk(true);
          outcome = 'conflict';
        } else if (code === 'readOnly') {
          doc.askOverwrite = true;
          outcome = 'readOnly';
        } else {
          doc.saveError = code;
          outcome = 'failed';
        }
      }
    } catch {
      doc.saving = false;
      doc.saveError = 'unavailable';
      outcome = 'failed';
    }
    if (this.#saveAgain) {
      this.#saveAgain = false;
      if (doc.isDirty && outcome === 'saved') this.store.autosave.edited(doc);
    }
    if (this.#checkAgain) {
      this.#checkAgain = false;
      void this.diskChanged();
    }
    return outcome;
  }

  /**
   * An unsaved new file, on the user's save: the system's save dialog opens in the project's folder
   * (the chat's worktree when it runs in one of the project's) with the name the tab suggests. A
   * place outside the project's writable folders is refused with a notice and the text stays.
   */
  async #saveAs(options: SaveOptions): Promise<SaveOutcome> {
    const doc = this.doc;
    if (this.#disposed || options.byUser !== true || this.#choosing) return 'skipped';
    // The dialog is the user's until it closes: nothing is being written meanwhile, so the header
    // does not say Saving; a second Ctrl+S opens no second one.
    this.#choosing = true;
    try {
      const project = doc.projectId;
      const root = defaultRoot(await this.store.roots({ kind: 'project', id: project }), placeOf(project));
      if (!root) {
        notices.push('error', i18n.t('file.notice.noPlace'));
        return 'failed';
      }
      const state = this.state;
      const text = serialize(state);
      const savedDoc = state.doc;
      const savedBreaks = state.field(eolField).breaks;
      const encoding = { encoding: this.disk.meta.encoding, bom: this.disk.meta.bom };
      // The caret goes back into the text when the tab remounts as the file's.
      const focused = this.#hasFocus();
      doc.saveError = null;
      const r = await workspace.wsSaveAs(project, root.id, doc.title, text, encoding);
      if (this.#disposed) return 'skipped';
      if (r.status !== 'ok') {
        const code = r.error.code ?? 'unavailable';
        if (code === 'outside') notices.push('error', i18n.t('file.notice.outside'));
        else doc.saveError = code;
        return 'failed';
      }
      // The dialog was cancelled.
      if (r.data === null) return 'skipped';
      this.#became(r.data, savedDoc, savedBreaks, focused);
      return 'saved';
    } catch {
      doc.saveError = 'unavailable';
      return 'failed';
    } finally {
      this.#choosing = false;
    }
  }

  /** The focus is in this buffer's view (its text, or its find bar). */
  #hasFocus(): boolean {
    const now = typeof document === 'undefined' ? null : document.activeElement;
    return !!this.view && now !== null && this.view.dom.contains(now);
  }

  /**
   * The unsaved new file was saved: its tab becomes the file's tab, with its text and history, in
   * Edit whatever the file's name would open in, and with the caret when the text had it.
   */
  #became(saved: SavedAs, savedDoc: Text, savedBreaks: Uint8Array, focused: boolean): void {
    const doc = this.doc;
    const oldKey = doc.key;
    const target: TabTarget = {
      scope: { kind: 'project', id: doc.projectId },
      base: saved.root.path,
      path: saved.path,
    };
    const id = targetId('file', target);
    this.disk = { version: saved.version, meta: this.disk.meta };
    this.#savedDoc = savedDoc;
    this.#savedBreaks = savedBreaks;
    this.store.drafts.drop(doc);
    // The file is open in another tab already: that one shows it (among these tabs, also when it
    // was only in another project's set), this one goes.
    const known = layout.allTabs.find((t) => t.id === id);
    if (known) {
      this.#refreshDirty();
      layout.forceClose([oldKey]);
      layout.open(known, { keep: true });
      if (focused) editorFocus.request(id);
      void this.store.get(id)?.buffer?.diskChanged();
      return;
    }
    const title = saved.path.split('/').pop() ?? saved.path;
    const tab: TabRef = { id, kind: 'file', title, projectId: doc.projectId, target, mode: 'edit' };
    doc.untitled = null;
    doc.title = '';
    doc.root = saved.root;
    doc.access = 'writable';
    this.store.retarget(oldKey, tab);
    layout.retarget(oldKey, tab);
    this.store.track(doc);
    this.#refreshDirty();
    this.apply({ effects: this.c.readOnly.reconfigure(this.#readOnlyExt()) });
    this.renamed(oldKey);
    // The strip remounts the tab under its new id: its new editor takes the caret.
    if (focused) editorFocus.request(id);
    // What follows a file's buffer (its language server) starts now that there is a file.
    for (const service of BUFFER_SERVICES) service.attach(this);
  }

  /** Text kept from last time comes back over what was read: one undoable edit. */
  restore(text: string): void {
    this.apply(planReload(this.state, text, { restore: true }).spec);
  }

  /**
   * Last time's edits of this file come back over it: as they were when the file is still the one
   * they were made on, else as a conflict with the file as it is now. `same`: there was nothing
   * to bring back.
   */
  restoreDraft(kept: KeptText, file: TextFile): 'same' | 'restored' | 'conflict' {
    if (kept.text === file.text) return 'same';
    this.restore(kept.text);
    if (madeOn(kept.baseVersion, file.version)) return 'restored';
    // As a conflict that came up while the edits were made: the buffer stays on the version and in
    // the encoding they were made on, and the file as it is now waits in the strip. So the next
    // draft keeps that version, and only Keep mine or Use the disk version ends the conflict.
    this.pending = file;
    const meta = keptMeta(this.disk.meta, kept);
    this.disk = { version: kept.baseVersion, meta };
    this.doc.meta = meta;
    this.doc.lossy = meta.lossy;
    this.apply({ effects: this.c.readOnly.reconfigure(this.#readOnlyExt()) });
    this.doc.conflict = 'changed';
    return 'conflict';
  }

  /** Strip 5's Discard: the file as it is on disk again (an undo brings the edits back). */
  async discardRestored(): Promise<void> {
    const doc = this.doc;
    const root = doc.root;
    if (!root || this.#disposed) return;
    try {
      const encoding = this.disk.meta.source === 'requested' ? this.disk.meta.encoding : null;
      const opened = await workspace.fsOpenText(root.id, doc.target.path, encoding, null);
      if (opened.status !== 'ok' || this.#disposed) return;
      this.#reload(parseOpenedText(opened.data), true);
    } catch {
      return;
    }
    this.store.drafts.drop(doc);
  }

  /** The text as a draft keeps it, with the version its edits were made on. */
  kept(): KeptText {
    return {
      text: serialize(this.state),
      encoding: this.disk.meta.encoding,
      bom: this.disk.meta.bom,
      baseVersion: this.disk.version,
    };
  }

  /** Keep mine: write the buffer over the disk version the strip showed (a click only). */
  async keepMine(): Promise<SaveOutcome> {
    const doc = this.doc;
    if (doc.conflict === 'changed' && this.pending)
      this.disk = { version: this.pending.version, meta: this.disk.meta };
    if (doc.conflict === 'deleted') doc.deleted = true;
    doc.conflict = null;
    this.pending = null;
    return this.save({ byUser: true });
  }

  /** The disk's text replaces the buffer's (an undo brings the edits back). */
  takeDisk(): void {
    const file = this.pending;
    if (!file) return;
    this.pending = null;
    this.doc.conflict = null;
    this.#reload(file, true);
  }

  /** Compare's right side becomes the buffer (one undoable edit; the breaks map through it). */
  applyText(text: string): void {
    const plan = planReload(this.state, text, { edit: true, topLine: this.#topLine() });
    this.apply(plan.spec);
  }

  // ---- The disk ----

  diskChanged(): Promise<void> {
    if (this.#disposed) return Promise.resolve();
    if (this.doc.saving || this.#checking) {
      this.#checkAgain = true;
      return this.#checking ?? Promise.resolve();
    }
    this.#checking = this.#checkDisk(false).finally(() => {
      this.#checking = null;
      if (this.#checkAgain && !this.doc.saving) {
        this.#checkAgain = false;
        void this.diskChanged();
      }
    });
    return this.#checking;
  }

  async #checkDisk(afterConflict: boolean): Promise<void> {
    const doc = this.doc;
    const root = doc.root;
    if (!root) return;
    try {
      const stat = await workspace.fsStat(root.id, [doc.target.path]);
      const item = stat.status === 'ok' ? stat.data[0] : null;
      if (!item?.stat) {
        if (item?.error === 'notFound') {
          doc.deleted = true;
          if (doc.isDirty || afterConflict) doc.conflict = 'deleted';
        }
        return;
      }
      if (!afterConflict && !doc.deleted && item.stat.version.tag === this.disk.version?.tag) return;
      const opened = await workspace.fsOpenText(
        root.id,
        doc.target.path,
        chosenEncoding(this.disk.meta),
        null,
      );
      if (opened.status !== 'ok' || this.#disposed) return;
      const file = { data: parseOpenedText(opened.data) };
      doc.deleted = false;
      const same = !!file.data.version.sha256 && file.data.version.sha256 === this.disk.version?.sha256;
      if (same) {
        this.disk = { version: file.data.version, meta: this.disk.meta };
        if (doc.conflict === 'deleted') doc.conflict = null;
        return;
      }
      if (!doc.isDirty && !doc.conflict) {
        this.#reload(file.data, false);
        return;
      }
      this.pending = file.data;
      doc.conflict = 'changed';
    } catch {
      // The next change or the next save looks again.
    }
  }

  #reload(file: TextFile, undoable: boolean): void {
    const plan = planReload(this.state, file.text, {
      topLine: this.#topLine(),
      fallbackEol: fallbackEol(file.meta),
    });
    const spec = undoable
      ? { ...plan.spec, annotations: [Transaction.userEvent.of('reload.takeDisk')] }
      : plan.spec;
    this.apply(spec);
    if (!plan.crude && plan.changed.length && !undoable)
      this.#flash(changedLines(this.state.doc, plan.changed));
    this.disk = { version: file.version, meta: file.meta };
    this.#savedDoc = this.state.doc;
    this.#savedBreaks = this.state.field(eolField).breaks;
    const doc = this.doc;
    doc.meta = file.meta;
    doc.lossy = file.meta.lossy;
    doc.isDirty = false;
    this.apply({ effects: this.c.readOnly.reconfigure(this.#readOnlyExt()) });
    this.#facts(true);
  }

  #readOnlyExt() {
    return readOnlyExtension(!this.#canWrite(this.disk.meta));
  }

  // ---- Toggles and navigation ----

  /** Wrap lines and Show spaces, the app's settings (`FilesStore.shows`). */
  show(view: TextView): void {
    this.apply({
      effects: [
        this.c.wrap.reconfigure(wrapExtension(view.wrap)),
        this.c.whitespace.reconfigure(whitespaceExtension(view.whitespace)),
      ],
    });
  }

  setIndent(indent: Indentation): void {
    this.indentation = indent;
    this.doc.indentation = indent;
    this.apply({ effects: this.c.indent.reconfigure(indentExtension(indent)) });
  }

  /** Every line's indentation as `to` writes it, as one undoable edit. */
  convertIndent(to: Indentation): void {
    const { doc, tabSize, readOnly } = this.state;
    if (readOnly) return;
    const changes: ChangeSpec[] = [];
    for (let n = 1; n <= doc.lines; n++) {
      const line = doc.line(n);
      const next = convertedIndent(line.text, tabSize, to);
      if (next === null) continue;
      const own = /^[ \t]*/u.exec(line.text)?.[0].length ?? 0;
      changes.push({ from: line.from, to: line.from + own, insert: next });
    }
    this.setIndent(to);
    if (changes.length > 0)
      this.apply({
        changes,
        annotations: [isolateHistory.of('full'), Transaction.userEvent.of('input.indent')],
      });
  }

  /** Every line break of the file, as one undoable edit. */
  setEol(kind: EolKind): void {
    if (!this.state.readOnly) this.apply(convertEols(this.state, kind));
  }

  /** For this tab; null: plain text. */
  setLanguage(name: string | null): Promise<void> {
    return this.#useLanguage(name === null ? null : languageNamed(name));
  }

  /**
   * Saves the file in another encoding (a pick of the user's); what it cannot hold is refused. One
   * that is not written leaves the file in its own encoding, and its strip names the one tried and
   * tries it again (`retrySave`).
   */
  async saveWith(encoding: SaveEncoding, options: SaveOptions = {}): Promise<SaveOutcome> {
    const before = this.disk.meta;
    const meta: TextMeta = { ...before, ...encoding, source: 'requested' };
    this.disk = { ...this.disk, meta };
    const outcome = await this.#write({ format: true, byUser: true, ...options });
    if (outcome !== 'saved') this.disk = { ...this.disk, meta: before };
    this.doc.triedEncoding = outcome === 'failed' || outcome === 'readOnly' ? encoding : null;
    this.doc.meta = this.disk.meta;
    return outcome;
  }

  /** The strips' Try again and Overwrite: the save that was not written, in the encoding it tried. */
  retrySave(options: SaveOptions = {}): Promise<SaveOutcome> {
    const tried = this.doc.triedEncoding;
    return tried ? this.saveWith(tried, options) : this.save(options);
  }

  /** Its file has another name or place: its language follows, and what serves it. */
  renamed(oldKey: string): void {
    void this.#detectLanguage(this.state.sliceDoc(0, 200));
    for (const service of BUFFER_SERVICES) service.renamed?.(this, oldKey);
  }

  /** The access changed (Overwrite cleared the read-only attribute). */
  refreshAccess(): void {
    this.apply({ effects: this.c.readOnly.reconfigure(this.#readOnlyExt()) });
  }

  /** Puts the caret at a line, or selects a part of it, and lights the line for a moment. */
  reveal(at: { line: number; from?: number; to?: number }): void {
    const doc = this.state.doc;
    const line = doc.line(Math.min(Math.max(1, at.line), doc.lines));
    const within = (n: number) => line.from + Math.min(Math.max(0, n), line.length);
    const from = within(at.from ?? 0);
    const to = at.to === undefined ? from : Math.max(from, within(at.to));
    this.apply({
      selection: EditorSelection.single(from, to),
      effects: EditorView.scrollIntoView(from, { y: 'center' }),
      annotations: Transaction.addToHistory.of(false),
    });
    this.#flash([line.from]);
  }

  #unlit: ReturnType<typeof setTimeout> | null = null;

  #flash(starts: readonly number[]): void {
    if (starts.length === 0) return;
    if (this.#unlit !== null) clearTimeout(this.#unlit);
    const light = (value: readonly number[] | null) =>
      this.apply({ effects: flashLines.of(value), annotations: Transaction.addToHistory.of(false) });
    light(starts);
    this.#unlit = setTimeout(() => light(null), FLASH_MS);
  }

  /** The first line holding `text`, 1-based, or null. */
  find(text: string): number | null {
    const needle = text
      .trim()
      .split(/\r\n?|\n/u)[0]
      ?.trim();
    if (!needle) return null;
    const at = this.state.doc.toString().indexOf(needle);
    return at < 0 ? null : this.state.doc.lineAt(at).number;
  }

  /** The file's definitions and headings. */
  outline(): OutlineItem[] {
    return outlineOf(this.view?.state ?? this.state);
  }

  text(): string {
    return this.state.doc.toString();
  }

  diskVersion(): FileVersion | null {
    return this.disk.version;
  }

  selection(): string {
    const { ranges, main } = this.state.selection;
    if (ranges.length !== 1 || main.empty) return '';
    const doc = this.state.doc;
    if (doc.lineAt(main.from).number !== doc.lineAt(main.to).number) return '';
    return this.state.sliceDoc(main.from, main.to);
  }

  replaceText(next: string): (() => boolean) | null {
    if (this.#disposed || !this.#canWrite(this.disk.meta)) return null;
    const old = this.state.doc.toString();
    if (old === next) return null;
    // One change from the first to the last character that differ: one step of undo.
    let head = 0;
    while (head < old.length && head < next.length && old.charCodeAt(head) === next.charCodeAt(head)) head++;
    let tail = 0;
    while (
      tail < old.length - head &&
      tail < next.length - head &&
      old.charCodeAt(old.length - 1 - tail) === next.charCodeAt(next.length - 1 - tail)
    )
      tail++;
    const inserted = next.slice(head, next.length - tail);
    this.apply({
      changes: { from: head, to: old.length - tail, insert: inserted },
      userEvent: 'input.replace.all',
    });
    const after = this.state.doc;
    return () => {
      if (this.#disposed || !this.state.doc.eq(after)) return false;
      this.apply({
        changes: { from: head, to: head + inserted.length, insert: old.slice(head, old.length - tail) },
        userEvent: 'input.replace.all',
      });
      return true;
    };
  }

  command(name: 'quickFix'): boolean {
    const view = this.view;
    const commands = view?.state.facet(editorCommands)[0];
    if (!view || !commands?.[name]()) return false;
    view.focus();
    return commands.run[name](view);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#unlit !== null) clearTimeout(this.#unlit);
    this.#unlook();
    this.store.autosave.cancel(this.doc.key);
    for (const service of BUFFER_SERVICES) service.detach(this);
    this.view = null;
  }
}
