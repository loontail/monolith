// `monolith/ui-space`: space, sizes and type have names, as colours do. A padding, a gap, a height or
// a width is a token of the design system’s tokens.css (`--space-*`, `--w-*`, the utilities theme.css makes of
// them: `h-row`, `p-inset`, `gap-icon`, `w-pop-md`) used for its role, or a step of the scale (0 to
// 12, in halves to 5); text takes its size, line height, weight, tracking and family from the type
// tokens (`text-*`, `leading-*`, `font-*`; in a stylesheet `var(--fs-*)`, `var(--lh-*)`,
// `var(--weight-*)`, `var(--ls-*)`, `var(--ui-font)`, `var(--code-font)`), and a canvas from
// lib/typography.ts. Free: the tokens themselves (tokens.css, theme.css's `@theme`), the JavaScript
// mirrors of them, and the drawings of `DRAWN`, whose lengths are their glyphs' geometry.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { known } from './tailwind.js';
import { utilityOf } from './utility.js';

// The design system's theme.css, through the app's link to the package.
const theme = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    'node_modules',
    '@monolith',
    'design-system',
    'src',
    'styles',
    'theme.css',
  ),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');
const names = (prefix) =>
  new Set(
    [...theme.matchAll(new RegExp(String.raw`(?<![\w-])--${prefix}-([a-z0-9-]+):`, 'g'))].map((m) => m[1]),
  );

/** The named spaces, widths and line heights theme.css builds. */
export const SPACES = names('spacing');
export const WIDTHS = names('container');
export const LEADINGS = names('leading');

/** What utilities each kind of space is for. */
const FAMILY = {
  /** The height of a row. */
  height: ['h', 'min-h', 'max-h'],
  /** A pane's head: its height, and what stands under it. */
  bar: ['h', 'min-h', 'top', 'pt', 'mt', 'scroll-pt', 'scroll-mt'],
  /** A control's or a chip's side: its height, or both sides. */
  box: ['h', 'min-h', 'max-h', 'w', 'min-w', 'max-w', 'size'],
  /** Along a row: from its start or end, a card's sides, a page's. */
  side: [
    'px',
    'ps',
    'pe',
    'pl',
    'pr',
    'mx',
    'ms',
    'me',
    'ml',
    'mr',
    'left',
    'right',
    'start',
    'end',
    'inset-x',
    'scroll-px',
    'scroll-ps',
    'scroll-pe',
    'scroll-pl',
    'scroll-pr',
  ],
  /** Between an icon and its words, or what trails them: a gap, or the margin of what follows. */
  gap: ['gap', 'gap-x', 'ms', 'ml'],
  /** Down a list or a page: between rows, groups, sections, blocks. */
  flow: ['gap', 'gap-y', 'space-y', 'mt', 'mb', 'my', 'pt', 'pb', 'py', 'scroll-mt', 'scroll-pt'],
  /** Over and under a row's or a box's words. */
  ends: ['py', 'pt', 'pb', 'my', 'mt', 'mb'],
  /** All round a box: how far its content stands in, and what stands that far in it. */
  pad: [
    'p',
    'px',
    'py',
    'pt',
    'pr',
    'pb',
    'pl',
    'ps',
    'pe',
    'm',
    'mx',
    'my',
    'mt',
    'mr',
    'mb',
    'ml',
    'ms',
    'me',
    'inset',
    'inset-x',
    'inset-y',
    'top',
    'right',
    'bottom',
    'left',
    'start',
    'end',
    'gap',
    'gap-x',
    'gap-y',
    'scroll-p',
    'scroll-pt',
    'scroll-pb',
    'scroll-m',
    'scroll-mt',
    'scroll-mb',
    'nested',
  ],
  /** The frame between islands, and round what keeps off the window's edge: a gap, or as wide as one. */
  frame: [
    'gap',
    'gap-x',
    'gap-y',
    'w',
    'h',
    'm',
    'mx',
    'my',
    'mt',
    'mr',
    'mb',
    'ml',
    'ms',
    'me',
    'p',
    'inset',
    'top',
    'right',
    'bottom',
    'left',
    'start',
    'end',
  ],
  /** Room kept under what floats over a view's foot. */
  room: ['pb', 'mb', 'bottom', 'scroll-pb'],
};

