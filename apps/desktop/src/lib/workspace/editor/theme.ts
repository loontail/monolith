// How the editor looks: one theme for both of the app's, every colour a token.
// The syntax colours are the chat's `syn-*` classes (styles/prose.css).

import { HighlightStyle, syntaxTree } from '@codemirror/language';
import { type Extension, RangeSetBuilder } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { lookNow } from '$lib/theme.svelte';

/**
 * Keywords with `self`, primitive types and tag names, strings, numbers, comments; names of
 * functions, types and fields are plain text. Rust's grammar names its primitive types as any
 * other type: `rustPrimitives` gives them the keyword colour.
 */
export const appHighlight = HighlightStyle.define([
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

/** The primitive types of Rust, as `@lezer/rust` reads them: a `TypeIdentifier` like `Session`. */
const RUST_PRIMITIVES: ReadonlySet<string> = new Set([
  'bool',
  'char',
  'str',
  'u8',
  'u16',
  'u32',
  'u64',
  'u128',
  'usize',
  'i8',
  'i16',
  'i32',
  'i64',
  'i128',
  'isize',
  'f32',
  'f64',
]);
/** The node `@lezer/rust` makes of every type's name, a primitive one's too. */
export const RUST_TYPE_NODE = 'TypeIdentifier';
/** A type's name that is one of Rust's primitive types: it takes the keyword colour. */
export const isRustPrimitive = (name: string): boolean => RUST_PRIMITIVES.has(name);
const primitiveMark = Decoration.mark({ class: 'syn-keyword' });

function primitivesOnScreen(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges)
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (node.name !== RUST_TYPE_NODE) return;
        if (isRustPrimitive(view.state.sliceDoc(node.from, node.to)))
          builder.add(node.from, node.to, primitiveMark);
      },
    });
  return builder.finish();
}

/** Part of the Rust language's support (languages.ts): `u16`, `str`, `bool` in the keyword colour. */
export const rustPrimitives: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = primitivesOnScreen(view);
    }

    update(u: ViewUpdate): void {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state))
        this.decorations = primitivesOnScreen(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

/** CodeMirror sizes its own controls in percent; nothing in the app is under 12 px. */
const SMALL = 'var(--fs-caption)';
/** From the edge of the text area to its numbers, and what lint marks stand in. */
export const EDGE_PX = 18;
/** Between the numbers and the text: the fold arrows' column, a chevron with room either side. */
export const GAP_PX = 24;
/** The fold arrow: the app's chevron, a size up from a row's 14 px beside text of 13. */
const FOLD_ICON_PX = 16;
const NUMBERS_PX = 24;

/** Text, numbers and colours: the editor's and those of the two sides of Compare. */
export const textTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--fg)',
    backgroundColor: 'var(--ground)',
    fontSize: 'var(--fs-code)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: 'var(--lh-code)' },
  '.cm-content': { caretColor: 'var(--fg)', padding: '10px 0', fontVariantLigatures: 'none' },
  '.cm-line': { padding: `0 ${EDGE_PX}px 0 0` },
  // A border's width snaps to whole device pixels (a 1.5 px one draws 1 px at 100 %): the caret is
  // a box of its own width instead.
  '.cm-cursor, .cm-dropCursor': {
    borderLeft: 'none',
    width: '1.5px',
    marginLeft: '-0.75px',
    backgroundColor: 'var(--fg)',
  },
  // Selected code keeps its colours (the app's own selection is plain text).
  '.cm-content ::selection': { backgroundColor: 'var(--editor-selection)', color: 'currentcolor' },
  '.cm-selectionBackground': { backgroundColor: 'var(--editor-selection) !important' },
  '.cm-gutters': {
    backgroundColor: 'var(--ground)',
    color: 'var(--fg-faint)',
    border: 'none',
    paddingLeft: `${EDGE_PX}px`,
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0', minWidth: `${NUMBERS_PX}px`, textAlign: 'right' },
});

/** The mark that closes a dialog of CodeMirror's (a new name). */
const closeMark = (state = '') => `.cm-dialog-close${state}`;

