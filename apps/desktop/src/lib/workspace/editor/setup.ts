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
import { lookNow } from '$lib/theme.svelte';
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

/**
 * The app's syntax colours: the chat's `syn-*` classes (styles/prose.css), so the theme follows
 * the app's. Keywords with `self`, primitive types and tag names, strings, numbers, comments;
 * names of functions, types and fields are plain text.
 */
const appHighlight = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.modifier,
      tags.controlKeyword,
      tags.operatorKeyword,
      tags.self,
      tags.standard(tags.typeName),
      tags.tagName,
    ],
    class: 'syn-keyword',
  },
  {
    tag: [tags.string, tags.special(tags.string), tags.regexp, tags.character, tags.attributeValue],
    class: 'syn-string',
  },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], class: 'syn-number' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], class: 'syn-comment' },
  { tag: [tags.inserted], class: 'syn-addition' },
  { tag: [tags.deleted, tags.invalid], class: 'syn-deletion' },
  { tag: tags.heading, class: 'syn-heading' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.link, textDecoration: 'underline' },
]);

/** CodeMirror sizes its own controls in percent; nothing in the app is under 12 px. */
const SMALL = 'var(--fs-caption)';

/** The marks that close a panel: the find panel's, a dialog's (a line number, a new name). */
const closeMarks = (state = '') =>
  ['.cm-panel.cm-search [name=close]', '.cm-dialog-close'].map((s) => `${s}${state}`).join(', ');