/** Each space of theme.css, by kind; `rules.test` keeps every one of them here. */
export const ROLES = {
  row: 'height',
  'row-tree': 'height',
  'row-card': 'height',
  'row-setting': 'height',
  'row-2': 'height',
  'row-label': 'height',
  'row-card-2': 'height',
  meter: 'height',
  bar: 'bar',
  'control-xs': 'box',
  chip: 'box',
  'control-sm': 'box',
  control: 'box',
  'control-md': 'box',
  'control-lg': 'box',
  check: 'box',
  'check-md': 'box',
  dot: 'box',
  plate: 'box',
  sign: 'box',
  thumb: 'box',
  'thumb-sm': 'box',
  'thumb-xs': 'box',
  'big-mark': 'box',
  switch: 'box',
  handle: 'box',
  list: 'height',
  console: 'height',
  details: 'height',
  pane: 'height',
  'pane-min': 'height',
  message: 'height',
  picture: 'height',
  queue: 'height',
  excerpt: 'height',
  ask: 'height',
  'md-image': 'height',
  dock: 'height',
  'composer-bar': 'height',
  search: 'height',
  'settings-height': 'height',
  'menu-tall': 'height',
  'menu-tallest': 'height',
  'editor-body': 'height',
  'line-room': 'height',
  'row-x': 'side',
  'row-end': 'side',
  glyph: 'side',
  card: 'side',
  'card-in': 'side',
  panel: 'side',
  'page-x': 'side',
  'title-x': 'side',
  'traffic-lights': 'side',
  'bar-end': 'side',
  'handle-out': 'side',
  'act-in': 'pad',
  'kid-x': 'side',
  'kid-step': 'side',
  icon: 'gap',
  trail: 'gap',
  source: 'gap',
  'card-y': 'ends',
  'composer-top': 'ends',
  'composer-top-tall': 'ends',
  rows: 'flow',
  groups: 'flow',
  section: 'flow',
  stack: 'flow',
  'page-gap': 'flow',
  'page-y': 'flow',
  inset: 'pad',
  pop: 'pad',
  box: 'pad',
  dialog: 'pad',
  'dialog-top': 'pad',
  'search-top': 'pad',
  'pen-out': 'pad',
  'kid-drop': 'pad',
  'frame-gap': 'frame',
  'float-room': 'room',
  'state-lift': 'room',
};

/**
 * Files that draw a glyph (a track, a mark, a ring, a pill, a line of the graph, a tab's curve):
 * their lengths, in `<style>` and in their classes, are its geometry, not space.
 */
export const DRAWN = [
  'design-system/src/Slider.svelte',
  'design-system/src/SwitchMark.svelte',
  'design-system/src/RadioMark.svelte',
  'design-system/src/Spinner.svelte',
  'design-system/src/ProgressBar.svelte',
  'design-system/src/PieMeter.svelte',
  'design-system/src/CountBadge.svelte',
  'design-system/src/Keys.svelte',
  'design-system/src/RefPill.svelte',
  'design-system/src/TreeLines.svelte',
  'design-system/src/ColumnEdges.svelte',
  'design-system/src/ProjectMark.svelte',
  'design-system/src/CutText.svelte',
  'design-system/src/CodeText.svelte',
  'components/git/GraphCell.svelte',
  'components/git/GraphRow.svelte',
  'components/git/GraphGap.svelte',
  'components/git/GraphRefs.svelte',
  'components/git/LaneLines.svelte',
  // The count pill and the due dot over a tool's icon, by its corner.
  'components/git/ToolButton.svelte',
  // An identity's signs as round tiles of 34 or 42, a caption under each.
  'design-system/src/GlyphTiles.svelte',
  'components/context/SpaceBar.svelte',
  'components/context/Swatch.svelte',
  'components/shell/Tab.svelte',
  // Windows' own caption buttons, 46 wide.
  'components/shell/WindowControls.svelte',
  'design-system/src/StateMark.svelte',
  // The scroll bars the app draws over the content: their thumb and its rail.
  'design-system/src/styles/scrollbars.css',
];

