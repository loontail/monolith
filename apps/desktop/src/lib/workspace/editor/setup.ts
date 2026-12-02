// The editor's extensions: CodeMirror 6 with the app's theme, the size
// bands, and the extension registry other areas add to.
//
// Bands: "full" has highlighting, folding, bracket matching and auto-close; "plain" (above 5 MB, or a
// line over 128 KiB) has none of them and no wrapping, which keeps typing at about 7 ms per key up to
// 21 MB.

import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab, redo } from '@codemirror/commands';
import {
  bracketMatching,
  foldKeymap,
  indentOnInput,
  indentUnit,
  type LanguageSupport,
  syntaxHighlighting,
} from '@codemirror/language';
import { highlightSelectionMatches, selectNextOccurrence, selectSelectionMatches } from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  highlightWhitespace,
  keymap,
  rectangularSelection,
  scrollPastEnd,
} from '@codemirror/view';
import type { Indentation } from '../indent';
import { editorCompletion, lspSlot } from '../lsp/features';
import { blameSlot } from './blame';
import { find } from './find';
import { flash } from './flash';
import { folds, gap, numbers } from './gutters';
import { appHighlight, darkExtension, editorTheme, textTheme } from './theme';

export type Band = 'full' | 'plain';

/** Everything up to this size gets the full editor. */
export const FULL_MAX_BYTES = 5 * 1024 * 1024;
/** Above this size the file does not open in the editor. */
export const EDIT_MAX_BYTES = 20 * 1024 * 1024;
/** A longer line turns highlighting and wrapping off. */
export const LONG_LINE = 128 * 1024;

/** The band for a file of `bytes` whose longest line has `longest` characters. */
export function bandFor(bytes: number, longest: number): Band {
  return bytes > FULL_MAX_BYTES || longest > LONG_LINE ? 'plain' : 'full';
}

/** The longest line of a text, in characters. */
export function longestLine(text: string): number {
  let longest = 0;
  let start = 0;
  for (;;) {
    const n = text.indexOf('\n', start);
    const end = n < 0 ? text.length : n;
    if (end - start > longest) longest = end - start;
    if (n < 0) return longest;
    start = n + 1;
  }
}

/** What an extension of the registry gets to build itself. */
export interface EditorContext {
  readonly band: Band;
  readonly readOnly: boolean;
  /** The file's name ("main.rs"). */
  readonly name: string;
}

/**
 * The editor's extension registry: each entry gets its own compartment. An area
 * adds one line here and never edits CodeEditor.svelte.
 */
export interface EditorExtension {
  readonly id: string;
  readonly build: (ctx: EditorContext) => Extension;
}

export const EDITOR_EXTENSIONS: readonly EditorExtension[] = [
  // Words of the file as completions; the language server's, when one serves the file (one source,
  // so the two never mix).
  {
    id: 'words',
    build: (ctx) =>
      ctx.readOnly ? [] : autocompletion({ override: [editorCompletion], activateOnTyping: true }),
  },
  // The language server's features, filled in once its server runs (lsp/clients).
  { id: 'lsp', build: () => lspSlot.of([]) },
  // Who wrote each line, filled in while the tab shows Blame (components/file/FileBlame.svelte).
  { id: 'blame', build: () => blameSlot.of([]) },
];

/** The compartments a buffer reconfigures. */
export interface Compartments {
  dark: Compartment;
  language: Compartment;
  band: Compartment;
  readOnly: Compartment;
  wrap: Compartment;
  whitespace: Compartment;
  indent: Compartment;
  registry: Compartment[];
}

export function compartments(): Compartments {
  return {
    dark: new Compartment(),
    language: new Compartment(),
    band: new Compartment(),
    readOnly: new Compartment(),
    wrap: new Compartment(),
    whitespace: new Compartment(),
    indent: new Compartment(),
    registry: EDITOR_EXTENSIONS.map(() => new Compartment()),
  };
}

export const languageExtension = (band: Band, language: LanguageSupport | null): Extension =>
  band === 'full' && language ? language : [];

export function bandExtension(band: Band): Extension {
  if (band === 'plain') return gap();
  return [syntaxHighlighting(appHighlight), folds(), bracketMatching(), closeBrackets(), indentOnInput()];
}

export const readOnlyExtension = (readOnly: boolean): Extension =>
  readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(true)] : [];

export const wrapExtension = (wrap: boolean): Extension => (wrap ? EditorView.lineWrapping : []);
export const whitespaceExtension = (on: boolean): Extension => (on ? highlightWhitespace() : []);

export function indentExtension(indent: Indentation): Extension {
  return [indentUnit.of(indent.tabs ? '\t' : ' '.repeat(indent.size)), EditorState.tabSize.of(indent.size)];
}

/** CodeMirror's keys that are the app's: back and forward, and "only in the selection". */
const TAKEN: ReadonlySet<string> = new Set(['Alt-ArrowLeft', 'Alt-ArrowRight', 'Alt-l']);

export interface SetupOptions {
  band: Band;
  readOnly: boolean;
  indent: Indentation;
  language: LanguageSupport | null;
  wrap: boolean;
  whitespace: boolean;
  name: string;
  /** Tauri's style nonce, when the page has one. */
  nonce: string | null;
}

/** The whole set, in the order CodeMirror's basic setup uses. */
export function setup(c: Compartments, o: SetupOptions): Extension[] {
  const ctx: EditorContext = { band: o.band, readOnly: o.readOnly, name: o.name };
  return [
    o.nonce ? EditorView.cspNonce.of(o.nonce) : [],
    // The text box is named by its file, and is a tab stop by its own attribute too, so the scroller
    // around it is reached by the keys in every tool's eyes (axe `scrollable-region-focusable`).
    EditorView.contentAttributes.of({ 'aria-label': o.name, tabindex: '0' }),
    numbers(),
    // The caret's line is lit, its number in the text's colour.
    highlightActiveLine(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    // The last line can be scrolled up to the top, as `file` draws it.
    scrollPastEnd(),
    EditorState.allowMultipleSelections.of(true),
    rectangularSelection(),
    crosshairCursor(),
    highlightSelectionMatches(),
    c.band.of(bandExtension(o.band)),
    c.language.of(languageExtension(o.band, o.language)),
    c.readOnly.of(readOnlyExtension(o.readOnly)),
    c.wrap.of(wrapExtension(o.wrap)),
    c.whitespace.of(whitespaceExtension(o.whitespace)),
    c.indent.of(indentExtension(o.indent)),
    ...EDITOR_EXTENSIONS.map((entry, i) => (c.registry[i] as Compartment).of(entry.build(ctx))),
    find(),
    flash(),
    keymap.of([
      ...closeBracketsKeymap,
      ...defaultKeymap.filter((b) => !TAKEN.has(b.key ?? '')),
      { key: 'Mod-Shift-l', run: selectSelectionMatches },
      { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
      ...historyKeymap,
      { key: 'Mod-Shift-z', run: redo, preventDefault: true },
      ...foldKeymap,
      ...completionKeymap,
      indentWithTab,
    ]),
    c.dark.of(darkExtension()),
    textTheme,
    editorTheme,
  ];
}

/** Tauri's style nonce, read from the page (it adds one when the HTML has an inline style). */
export function pageNonce(): string | null {
  if (typeof document === 'undefined') return null;
  const el = document.querySelector<HTMLElement>('style[nonce]');
  return el?.nonce || el?.getAttribute('nonce') || null;
}
