// The design system’s lint rules. `ui-tokens` holds
// everywhere, without exceptions: colours, text sizes, radii, layers, shadows and times have
// names (the design system’s tokens.css and theme.css), and nothing is under 12 px. `ui-colours`
// keeps every colour in the palette, in components, scripts and stylesheets (./colours.js).
// `ui-classes` keeps what the primitives draw in the primitives (./primitives.js). `ui-space` keeps
// space, sizes and type to their tokens too (./space.js).

import uiColours from './colours.js';
import cutText from './cut-text.js';
import uiSpace from './space.js';
import { known } from './tailwind.js';
import uiClasses from './ui-classes.js';
import { utilityOf } from './utility.js';

const COLOUR =
  '(?:bg|text|border(?:-[trblxyse])?|divide|ring|ring-offset|inset-ring|outline|fill|stroke|from|via|to|accent|caret|decoration|placeholder|shadow|inset-shadow)';
const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
/** Names of the palettes before the redesign; `muted`, `card`, `primary` and `faint` live on. */
const OLD =
  'background|foreground|body|muted-foreground|card-foreground|popover|popover-foreground|primary-foreground|secondary|secondary-foreground|accent|accent-foreground|destructive|border|border-strong|input|sidebar|sidebar-foreground|composer|bubble|code-head|state-working|state-attention|state-error|state-done|state-idle';

/** The named text sizes, whose `/n` is a line height, not a share of a colour. */
const TEXT_SIZES = 'caption|label|row|base|title|dialog|page|hero|code';

