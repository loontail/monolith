// The editor's extensions (W3-14; U1, L8): CodeMirror 6 with the app's theme, the size
// bands of spike-ide recs 16-17, and the extension registry later work packages add to.
//
// Bands: "full" has highlighting, folding, bracket matching, auto-close and indent guides;
// "plain" (above 5 MB, or a line over 128 KiB) has none of them and no wrapping, which
// keeps typing at about 7 ms per key up to 21 MB (S-IDE-2 rows 3.2, 3.3, 3.6).

import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  type LanguageSupport,
  syntaxHighlighting,
} from '@codemirror/language';
import {
  gotoLine,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
} from '@codemirror/search';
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
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { indentationMarkers } from '@replit/codemirror-indentation-markers';
import type { Indentation } from '../indent';
import { editorCompletion, lspSlot } from '../lsp/features';
import { reviewMarks } from './review';

export type Band = 'full' | 'plain';

/** Everything up to this size gets the full editor (spike-ide rec 16). */
export const FULL_MAX_BYTES = 5 * 1024 * 1024;
/** Above this size the file does not open in the editor (rec 16). */
export const EDIT_MAX_BYTES = 20 * 1024 * 1024;
/** A longer line turns highlighting and wrapping off (rec 17). */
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
 * The editor's extension registry (ide-program §4.2): each entry gets its own compartment.
 * W4-02 (settings, vim, emacs, the overview ruler), W4-03 (attribution, review marks), W4-04
 * (the git gutter), W4-10 (language servers) and W5-09 add one line here and never edit
 * CodeEditor.svelte.
 */
export interface EditorExtension {
  readonly id: string;
  readonly build: (ctx: EditorContext) => Extension;
}

export const EDITOR_EXTENSIONS: readonly EditorExtension[] = [
  // W3-14: words of the file as completions; W4-10: the language server's, when one serves
  // the file (one source, so the two never mix).
  {
    id: 'words',
    build: (ctx) =>
      ctx.readOnly ? [] : autocompletion({ override: [editorCompletion], activateOnTyping: true }),
  },
  // W4-10: the language server's features, filled in once its server runs (lsp/clients).
  { id: 'lsp', build: () => lspSlot.of([]) },
  // W4-03: Claude's changes that wait for review, with Keep and Revert (not in the plain band).
  { id: 'review', build: (ctx) => (ctx.band === 'plain' ? [] : reviewMarks()) },
];

/** The app's syntax colours (the chat's `syn-*` classes, so the theme follows the app's). */
const appHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.controlKeyword, tags.operatorKeyword], class: 'syn-keyword' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.character], class: 'syn-string' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], class: 'syn-number' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.heading],
    class: 'syn-title',
  },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.standard(tags.name)], class: 'syn-type' },
  { tag: [tags.attributeName, tags.propertyName], class: 'syn-attr' },
  { tag: [tags.tagName, tags.angleBracket], class: 'syn-tag' },
  {
    tag: [tags.special(tags.variableName), tags.self, tags.labelName, tags.macroName],
    class: 'syn-variable',
  },
  { tag: [tags.meta, tags.processingInstruction, tags.annotation], class: 'syn-meta' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], class: 'syn-comment' },
  { tag: [tags.inserted], class: 'syn-addition' },
  { tag: [tags.deleted, tags.invalid], class: 'syn-deletion' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.link, textDecoration: 'underline' },
]);