/** One theme for both app themes: every colour is an app token. */
export const appTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--fg)',
    backgroundColor: 'var(--ground)',
    fontSize: 'var(--fs-code)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: 'var(--lh-code)' },
  '.cm-content': { caretColor: 'var(--fg)', padding: '6px 0', fontVariantLigatures: 'none' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--fg)', borderLeftWidth: '1.5px' },
  '.cm-selectionBackground': { backgroundColor: 'var(--editor-selection) !important' },
  // Selected code keeps its colours (the app's own selection is plain text).
  '.cm-content ::selection': { backgroundColor: 'var(--editor-selection)', color: 'currentcolor' },
  '.cm-gutters': { backgroundColor: 'var(--ground)', color: 'var(--fg-faint)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 14px', minWidth: '44px' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg-muted)' },
  '.cm-activeLine': { backgroundColor: 'var(--hover)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--hover)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--selected)', color: 'inherit' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'transparent', color: 'var(--error-text)' },
  '.cm-searchMatch': { backgroundColor: 'var(--editor-find)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--editor-find-current)' },
  // Text in a match is plain: a syntax colour would not read on amber.
  '.cm-searchMatch, .cm-searchMatch *': { color: 'var(--fg)' },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--hover)',
    border: '1px solid var(--line)',
    color: 'var(--fg-muted)',
    padding: '0 4px',
    borderRadius: '4px',
    cursor: 'default',
  },
  '.cm-foldGutter .cm-gutterElement': { color: 'var(--fg-faint)', padding: '0 4px', cursor: 'default' },
  '.cm-foldGutter span': { cursor: 'default' },
  '.cm-tooltip': {
    backgroundColor: 'var(--card)',
    color: 'var(--fg)',
    border: '1px solid var(--line-strong)',
    borderRadius: '8px',
    boxShadow: 'var(--depth-pop)',
  },
  '.cm-tooltip .cm-tooltip-section:not(:first-child)': { borderTopColor: 'var(--line)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    padding: '2px 8px',
    fontFamily: 'var(--font-mono)',
    cursor: 'default',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--selected-base)',
    color: 'var(--fg)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > completion-section': {
    borderBottomColor: 'var(--line)',
    color: 'var(--fg-muted)',
    opacity: '1',
  },
  '.cm-completionDetail': { color: 'var(--fg-muted)' },
  // What an entry is, one letter or sign of the list's own size; a word of the file is an "a".
  '.cm-completionIcon': { fontSize: 'inherit', color: 'var(--fg-muted)', opacity: '1' },
  '.cm-completionIcon-text:after': { content: '"a"', fontSize: 'inherit', verticalAlign: 'baseline' },
  '.cm-completionListIncompleteTop:before, .cm-completionListIncompleteBottom:after': {
    color: 'var(--fg-faint)',
    opacity: '1',
  },
  '.cm-snippetField': { backgroundColor: 'var(--hover)' },
  '.cm-snippetFieldPosition': { borderLeftColor: 'var(--fg-faint)' },
  '.cm-panels': { backgroundColor: 'var(--ground)', color: 'var(--fg)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--line)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--line)' },
  '.cm-panel.cm-search, .cm-dialog': {
    padding: '6px 38px 6px 10px',
    fontSize: SMALL,
    fontFamily: 'var(--font-sans)',
  },
  '.cm-panel.cm-search label, .cm-dialog label': { fontSize: SMALL, color: 'var(--fg-muted)' },
  [closeMarks()]: {
    top: '5px',
    right: '8px',
    width: '24px',
    height: '24px',
    borderRadius: '6px',
    backgroundColor: 'transparent',
    color: 'var(--fg-muted)',
    fontSize: '16px',
    lineHeight: '1',
  },
  [closeMarks(':hover')]: { backgroundColor: 'var(--hover)', color: 'var(--fg)' },
  [closeMarks(':active')]: { backgroundColor: 'var(--pressed)' },
  '.cm-textfield': {
    backgroundColor: 'var(--card)',
    color: 'var(--fg)',
    border: '1px solid var(--line-strong)',
    borderRadius: '6px',
    padding: '2px 6px',
    fontSize: SMALL,
  },
  '.cm-textfield:focus': { borderColor: 'var(--fg)', outline: 'none' },
  '.cm-button, .cm-button:active': {
    backgroundImage: 'none',
    backgroundColor: 'var(--selected)',
    color: 'var(--fg)',
    border: '1px solid transparent',
    borderRadius: '6px',
    padding: '2px 8px',
    fontSize: SMALL,
  },
  '.cm-button:hover': { backgroundImage: 'linear-gradient(var(--hover), var(--hover))' },
  '.cm-button:active': { backgroundImage: 'linear-gradient(var(--pressed), var(--pressed))' },
  '.cm-highlightSpace': {
    backgroundImage: 'radial-gradient(circle at 50% 55%, var(--fg-faint) 12%, transparent 5%)',
  },
  '.cm-highlightTab': { backgroundImage: 'none', borderBottom: '1px dotted var(--fg-faint)' },
  '.cm-specialChar': { color: 'var(--attention-text)' },
  '.cm-trailingSpace': { backgroundColor: 'var(--diff-del)' },
  '.cm-placeholder': { color: 'var(--fg-faint)' },
  '.cm-changeBar': { width: '3px', marginLeft: '2px' },
  '.cm-changeBar .cm-gutterElement': { padding: '0' },
  '.cm-changeBar .cm-changed': {
    height: '100%',
    backgroundColor: 'var(--attention-fill)',
    boxShadow: 'inset 0 0 0 1px var(--edge-attention)',
  },
  '.cm-flashLine': { backgroundColor: 'var(--editor-flash)', transition: 'background-color 0.7s' },
});

/** Which of CodeMirror's own rules apply (`&dark` or `&light`), where the app has no token for it. */
export const darkExtension = (): Extension => EditorView.darkTheme.of(lookNow().theme === 'dark');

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
        light: 'var(--line)',
        dark: 'var(--line)',
        activeLight: 'var(--line-strong)',
        activeDark: 'var(--line-strong)',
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
    c.dark.of(darkExtension()),
    appTheme,
  ];
}

/** Tauri's style nonce, read from the page (it adds one when the HTML has an inline style). */
export function pageNonce(): string | null {
  if (typeof document === 'undefined') return null;
  const el = document.querySelector<HTMLElement>('style[nonce]');
  return el?.nonce || el?.getAttribute('nonce') || null;
}
