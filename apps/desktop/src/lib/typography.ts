// The font a canvas draws or measures text in, from the type of src/styles/tokens.css and theme.css:
// no script writes a size, a weight or a family of its own. `fontOf` gives a text role's (as
// `text-<role>` draws it, at the text size Settings chose), `canvasFont` an element's as it is laid
// out, `familyFont` a family alone (to tell whether this computer has it). eslint's
// `monolith/ui-space` refuses a canvas font written out anywhere else.

/** The text roles of theme.css (`text-<role>`), smallest first. */
export const TEXT_ROLES = [
  'caption',
  'label',
  'row',
  'base',
  'band',
  'subject',
  'heading',
  'title',
  'dialog',
  'page',
  'hero',
  'display',
  'code',
] as const;
export type TextRole = (typeof TEXT_ROLES)[number];

/**
 * The classes of each role, written out whole so the stylesheet builds them: what a probe of the
 * role wears (`fontOf`). Code is in the code font.
 */
const ROLE_CLASSES: Readonly<Record<TextRole, string>> = {
  caption: 'text-caption',
  label: 'text-label',
  row: 'text-row',
  base: 'text-base',
  band: 'text-band',
  subject: 'text-subject',
  heading: 'text-heading',
  title: 'text-title',
  dialog: 'text-dialog',
  page: 'text-page',
  hero: 'text-hero',
  display: 'text-display',
  code: 'text-code font-mono',
};

/** The weights of tokens.css (`--weight-*`), by name. */
export const WEIGHTS = { normal: 400, medium: 500, semibold: 600 } as const;
export type Weight = keyof typeof WEIGHTS;

/** The terminal's line height, a share of its cell (xterm's `lineHeight`; tokens.css `--lh-terminal`). */
export const TERMINAL_LEADING = 1.2;

/**
 * A family xterm.js is told for a moment so that it measures its cells again when it is told its
 * own once more (it measures only when the family changes): never drawn with.
 */
export const REMEASURE_FAMILY = 'monospace';

/** What of an element's computed style makes its font. */
export type FontStyle = Pick<
  CSSStyleDeclaration,
  'fontStyle' | 'fontVariantCaps' | 'fontWeight' | 'fontSize' | 'fontFamily'
>;

/**
 * An element's font as a canvas takes it (its `font`), from its computed style: its style, small
 * capitals, weight, size and family; `scale` times larger (a canvas measures ink in whole px, so a
 * glyph's edges are measured larger). Letter spacing and case are not part of a canvas's font.
 */
export function canvasFont(style: FontStyle, scale = 1): string {
  const size = scale === 1 ? style.fontSize : `${Number.parseFloat(style.fontSize) * scale}px`;
  return [
    style.fontStyle,
    style.fontVariantCaps === 'small-caps' ? 'small-caps' : '',
    style.fontWeight,
    size,
    style.fontFamily,
  ]
    .filter(Boolean)
    .join(' ');
}

const probes = new Map<string, HTMLElement>();

/** An element that wears `classes` and is never seen, to read the style they give. */
function probe(classes: string): HTMLElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  let el = probes.get(classes);
  if (!el?.isConnected) {
    el = document.createElement('span');
    el.className = classes;
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;contain:strict';
    document.body.append(el);
    probes.set(classes, el);
  }
  return el;
}

/**
 * The canvas font of a text role at the text size on screen: its size, weight and family as
 * `text-<role>` sets them, in the code font with `mono` (the role `code` always is),
 * `scale` times larger (a canvas of the display's pixels: `devicePixelRatio`). '' where there is no
 * page to read it from.
 */
export function fontOf(
  role: TextRole,
  { mono = false, scale = 1 }: { mono?: boolean; scale?: number } = {},
): string {
  const classes = mono && role !== 'code' ? `${ROLE_CLASSES[role]} font-mono` : ROLE_CLASSES[role];
  const el = probe(classes);
  return el ? canvasFont(getComputedStyle(el), scale) : '';
}

/** A family alone at `px`: what tells whether a font is installed by the width of a sample. */
export function familyFont(family: string, px: number): string {
  return `${px}px ${family}`;
}