/** One theme for both app themes: every colour is an app token. */
const appTheme = EditorView.theme({
  '&': { height: '100%', color: 'var(--body)', backgroundColor: 'var(--background)', fontSize: '12.5px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '20px' },
  '.cm-content': { caretColor: 'var(--foreground)', padding: '6px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--foreground)', borderLeftWidth: '1.5px' },
  '.cm-selectionBackground': { backgroundColor: 'var(--editor-selection) !important' },
  '.cm-content ::selection': { backgroundColor: 'var(--editor-selection)' },
  '.cm-gutters': { backgroundColor: 'var(--background)', color: 'var(--faint)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 14px', minWidth: '44px' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--body)' },
  '.cm-activeLine': { backgroundColor: 'var(--editor-line)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--editor-match)' },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--editor-match)',
    outline: '1px solid var(--border-strong)',
  },
  '&.cm-focused .cm-nonmatchingBracket': { color: 'var(--state-error)' },
  '.cm-searchMatch': { backgroundColor: 'var(--editor-find)', outline: '1px solid var(--border-strong)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--editor-find-current)' },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--hover)',
    border: '1px solid var(--border)',
    color: 'var(--muted-foreground)',
    padding: '0 4px',
    borderRadius: '4px',
  },
  '.cm-foldGutter .cm-gutterElement': { color: 'var(--faint)', padding: '0 4px', cursor: 'pointer' },
  '.cm-tooltip': {
    backgroundColor: 'var(--popover)',
    color: 'var(--popover-foreground)',
    border: '1px solid var(--border-strong)',
    borderRadius: '6px',
    boxShadow: '0 8px 24px var(--shadow-color)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px', fontFamily: 'var(--font-mono)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--selected)',
    color: 'var(--foreground)',
  },
  '.cm-panels': { backgroundColor: 'var(--background)', color: 'var(--body)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
  '.cm-panel.cm-search': { padding: '6px 10px', fontSize: '12px', fontFamily: 'var(--font-sans)' },
  '.cm-panel.cm-search label': { fontSize: '12px', color: 'var(--muted-foreground)' },
  '.cm-panel.cm-search [name=close]': { color: 'var(--faint)', cursor: 'pointer' },
  '.cm-textfield': {
    backgroundColor: 'var(--input)',
    color: 'var(--foreground)',
    border: '1px solid var(--border-strong)',
    borderRadius: '5px',
    padding: '2px 6px',
    fontSize: '12px',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--secondary)',
    color: 'var(--foreground)',
    border: '1px solid var(--border-strong)',
    borderRadius: '5px',
    padding: '2px 8px',
    fontSize: '12px',
  },
  '.cm-gotoLine': { fontSize: '12px' },
  '.cm-highlightSpace': {
    backgroundImage: 'radial-gradient(circle at 50% 55%, var(--faint) 12%, transparent 5%)',
  },
  '.cm-highlightTab': { backgroundImage: 'none', borderBottom: '1px dotted var(--faint)' },
  '.cm-specialChar': { color: 'var(--state-attention)' },
  '.cm-changeBar': { width: '3px', marginLeft: '2px' },
  '.cm-changeBar .cm-gutterElement': { padding: '0' },
  '.cm-changeBar .cm-changed': { height: '100%', backgroundColor: 'var(--state-attention)', opacity: '0.75' },
  '.cm-flashLine': { backgroundColor: 'var(--editor-flash)', transition: 'background-color 0.7s' },
});

/** The compartments a buffer reconfigures. */
export interface Compartments {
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
  if (band === 'plain') return [];
  return [
    syntaxHighlighting(appHighlight),
    foldGutter({ openText: '⌄', closedText: '›' }),
    bracketMatching(),
    closeBrackets(),
    indentOnInput(),
    indentationMarkers({
      thickness: 1,
      colors: {
        light: 'rgb(0 0 0 / 8%)',
        dark: 'rgb(255 255 255 / 7%)',
        activeLight: 'rgb(0 0 0 / 20%)',
        activeDark: 'rgb(255 255 255 / 18%)',
      },
    }),
  ];
}

export const readOnlyExtension = (readOnly: boolean): Extension =>
  readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(true)] : [];

export const wrapExtension = (wrap: boolean): Extension => (wrap ? EditorView.lineWrapping : []);
export const whitespaceExtension = (on: boolean): Extension => (on ? highlightWhitespace() : []);

export function indentExtension(indent: Indentation): Extension {
  return [indentUnit.of(indent.tabs ? '\t' : ' '.repeat(indent.size)), EditorState.tabSize.of(indent.size)];
}

/** VS Code's chords where CodeMirror's differ: Ctrl+G goes to a line, Ctrl+H opens replace. */
const ideKeys = keymap.of([
  { key: 'Mod-g', run: gotoLine, preventDefault: true },
  { key: 'Mod-h', run: openSearchPanel, preventDefault: true },
]);

export interface SetupOptions {
  band: Band;
  readOnly: boolean;
  indent: Indentation;
  language: LanguageSupport | null;
  wrap: boolean;
  whitespace: boolean;
  name: string;
  /** Tauri's style nonce, when the page has one (spike-ide rec 19). */
  nonce: string | null;
}

/** The whole set, in the order CodeMirror's basic setup uses. */
export function setup(c: Compartments, o: SetupOptions): Extension[] {
  const ctx: EditorContext = { band: o.band, readOnly: o.readOnly, name: o.name };
  return [
    o.nonce ? EditorView.cspNonce.of(o.nonce) : [],
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    c.band.of(bandExtension(o.band)),
    c.language.of(languageExtension(o.band, o.language)),
    c.readOnly.of(readOnlyExtension(o.readOnly)),
    c.wrap.of(wrapExtension(o.wrap)),
    c.whitespace.of(whitespaceExtension(o.whitespace)),
    c.indent.of(indentExtension(o.indent)),
    ...EDITOR_EXTENSIONS.map((entry, i) => (c.registry[i] as Compartment).of(entry.build(ctx))),
    ideKeys,
    keymap.of([
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
      indentWithTab,
    ]),
    appTheme,
  ];
}

/** Tauri's style nonce, read from the page (it adds one when the HTML has an inline style). */
export function pageNonce(): string | null {
  if (typeof document === 'undefined') return null;
  const el = document.querySelector<HTMLElement>('style[nonce]');
  return el?.nonce || el?.getAttribute('nonce') || null;
}