/** What only the editor itself has. */
export const editorTheme = EditorView.theme({
  '.cm-selectionMatch': { backgroundColor: 'var(--hover)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--selected)', color: 'inherit' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'transparent', color: 'var(--error-text)' },
  '.cm-searchMatch': { backgroundColor: 'var(--editor-find)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--editor-find-current)' },
  // Text in a match is plain: a syntax colour would not read on amber.
  '.cm-searchMatch, .cm-searchMatch *': { color: 'var(--fg)' },
  '.cm-findScope': { backgroundColor: 'var(--hover)' },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--hover)',
    border: '1px solid var(--line)',
    color: 'var(--fg-muted)',
    padding: '0 4px',
    borderRadius: '4px',
    cursor: 'default',
  },
  // The numbers and the text stay apart by the same gap with and without fold arrows.
  '.cm-foldGutter, .cm-gapGutter': { width: `${GAP_PX}px` },
  // The element is a line's height: the arrow stands in its middle, centred in the column.
  '.cm-foldGutter .cm-gutterElement': { padding: '0', cursor: 'default', display: 'flex' },
  '.cm-foldMark': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
    color: 'var(--fg-muted)',
    opacity: '0',
    cursor: 'pointer',
  },
  '.cm-foldMark svg': {
    display: 'block',
    flex: 'none',
    width: `${FOLD_ICON_PX}px`,
    height: `${FOLD_ICON_PX}px`,
    fill: 'none',
    stroke: 'currentcolor',
    strokeWidth: '2',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  '.cm-gutters:hover .cm-foldMark, .cm-foldMark[data-folded]': { opacity: '1' },
  '.cm-foldMark:hover': { color: 'var(--fg)' },
  // Lint marks stand left of the numbers, in the edge.
  '.cm-gutter-lint': { order: '-1', width: `${EDGE_PX}px`, marginLeft: `-${EDGE_PX}px` },
  '.cm-gutter-lint .cm-gutterElement': { padding: '0' },
  '.cm-tooltip': {
    backgroundColor: 'var(--card)',
    color: 'var(--fg)',
    border: '1px solid var(--line-strong)',
    borderRadius: '8px',
    boxShadow: 'var(--depth-pop)',
  },
  '.cm-tooltip .cm-tooltip-section:not(:first-child)': { borderTopColor: 'var(--line)' },
  // The list stands inside its panel and a lit row is rounded, as a menu's: 5 px in (the panel's edge
  // and padding) and 3 round under the panel's 8, and 2 px from the next, so a lit row never touches
  // the one beside it.
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { padding: '4px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    padding: '2px 8px',
    borderRadius: '3px',
    fontFamily: 'var(--font-mono)',
    cursor: 'default',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li + li': { marginTop: '2px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--selected-ground)',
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
  '.cm-dialog': {
    padding: `6px 38px 6px ${EDGE_PX}px`,
    fontSize: SMALL,
    fontFamily: 'var(--font-sans)',
  },
  '.cm-dialog label': { fontSize: SMALL, color: 'var(--fg-muted)' },
  [closeMark()]: {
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
  [closeMark(':hover')]: { backgroundColor: 'var(--hover)', color: 'var(--fg)' },
  [closeMark(':active')]: { backgroundColor: 'var(--pressed)' },
  '.cm-textfield': {
    backgroundColor: 'var(--card)',
    color: 'var(--fg)',
    border: '1px solid var(--line-strong)',
    borderRadius: '6px',
    padding: '2px 6px',
    fontSize: SMALL,
  },
  '.cm-textfield:focus': { borderColor: 'var(--edge-focus)', outline: 'none' },
  ':root[data-keys] & .cm-textfield:focus': { borderColor: 'var(--focus)' },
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
  '.cm-flashLine': { backgroundColor: 'var(--editor-flash)' },
});

/** Which of CodeMirror's own rules apply (`&dark` or `&light`), where the app has no token for it. */
export const darkExtension = (): Extension => EditorView.darkTheme.of(lookNow().theme === 'dark');

/**
 * Two texts side by side (`@codemirror/merge`): the left side is what goes, the right what comes;
 * the changed words stronger. The text keeps the editor's colours on both, except on the changed
 * words: there the strong tint lies over the line's, and only the text colour keeps 4.5:1.
 */
export const compareTheme = EditorView.theme({
  '&.cm-merge-a .cm-changedLine': { backgroundColor: 'var(--diff-del)' },
  '&.cm-merge-b .cm-changedLine': { backgroundColor: 'var(--diff-add)' },
  '&.cm-merge-a .cm-changedText': { background: 'var(--diff-del-strong)' },
  '&.cm-merge-b .cm-changedText': { background: 'var(--diff-add-strong)' },
  '.cm-changedText, .cm-changedText *': { color: 'var(--fg)' },
  // A side without a caret: the keys find it by the ring `focus-inset` draws.
  ':root[data-keys] &.cm-merge-a .cm-content:focus-visible': {
    outline: '1px solid var(--focus)',
    outlineOffset: '-2px',
  },
  '.cm-gapGutter': { width: '10px' },
  '.cm-collapsedLines': {
    background: 'var(--hover)',
    color: 'var(--fg-muted)',
    fontFamily: 'var(--font-sans)',
    fontSize: 'var(--fs-caption)',
    cursor: 'default',
  },
});
