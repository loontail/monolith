// The design system's lint rules (docs/design/redesign/design-system.md 5.8). `ui-tokens` holds
// everywhere, without exceptions: colours, text sizes, radii, layers, shadows and times have
// names (src/styles/tokens.css, src/styles/theme.css), and nothing is under 12 px.

const COLOUR =
  '(?:bg|text|border(?:-[trblxyse])?|divide|ring|ring-offset|inset-ring|outline|fill|stroke|from|via|to|accent|caret|decoration|placeholder|shadow|inset-shadow)';
const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
/** Names of the palettes before the redesign; `muted`, `card`, `primary` and `faint` live on. */
const OLD =
  'background|foreground|body|muted-foreground|card-foreground|popover|popover-foreground|primary-foreground|secondary|secondary-foreground|accent|accent-foreground|destructive|border|border-strong|input|sidebar|sidebar-foreground|composer|bubble|code-head|state-working|state-attention|state-error|state-done|state-idle';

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
  ['radius', /^rounded(?:-(?:[trblse]|[trbl][trbl]|[se][se]))?-(?:\[|[23]xl$|4xl$)/],
  ['layer', /^-?z-(?:\d+$|\[)/],
  ['motion', /^duration-/],
  ['motion', /^ease-\[/],
  ['shadow', /^(?:drop-)?shadow-(?:2xs|xs|sm|md|lg|xl|2xl|\[)/],
];
/** The bare forms mean nothing in the closed scales; only in a list of classes, they are words too. */
const FORBIDDEN_IN_LISTS = [['radius', /^rounded$/]];

/** A utility without its variants, `!` and the minus of a negative one. */
function utilityOf(token) {
  let depth = 0;
  let cut = 0;
  for (let i = 0; i < token.length; i++) {
    const c = token[i];
    if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === ':' && depth === 0) cut = i + 1;
  }
  return token.slice(cut).replace(/^!/, '');
}

const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6})(?![0-9a-z])/i;
const SMALL_TEXT = /font-size:\s*([0-9.]+)px/gi;

/** @type {import('eslint').Rule.RuleModule} */
const uiTokens = {
  meta: {
    type: 'problem',
    docs: { description: 'Design tokens only: named colours, sizes, radii, layers, shadows and times.' },
    schema: [],
    messages: {
      colour: '"{{name}}" is a fixed colour: use a token (src/styles/theme.css).',
      old: '"{{name}}" is a name from before the redesign (design-system.md 5.9 has the new one).',
      size: '"{{name}}": use a named text size (text-caption to text-hero, text-code).',
      radius: '"{{name}}": use rounded-xs, -sm, -md, -lg, -xl or -full.',
      layer: '"{{name}}": use a named layer (z-sticky to z-tip).',
      motion: '"{{name}}": transitions take their time and ease from the theme.',
      shadow: '"{{name}}": only shadow-pop and shadow-window exist.',
      hex: '"{{name}}": a component holds no colour values, put it into styles/tokens.css or lib/identity.ts.',
      small: 'Text under 12 px ({{name}}).',
    },
  },
  create(context) {
    const component = context.filename.endsWith('.svelte');

    function classes(node, text, list) {
      for (const token of text.split(/\s+/)) {
        if (token === '') continue;
        const utility = utilityOf(token);
        const hit =
          FORBIDDEN.find(([, pattern]) => pattern.test(utility)) ??
          (list ? FORBIDDEN_IN_LISTS.find(([, pattern]) => pattern.test(utility)) : undefined);
        if (hit) context.report({ node, messageId: hit[0], data: { name: token } });
      }
    }

    function hex(node, text) {
      if (!component) return;
      const found = HEX.exec(text);
      if (found) context.report({ node, messageId: 'hex', data: { name: found[0] } });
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
        hex(node, node.value);
      },
      Literal(node) {
        if (typeof node.value !== 'string') return;
        classes(node, node.value, /\s/.test(node.value.trim()));
        hex(node, node.value);
      },
      TemplateElement(node) {
        const text = node.value.cooked ?? node.value.raw;
        classes(node, text, /\s/.test(text.trim()));
        hex(node, text);
      },
      SvelteStyleElement(node) {
        const text = context.sourceCode.getText(node);
        hex(node, text);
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

export default { meta: { name: 'monolith' }, rules: { 'ui-tokens': uiTokens } };