/**
 * Where type is data, not a look: the mirrors of the tokens for JavaScript, and the font viewer,
 * which draws a font file in its own family at the sizes its samples ask.
 */
export const TYPE_FREE = [
  'design-system/src/base/sizes.ts',
  'design-system/src/base/typography.ts',
  'design-system/src/base/palette.ts',
  'components/viewers/FontViewer.svelte',
  // The 3D cube's faces: their letters sized in the cube's own picture, not in the page's px.
  'components/viewers/ViewCube.svelte',
];

/** The roots of utilities that space or size, longest first. */
const ROOTS = [
  'scroll-px',
  'scroll-py',
  'scroll-pt',
  'scroll-pr',
  'scroll-pb',
  'scroll-pl',
  'scroll-ps',
  'scroll-pe',
  'scroll-p',
  'scroll-mx',
  'scroll-my',
  'scroll-mt',
  'scroll-mr',
  'scroll-mb',
  'scroll-ml',
  'scroll-ms',
  'scroll-me',
  'scroll-m',
  'space-x',
  'space-y',
  'gap-x',
  'gap-y',
  'gap',
  'inset-x',
  'inset-y',
  'inset',
  'translate-x',
  'translate-y',
  'min-h',
  'min-w',
  'max-h',
  'max-w',
  'size',
  'basis',
  'indent',
  'nested',
  'px',
  'py',
  'pt',
  'pr',
  'pb',
  'pl',
  'ps',
  'pe',
  'p',
  'mx',
  'my',
  'mt',
  'mr',
  'mb',
  'ml',
  'ms',
  'me',
  'm',
  'top',
  'right',
  'bottom',
  'left',
  'start',
  'end',
  'h',
  'w',
];
const UTILITY = new RegExp(String.raw`^-?(${ROOTS.join('|')})-(.+)$`);
/** What sizes rather than spaces. */
const SIZING = new Set(['h', 'w', 'size', 'min-h', 'min-w', 'max-h', 'max-w', 'basis']);
/** Utilities of those roots that are something else. */
const OTHER = /^-?inset-(?:ring|shadow)(?:-|$)|^-?(?:space-[xy])-reverse$/;
/** The closed scale of numeric steps. */
const STEPS = new Set([
  '0',
  '0.5',
  '1',
  '1.5',
  '2',
  '2.5',
  '3',
  '3.5',
  '4',
  '4.5',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  '11',
  '12',
]);
const WORDS = new Set([
  'auto',
  'full',
  'screen',
  'svh',
  'lvh',
  'dvh',
  'svw',
  'lvw',
  'dvw',
  'min',
  'max',
  'fit',
  'none',
  'px',
  'lh',
]);

