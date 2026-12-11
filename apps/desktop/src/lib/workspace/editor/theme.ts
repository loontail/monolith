// How the editor looks: one theme for both of the app's, every colour a token.
// The syntax colours are the chat's `syn-*` classes (styles/prose.css).

import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { type Extension, Prec, RangeSetBuilder } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { highlightTree, tags } from '@lezer/highlight';
import { sideScroll } from '@monolith/design-system/scrollEdge';
import { lookNow } from '@monolith/design-system/theme';

/**
 * The grammars' tags as the roles of code (lib/palette.ts `SYNTAX_ROLES`). A tag takes the role of
 * the most specific one listed: a call's name is a function, a call through a field a method, a tag's
 * name a tag (not the type it is under), `null` a constant (not the keyword it is under). Primitive
 * types are types, as every other; a name the grammar says nothing of is plain text.
 */
export const appHighlight = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.modifier,
      tags.definitionKeyword,
      tags.moduleKeyword,
      tags.operatorKeyword,
      tags.self,
    ],
    class: 'syn-keyword',
  },
  { tag: tags.controlKeyword, class: 'syn-control' },
  {
    tag: [tags.string, tags.special(tags.string), tags.docString, tags.character, tags.attributeValue],
    class: 'syn-string',
  },
  { tag: [tags.number, tags.unit], class: 'syn-number' },
  {
    tag: [
      tags.literal,
      tags.bool,
      tags.null,
      tags.atom,
      tags.color,
      tags.constant(tags.variableName),
      tags.constant(tags.className),
    ],
    class: 'syn-constant',
  },
  {
    tag: [tags.function(tags.variableName), tags.standard(tags.variableName), tags.macroName],
    class: 'syn-function',
  },
  { tag: tags.function(tags.propertyName), class: 'syn-method' },
  { tag: [tags.typeName, tags.className, tags.namespace], class: 'syn-type' },
  { tag: tags.variableName, class: 'syn-variable' },
  { tag: tags.propertyName, class: 'syn-property' },
  { tag: [tags.operator, tags.function(tags.punctuation)], class: 'syn-operator' },
  { tag: [tags.punctuation, tags.derefOperator, tags.processingInstruction], class: 'syn-punctuation' },
  { tag: tags.comment, class: 'syn-comment' },
  { tag: tags.tagName, class: 'syn-tag' },
  { tag: [tags.attributeName, tags.meta], class: 'syn-attribute' },
  { tag: tags.regexp, class: 'syn-regex' },
  { tag: tags.escape, class: 'syn-escape' },
  { tag: tags.heading, class: 'syn-heading' },
  { tag: [tags.link, tags.url], class: 'syn-link' },
  { tag: [tags.inserted], class: 'syn-addition' },
  { tag: [tags.deleted, tags.invalid], class: 'syn-deletion' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: 'var(--weight-semibold)' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
]);

/**
 * A name in capitals (`MAX_COLS`, `LIMIT`): a constant by the custom of most languages, whose grammars
 * read it as any other variable's name. Among the names the style gives the variable's role, it takes
 * the constant's, in the editor (`codeColours`) as in the diffs (git/diff/syntax.ts).
 */
export const isConstantName = (name: string): boolean => /^[A-Z][A-Z\d_]*[A-Z\d]$/u.test(name);

const constantMark = Decoration.mark({ class: 'syn-constant' });

/** The names in capitals on screen that the style gives the variable's role. */
function constantsOnScreen(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges)
    highlightTree(
      tree,
      appHighlight,
      (a, b, classes) => {
        if (classes.split(' ').includes('syn-variable') && isConstantName(view.state.sliceDoc(a, b)))
          builder.add(a, b, constantMark);
      },
      from,
      to,
    );
  return builder.finish();
}

/**
 * The names in capitals as constants. Above the style's own marks in precedence, so its mark is the
 * inner one and its colour the one that shows.
 */
const constantNames: Extension = Prec.highest(
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = constantsOnScreen(view);
      }

      update(u: ViewUpdate): void {
        if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state))
          this.decorations = constantsOnScreen(u.view);
      }
    },
    { decorations: (p) => p.decorations },
  ),
);

/** Code in the roles of the style, the names in capitals as constants: the editor's, Compare's, the merge tool's. */
export const codeColours: Extension = [syntaxHighlighting(appHighlight), constantNames];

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
const textLook = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--fg)',
    backgroundColor: 'var(--ground)',
    fontSize: 'var(--fs-code)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--code-font)', lineHeight: 'var(--lh-code)' },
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

/**
 * The scroller carries `data-scrolled-x` while it is scrolled sideways (`sideScroll`): only then do
 * the gutters paint the pane's frost over the text that passes under them (theme.css); at its start
 * they are clear, nothing to paint again for every frame of a scroll down.
 */
const sideScrolled = ViewPlugin.define((view) => {
  const stop = sideScroll(view.scrollDOM);
  return { destroy: () => stop?.() };
});

/** The text's look, and its gutters' ground as the scroller stands. */
export const textTheme: Extension = [textLook, sideScrolled];

/** The mark that closes a dialog of CodeMirror's (a new name). */
const closeMark = (state = '') => `.cm-dialog-close${state}`;

/** What only the editor itself has. */
export const editorTheme = EditorView.theme({
  // The caret's line: lit as a row under the pointer, its number in the text's colour.
  '.cm-activeLine': { backgroundColor: 'var(--hover)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg)' },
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
    cursor: 'default',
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
    fontFamily: 'var(--code-font)',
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
    fontFamily: 'var(--ui-font)',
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
    fontSize: 'var(--mark-glyph)',
    lineHeight: 'var(--lh-none)',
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
    fontFamily: 'var(--ui-font)',
    fontSize: 'var(--fs-caption)',
    cursor: 'default',
  },
});