/** What a utility must not be, by message; tried in order. */
const FORBIDDEN = [
  ['colour', new RegExp(`^${COLOUR}-(?:white|black)(?:/.+)?$`)],
  ['colour', new RegExp(`^${COLOUR}-(?:${PALETTE})-\\d{2,3}(?:/.+)?$`)],
  ['colour', /-\[(?:#|rgba?\(|hsla?\(|hwb\(|lab\(|lch\(|oklab\(|oklch\(|color(?:-mix)?\()/],
  ['old', new RegExp(`^${COLOUR}-(?:${OLD})(?:/.+)?$`)],
  ['old', /^(?:(?:border|ring|outline|bg)-ring|bg-code)(?:\/.+)?$/],
  ['old', /^(?:eyebrow|ease-standard|shadow-popover)$/],
  ['size', /^text-\[(?:length:)?[0-9.]+(?:px|r?em|%|pt|ch|vw|vh)\]/],
  ['size', /^text-(?:xs|sm|lg|xl|[2-9]xl)(?:\/.+)?$/],
  ['radius', /^rounded(?:-(?:[trblse]|[trbl][trbl]|[se][se]))?-(?:\[|[234]?xl$)/],
  ['layer', /^-?z-(?:\d+$|\[)/],
  ['motion', /^duration-/],
  ['motion', /^ease-\[/],
  ['shadow', /^(?:drop-)?shadow-(?:2xs|xs|sm|md|lg|xl|2xl|\[)/],
  // A token at a share of its own (`bg-error/10`): the soft grounds are tokens of their own.
  ['alpha', new RegExp(`^${COLOUR}-(?!(?:${TEXT_SIZES})/)[a-z][\\w-]*/(?:\\d+|\\[[^\\]]*\\]|\\([^)]*\\))$`)],
];
/** A colour class of a name the tokens do not have: Tailwind builds nothing for it. */
const COLOURED = new RegExp(`^${COLOUR}-[a-z]`);
/**
 * Words of a colour class's form that are no class: tailwind-merge's groups of grounds and of text
 * colours (utils.ts), a row of Settings, and the name of the token of the accent as words
 * (`accent-text`, lib/palette.ts; its class is `text-accent-text`). Every other one is a class
 * wherever it stands: in a class attribute, a constant, a map of tones, a key of `class={{…}}` or
 * `cn({…})`. So each must build, and a word that is none is named here.
 */
const NOT_CLASSES = new Set(['bg-color', 'text-color', 'text-size', 'accent-text']);

/** The bare forms mean nothing in the closed scales; only in a list of classes, they are words too. */
const FORBIDDEN_IN_LISTS = [['radius', /^rounded$/]];

const SMALL_TEXT = /font-size:\s*([0-9.]+)px/gi;

/** @type {import('eslint').Rule.RuleModule} */
const uiTokens = {
  meta: {
    type: 'problem',
    docs: { description: 'Design tokens only: named colours, sizes, radii, layers, shadows and times.' },
    schema: [],
    messages: {
      colour: '"{{name}}" is a fixed colour: use a token (the design system’s theme.css).',
      alpha: '"{{name}}": a colour at a share of its own; use a named token (a soft ground: --*-soft).',
      old: '"{{name}}" is a name from before the redesign (design-system.md 5.9 has the new one).',
      size: '"{{name}}": use a named text size (text-caption to text-hero, text-code).',
      radius: '"{{name}}": use rounded-2xs, -xs, -sm, -md, -lg, -pop, -float, -window, -nested or -full.',
      layer: '"{{name}}": use a named layer (z-over to z-tip).',
      motion: '"{{name}}": transitions take their time and ease from the theme.',
      shadow: '"{{name}}": only shadow-pop and shadow-window exist.',
      unknown: '"{{name}}" builds no CSS: the colours are the tokens of the design system’s theme.css.',
      small: 'Text under 12 px ({{name}}).',
    },
  },
  create(context) {
    function classes(node, text, list) {
      for (const token of text.split(/\s+/)) {
        if (token === '') continue;
        const utility = utilityOf(token);
        const hit =
          FORBIDDEN.find(([, pattern]) => pattern.test(utility)) ??
          (list ? FORBIDDEN_IN_LISTS.find(([, pattern]) => pattern.test(utility)) : undefined);
        // A share of a name that builds nothing is the name's mistake first.
        const typo = hit?.[0] === 'alpha' && !known(token.replace(/\/[^/]*$/, ''));
        if (hit && !typo) context.report({ node, messageId: hit[0], data: { name: token } });
        else if (COLOURED.test(utility) && !NOT_CLASSES.has(token) && !known(token))
          context.report({ node, messageId: 'unknown', data: { name: token } });
      }
    }

    function small(node, text) {
      for (const found of text.matchAll(SMALL_TEXT))
        if (Number(found[1]) < 12) context.report({ node, messageId: 'small', data: { name: found[0] } });
    }

    return {
      /** Text of an attribute: `class="…"` of an element or a component, `style="…"`, `fill="#…"`. */
      SvelteLiteral(node) {
        const attribute = node.parent;
        const name = attribute?.key?.name?.name ?? attribute?.key?.name ?? '';
        if (attribute?.type === 'SvelteStyleDirective') {
          if (name === 'font-size') small(node, `font-size: ${node.value}`);
        } else if (/class$/i.test(name)) {
          classes(node, node.value, true);
          return;
        } else if (name === 'style') small(node, node.value);
      },
      Literal(node) {
        if (typeof node.value !== 'string') return;
        classes(node, node.value, /\s/.test(node.value.trim()));
      },
      TemplateElement(node) {
        const text = node.value.cooked ?? node.value.raw;
        classes(node, text, /\s/.test(text.trim()));
      },
      /** `class:text-fg={on}`. */
      'SvelteDirective[kind="Class"]'(node) {
        const name = node.key.name.name ?? node.key.name;
        if (typeof name === 'string') classes(node.key, name, false);
      },
      SvelteStyleElement(node) {
        const text = context.sourceCode.getText(node);
        small(node, text);
      },
      /** `fontSize: '11px'` of an editor theme or a terminal. */
      'Property[key.name="fontSize"] > Literal'(node) {
        const px =
          typeof node.value === 'number' ? node.value : /^([0-9.]+)px$/.exec(String(node.value))?.[1];
        if (px !== undefined && Number(px) < 12)
          context.report({ node, messageId: 'small', data: { name: `fontSize ${node.raw}` } });
      },
    };
  },
};

export default {
  meta: { name: 'monolith' },
  rules: {
    'ui-tokens': uiTokens,
    'ui-classes': uiClasses,
    'ui-colours': uiColours,
    'ui-space': uiSpace,
    'cut-text': cutText,
  },
};