/** A px or rem length other than 0 and 1px, in a value. */
const LENGTH = /(?<![\w.#-])-?(\d*\.?\d+)(px|rem)(?![\w-])/g;
function ownLength(value) {
  for (const m of value.matchAll(LENGTH))
    if (m[2] === 'rem' ? Number(m[1]) !== 0 : !['0', '1'].includes(m[1])) return m[0];
  return null;
}

/** CSS properties that space or size, and those of type. */
const SPACE_PROPERTY =
  /^(?:padding|margin|scroll-padding|scroll-margin|inset)(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?$|^(?:gap|row-gap|column-gap|top|right|bottom|left|width|height|min-width|min-height|max-width|max-height|flex-basis|border(?:-(?:top|bottom)-(?:left|right)|-(?:start|end)-(?:start|end))?-radius)$/;
const TYPE_PROPERTY = /^(?:font|font-size|line-height|font-weight|letter-spacing|font-family)$/;
/** A variable that holds a space (`--row-x`, `--row-side`, `--head-room`, `--end`), not a drawing's length. */
const SPACE_VARIABLE = /^--(?:[\w-]*-)?(?:x|y|gap|room|inset|side|end|start|pad|space|indent)$/;
/** What a property of type may say besides tokens. */
const TYPE_WORDS =
  /^(?:inherit|initial|unset|revert|normal|none|italic|oblique|small-caps|\/|,|max|min|calc|clamp|\(|\)|\*|\+|-)$/;

/** Whether a value of type says only tokens and keywords: `var(--fs-row)`, `inherit`. */
function typeByTokens(value) {
  let rest = value;
  for (let before = ''; before !== rest;) {
    before = rest;
    rest = rest.replace(/var\(--[\w-]+(?:,[^()]*)?\)/g, ' ');
  }
  return rest
    .replace(/([(),/*+])/g, ' $1 ')
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => TYPE_WORDS.test(word));
}

/** The system colours of forced colours, which `text-[…]` may name. */
const SYSTEM =
  /^(?:Highlight|HighlightText|Canvas|CanvasText|GrayText|LinkText|VisitedText|ActiveText|ButtonText|ButtonFace|ButtonBorder|Field|FieldText|Mark|MarkText|AccentColor|AccentColorText|SelectedItem|SelectedItemText|currentColor|transparent)$/;
const WEIGHT_WORDS = /^(?:thin|extralight|light|bold|extrabold|black|\d+)$/;
const FAMILIES = new Set(['sans', 'mono']);
const WEIGHTS = new Set(['normal', 'medium', 'semibold']);
const FONT_KEYS = /^(?:fontSize|fontFamily|fontWeight|lineHeight|letterSpacing)$/;

/** Comments blanked out, of the same length. */
const blank = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

/** Where `@theme { … }` blocks of a stylesheet start and end: the tokens' own place. */
function themeRanges(css) {
  const ranges = [];
  for (const m of css.matchAll(/@theme\b[^{]*\{/g)) {
    let depth = 1;
    let at = m.index + m[0].length;
    for (; at < css.length && depth > 0; at++) depth += css[at] === '{' ? 1 : css[at] === '}' ? -1 : 0;
    ranges.push([m.index, at]);
  }
  return ranges;
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'suggestion',
    docs: { description: 'Space, sizes and type by name: the tokens of the design system (tokens.css).' },
    schema: [],
    messages: {
      arbitrary:
        '"{{name}}": a length of its own. Use a space of theme.css (p-inset, px-card, gap-icon, mt-rows, …) or a step of the scale.',
      dimension:
        '"{{name}}": a size of its own. Use a size of theme.css (h-row, min-h-row-2, size-control, w-pop-md, max-w-chat, …).',
      step: '"{{name}}": off the scale (0 to 12, in halves to 5): use a named space or size.',
      role: '"{{name}}": `{{token}}` is a {{kind}} space, not for `{{root}}`.',
      unknown: '"{{name}}" builds no CSS: theme.css has no such space or size.',
      twin: '"{{name}}": no glass twin; one space holds in both looks.',
      stylePx:
        '"{{name}}": a length of its own in a stylesheet. Use var(--space-*) or calc(var(--spacing) * n).',
      inlinePx: '"{{name}}": a length written into a style: use a class, or a value computed from the sizes.',
      type: '"{{name}}": text takes its size, line height, weight, tracking and family from the tokens (text-*, leading-*, font-*; var(--fs-*), var(--lh-*), var(--weight-*), var(--ls-*), var(--ui-font), var(--code-font)).',
      leading:
        '"{{name}}": use a named line height (leading-none, -font, -tight, -row, -snug, -note, -normal, -relaxed, -frame, -badge, -mark, -second, -line, -name, -head, -window).',
      tracking:
        '"{{name}}": tracking comes with the text sizes (text-subject to text-display), or var(--ls-*).',
      weight: '"{{name}}": three weights: font-normal, font-medium, font-semibold (var(--weight-*)).',
      family: '"{{name}}": two families: font-sans and font-mono (var(--ui-font), var(--code-font)).',
      canvas: 'A canvas font written out: use fontOf(), canvasFont() or familyFont() of $lib/typography.',
    },
  },
  create(context) {
    const filename = context.filename.split('\\').join('/');
    const source = context.sourceCode;
    // The viewer pages (src-viewers) are documents of their own, laid out without the app's scale:
    // only their type is the app's.
    const drawn = DRAWN.some((path) => filename.endsWith(`/${path}`)) || filename.includes('/src-viewers/');
    const typeFree = TYPE_FREE.some((path) => filename.endsWith(`/${path}`));
    if (/\/styles\/tokens\.css$/.test(filename)) return {};

    function report(node, messageId, data, index) {
      const at = index === undefined || index === null ? {} : { loc: source.getLocFromIndex(index) };
      context.report({ node, messageId, data, ...at });
    }

    /**
     * One class. `strict` where it stands in a list of classes for certain (a class attribute, a
     * `class:` directive): there a word of a space's form that builds nothing is a mistake; in a
     * script's string it may be a word.
     */
    function utility(node, token, strict) {
      const bare = utilityOf(token);
      const glass = token
        .slice(0, token.length - bare.length)
        .split(':')
        .includes('glass');
      const name = bare.replace(/^-/, '');

      // An arbitrary property: `[padding:3px]`, `[--row-side:var(--row-x,13px)]`, `[font-size:…]`.
      const property = /^\[((?:--)?[a-z][\w-]*):(.+)\]$/.exec(bare);
      if (property) {
        const [, prop, value] = property;
        if (TYPE_PROPERTY.test(prop)) {
          if (!typeByTokens(value.replace(/_/g, ' '))) report(node, 'type', { name: token });
        } else if ((SPACE_PROPERTY.test(prop) || SPACE_VARIABLE.test(prop)) && ownLength(value))
          report(node, 'arbitrary', { name: token });
        return;
      }

      // Type.
      if (name.startsWith('text-[')) {
        const value = name.slice(6, -1);
        if (!SYSTEM.test(value) && /^(?:length:|[\d.]|calc\(|max\(|min\(|clamp\(|var\(--fs)/.test(value))
          report(node, 'type', { name: token });
        return;
      }
      if (name.startsWith('leading-')) {
        const value = name.slice(8);
        if (LEADINGS.has(value) || /^\(--lh-[\w-]+\)$/.test(value)) return;
        if (SPACES.has(value))
          report(node, 'role', { name: token, token: value, kind: ROLES[value] ?? 'space', root: 'leading' });
        else report(node, 'leading', { name: token });
        return;
      }
      if (/^tracking-|^-tracking-/.test(bare)) {
        if (!/^tracking-\(--ls-[\w-]+\)$/.test(bare)) report(node, 'tracking', { name: token });
        return;
      }
      const font = /^font-(.+)$/.exec(name);
      if (font) {
        const value = font[1];
        if (FAMILIES.has(value) || WEIGHTS.has(value)) return;
        if (value.startsWith('[') || value.startsWith('('))
          report(
            node,
            /^[[(](?:weight:|number:|\d|var\(--weight|--weight)/.test(value) ? 'weight' : 'family',
            { name: token },
          );
        else if (WEIGHT_WORDS.test(value)) report(node, 'weight', { name: token });
        else if (value === 'serif') report(node, 'family', { name: token });
        return;
      }

      // Space and size.
      if (OTHER.test(bare)) return;
      const found = UTILITY.exec(bare);
      if (!found) return;
      const [, root, value] = found;
      if (glass) {
        report(node, 'twin', { name: token });
        return;
      }
      if (WORDS.has(value) || /^\d+\/\d+$/.test(value) || value.startsWith('(')) return;
      if (value.startsWith('[')) {
        // A drawing's glyphs have lengths of their own.
        if (ownLength(value) && !drawn)
          report(node, SIZING.has(root) ? 'dimension' : 'arbitrary', { name: token });
        return;
      }
      if (/^\d*\.?\d+$/.test(value)) {
        if (!STEPS.has(value) && !drawn) report(node, 'step', { name: token });
        return;
      }
      if (SPACES.has(value)) {
        const kind = ROLES[value];
        if (!kind || !FAMILY[kind].includes(root))
          report(node, 'role', { name: token, token: value, kind: kind ?? 'unsorted', root });
        return;
      }
      if (WIDTHS.has(value)) {
        if (!['w', 'min-w', 'max-w'].includes(root))
          report(node, 'role', { name: token, token: value, kind: 'width', root });
        return;
      }
      if (strict && !known(bare.replace(/^-/, ''))) report(node, 'unknown', { name: token });
    }

    function classes(node, text, strict = false) {
      for (const token of text.split(/\s+/)) if (token !== '') utility(node, token, strict);
    }

    /** The declarations of a stylesheet (or a style attribute) at `offset` of the file. */
    function sheet(node, css, offset, inline) {
      const text = blank(css);
      const free = offset === null ? [] : themeRanges(text);
      const at = (index) => (offset === null ? null : offset + index);
      for (const m of text.matchAll(/(?<![\w-])(--[\w-]+|[a-z-]+)\s*:\s*([^;{}]*)/gi)) {
        if (free.some(([from, to]) => m.index >= from && m.index < to)) continue;
        // A media or a container query's condition: no variable can stand there.
        if (/\(\s*$/.test(text.slice(Math.max(0, m.index - 8), m.index))) continue;
        const property = (m[1] ?? '').toLowerCase();
        const value = (m[2] ?? '').trim();
        if (TYPE_PROPERTY.test(property)) {
          if (!typeFree && !typeByTokens(value))
            report(node, 'type', { name: `${property}: ${value}` }, at(m.index));
        } else if (!drawn && (SPACE_PROPERTY.test(property) || SPACE_VARIABLE.test(property))) {
          const own = ownLength(value);
          if (own)
            report(node, inline ? 'inlinePx' : 'stylePx', { name: `${property}: ${value}` }, at(m.index));
        }
      }
    }

    /** `ctx.font = '12px …'`, `term.options.fontFamily = 'monospace'`. */
    function assignment(node) {
      const left = node.left;
      if (left.type !== 'MemberExpression' || left.computed) return;
      const key = left.property.name;
      const right = node.right;
      const literal = right.type === 'Literal' || right.type === 'TemplateLiteral';
      if (!literal || typeFree) return;
      const text =
        right.type === 'Literal' ? String(right.value) : right.quasis.map((q) => q.value.cooked).join('');
      if (key === 'font') report(right, 'canvas', {});
      else if (FONT_KEYS.test(key) && !typeByTokens(text))
        report(right, 'type', { name: `${key} = ${text}` });
    }

    if (filename.endsWith('.css'))
      return {
        Program(node) {
          sheet(node, source.text, 0, false);
        },
      };

    return {
      SvelteLiteral(node) {
        const attribute = node.parent;
        const name = attribute?.key?.name?.name ?? attribute?.key?.name ?? '';
        if (attribute?.type === 'SvelteStyleDirective') {
          // A literal `style:width="12px"`; one with a value computed in it is the code's.
          const whole = attribute.value?.length === 1;
          if (!whole) return;
          if (TYPE_PROPERTY.test(name)) {
            if (!typeFree && !typeByTokens(node.value))
              report(node, 'type', { name: `${name}: ${node.value}` });
          } else if ((SPACE_PROPERTY.test(name) || SPACE_VARIABLE.test(name)) && ownLength(node.value))
            report(node, 'inlinePx', { name: `${name}: ${node.value}` });
        } else if (name === 'style') sheet(node, node.value, null, true);
        else if (/class$/i.test(name)) classes(node, node.value, true);
        else if (/^(?:font-size|font-weight|font-family|letter-spacing|line-height)$/.test(name) && !typeFree)
          report(node, 'type', { name: `${name}="${node.value}"` });
      },
      Literal(node) {
        if (typeof node.value === 'string' && node.parent?.type !== 'ImportDeclaration')
          classes(node, node.value);
        // `{ fontSize: '16px' }` of an editor's theme or a terminal's options.
        const parent = node.parent;
        if (typeFree || parent?.type !== 'Property' || parent.value !== node) return;
        const key = parent.key.type === 'Identifier' ? parent.key.name : String(parent.key.value ?? '');
        if (FONT_KEYS.test(key) && !typeByTokens(String(node.value)))
          report(node, 'type', { name: `${key}: ${node.raw}` });
      },
      TemplateElement(node) {
        classes(node, node.value.cooked ?? node.value.raw);
      },
      'SvelteDirective[kind="Class"]'(node) {
        const name = node.key.name.name ?? node.key.name;
        if (typeof name === 'string') classes(node.key, name, true);
      },
      SvelteStyleElement(node) {
        sheet(node, source.getText(node), node.range[0], false);
      },
      AssignmentExpression: assignment,
    };
  },
};
