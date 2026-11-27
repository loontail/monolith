// An open file's text (W3-14): its CodeMirror state, the version the disk had when it was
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
import type { FileVersion, SaveEncoding, TextFile, TextMeta } from '$lib/ipc/bindings';
import { layout } from '$lib/stores';
import { onLook } from '$lib/theme.svelte';
import { parseOpenedText, workspace } from '$lib/workspace';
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
import type { BufferHandle, FileDoc, FilesStore, SaveOptions, SaveOutcome } from '../store.svelte';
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

/** Reads a tab's file into a buffer (or sets why it cannot be edited). */
export async function loadDoc(
  doc: FileDoc,
  store: FilesStore,
  encoding: string | null = null,
): Promise<void> {
  doc.status = 'loading';
  const root = await store.place(doc);
  if (!root) {
    doc.status = 'gone';
    return;
  }
  const path = doc.target.path;
  try {
    // One call, with the text as a raw body (no JSON for 5 MB of text); files over the
    // editor's limit are refused before they are read.
    const opened = await workspace.fsOpenText(root.id, path, encoding, EDIT_MAX_BYTES);
    if (opened.status !== 'ok') {
      const code = opened.error.code ?? '';
      if (code === 'tooLarge') {
        const stat = await workspace.fsStat(root.id, [path]);
        doc.bytes = stat.status === 'ok' ? (stat.data[0]?.stat?.size ?? 0) : 0;
      }
      doc.status =
        code === 'binary'
          ? 'binary'
          : code === 'notFound'
            ? 'gone'
            : code === 'tooLarge'
              ? 'tooLarge'
              : code === 'denied'
                ? 'refused'
                : 'failed';
      return;
    }
    const file = parseOpenedText(opened.data);
    doc.bytes = file.version.size;
    doc.access = file.access;
    doc.buffer?.dispose();
    doc.buffer = new Buffer(doc, store, file);
    doc.status = 'ready';
  } catch {
    doc.status = 'failed';
  }
}

export class Buffer implements BufferHandle {
  doc: FileDoc;
  readonly store: FilesStore;
  state: EditorState;
  view: EditorView | null = null;
  readonly c: Compartments = compartments();
  /** The disk as last read or written. */
  disk: { version: FileVersion; meta: TextMeta };
  /** The disk's text while a conflict waits for the user. */
  pending: TextFile | null = null;
  #savedDoc: Text;
  #savedBreaks: Uint8Array;
  /** Where the view was scrolled when it went (mapped through changes meanwhile). */
  #scroll: StateEffect<unknown> | null = null;
  band: Band;
  indentation: Indentation;
  #saveAgain = false;
  #checkAgain = false;
  #checking: Promise<void> | null = null;
  #disposed = false;
  #unlook: () => void;

  constructor(doc: FileDoc, store: FilesStore, file: TextFile) {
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
          wrap: doc.wrap,
          whitespace: doc.whitespace,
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

  /** The app's look changed: CodeMirror's dark or light rules, and new sizes to measure. */
  #relook(): void {
    this.apply({ effects: this.c.dark.reconfigure(darkExtension()) });
    this.view?.requestMeasure();
  }

  #canWrite(meta: TextMeta): boolean {
    const a = this.doc.access;
    return (
      !meta.lossy && (a === 'writable' || a === 'readOnlyAttribute') && !(this.doc.root?.readOnly ?? false)
    );
  }

  /** The language its name and its first line say. */
  async #detectLanguage(start: string): Promise<void> {
    const firstLine = start.slice(0, 200).split(/\r\n?|\n/u)[0] ?? '';
    await this.#useLanguage(languageFor(this.doc.name, firstLine));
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
    if (this.#disposed || !doc.root || !this.#canWrite(this.disk.meta)) return 'skipped';
    if (doc.saving) {
      this.#saveAgain = true;
      return 'skipped';
    }
    // Format on save, where it is on (W4-10). What fails there costs the formatting, never the save.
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
        if (options.overwriteReadOnly) doc.access = 'writable';
        this.#refreshDirty();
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

  /** Keep mine: write the buffer over the disk version the strip showed (a click only). */
  async keepMine(): Promise<SaveOutcome> {
    const doc = this.doc;
    if (doc.conflict === 'changed' && this.pending)
      this.disk = { version: this.pending.version, meta: this.disk.meta };
    if (doc.conflict === 'deleted') doc.deleted = true;
    doc.conflict = null;
    this.pending = null;
    return this.save();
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
      if (!afterConflict && !doc.deleted && item.stat.version.tag === this.disk.version.tag) return;
      const opened = await workspace.fsOpenText(
        root.id,
        doc.target.path,
        chosenEncoding(this.disk.meta),
        null,
      );
      if (opened.status !== 'ok' || this.#disposed) return;
      const file = { data: parseOpenedText(opened.data) };
      doc.deleted = false;
      const same = !!file.data.version.sha256 && file.data.version.sha256 === this.disk.version.sha256;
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

  setWrap(on: boolean): void {
    this.doc.wrap = on;
    this.apply({ effects: this.c.wrap.reconfigure(wrapExtension(on)) });
  }

  setWhitespace(on: boolean): void {
    this.doc.whitespace = on;
    this.apply({ effects: this.c.whitespace.reconfigure(whitespaceExtension(on)) });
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
    const outcome = await this.#write({ format: true, ...options });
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

  diskVersion(): FileVersion {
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
