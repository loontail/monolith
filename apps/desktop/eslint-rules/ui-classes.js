// `monolith/ui-classes`: what only the primitives
// (@monolith/design-system) may draw or decide. It holds for every other component, beside the rules
// of ./primitives.js.

import { utilityOf } from './utility.js';

const WEIGHTS = 'bold|extrabold|black|light|extralight|thin';

/** Classes that make what a primitive is, by message. */
const FORBIDDEN = [
  ['pill', /^rounded(?:-[trblse]{1,2})?-full$/],
  ['motion', /^animate-(?:spin|pulse|bounce|ping)$/],
  ['type', /^(?:leading-\[|tracking-|-tracking-)/],
  ['type', new RegExp(`^font-(?:${WEIGHTS}|\\[)`)],
  ['surface', /^bg-(?:frame|ground|side|card)$/],
  ['scroll', /^\[scrollbar-(?:width|color|gutter):/],
];

/** Colours and sizes, which a primitive has of its own; `class` places it and gives it width. */
const OWN_LOOK = [
  /^(?:bg|border|ring|inset-ring|outline|fill|stroke|divide|shadow|inset-shadow|from|via|to|decoration|accent|caret|placeholder|surface|veil|mono|opacity)(?:-|$)/,
  /^text-(?!(?:left|right|center|start|end|justify|wrap|nowrap|balance|pretty|ellipsis|clip)$)/,
  /^(?:font|leading|tracking|rounded|gap|gap-x|gap-y|space-x|space-y|p|px|py|pt|pr|pb|pl|ps|pe|size)-/,
  /^(?:h|min-h|max-h)-(?!(?:full|0|auto|fit|svh|screen)$)/,
];

/** Primitives whose `title` is a title. */
const TITLED = new Set([
  'Bar',
  'BarRow',
  'ConfirmDialog',
  'DecisionFrame',
  'Dialog',
  'EmptyState',
  'ErrorState',
  'ItemRow',
  'KidRow',
  'LoadingState',
  'Popover.Head',
  'StatusCard',
  'Window',
]);
/** Those that have no look of their own: a cut text takes the font and colour of where it stands. */
const UNSTYLED = new Set(['Pressable', 'CutText', 'CutParts']);

const CONTROLS = new Set(['a', 'button', 'input', 'select', 'textarea', 'summary', 'label', 'option']);
const CONTROL_ROLES = new Set([
  'button',
  'checkbox',
  'link',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'slider',
  'switch',
  'tab',
  'treeitem',
]);
/** What a control that chooses binds. */
const VALUES = new Set(['value', 'checked', 'pressed']);

/** "Button", "Menu.Item", "div". */
function nameOf(name) {
  if (name.type === 'SvelteMemberExpressionName') return `${nameOf(name.object)}.${name.property.name}`;
  return name.name;
}

/** Every string written inside an attribute's value. */
function* strings(node) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const part of node) yield* strings(part);
    return;
  }
  if (node.type === 'SvelteLiteral' || node.type === 'Literal') {
    if (typeof node.value === 'string') yield { node, text: node.value };
    return;
  }
  if (node.type === 'TemplateElement') {
    yield { node, text: node.value.cooked ?? node.value.raw };
    return;
  }
  for (const [key, child] of Object.entries(node))
    if (key !== 'parent' && key !== 'loc' && key !== 'range') yield* strings(child);
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Pills, spinners, surfaces and tooltips are the primitives’ (@monolith/design-system).',
    },
    schema: [],
    messages: {
      pill: '"{{name}}": pills, dots and rings are primitives (Chips, StateMark, AccountAvatar, ProfileRing, CountBadge).',
      motion: '"{{name}}": use Spinner, StateMark or LoadingState.',
      type: '"{{name}}": line height, tracking and weight come with the named text sizes (400, 500 and 600).',
      surface: '"{{name}}": a ground is painted with surface-{{surface}}, which sets what is selected on it.',
      scroll:
        '"{{name}}": scroll bars are drawn over the content (the design system’s scrollbars.ts); a component neither styles one nor keeps room for one.',
      outline: '"{{name}}" hides the focus: use focus-inset, or leave the ring.',
      stroke: 'Icons have one stroke: no strokeWidth.',
      tooltip:
        'A control has no title: its primitive has a tooltip, Tip gives one, use:fullText shows cut text.',
      look: '"{{name}}": the class of a primitive places it and gives it width; looks are its variants.',
      both: 'Either bind:{{name}}, or {{name}} with onchange: with a listener the parent sets the value.',
    },
  },
  create(context) {
    /** Local names of what @monolith/design-system exports. */
    const primitives = new Map();

    function classes(node, text) {
      const tokens = text.split(/\s+/).filter(Boolean);
      const utilities = tokens.map(utilityOf);
      tokens.forEach((name, i) => {
        const utility = utilities[i];
        const hit = FORBIDDEN.find(([, pattern]) => pattern.test(utility));
        if (hit)
          context.report({ node, messageId: hit[0], data: { name, surface: utility.replace(/^bg-/, '') } });
        else if (/^outline-(?:none|hidden)$/.test(utility) && !utilities.includes('focus-inset'))
          context.report({ node, messageId: 'outline', data: { name } });
      });
    }

    /** `Button`, or `Menu.Item` of an imported `Menu`, as the primitive it is; else null. */
    function primitive(element) {
      if (element.kind !== 'component') return null;
      const [local, ...rest] = nameOf(element.name).split('.');
      const imported = primitives.get(local);
      return imported === undefined ? null : [imported, ...rest].join('.');
    }

    return {
      ImportDeclaration(node) {
        if (node.source.value !== '@monolith/design-system') return;
        for (const s of node.specifiers)
          if (s.type === 'ImportSpecifier') primitives.set(s.local.name, s.imported.name ?? s.imported.value);
      },

      SvelteElement(node) {
        const attributes = node.startTag.attributes;
        const named = (name) =>
          attributes.find(
            (a) =>
              (a.type === 'SvelteAttribute' || a.type === 'SvelteShorthandAttribute') && a.key.name === name,
          );
        const bound = (name) =>
          attributes.find(
            (a) => a.type === 'SvelteDirective' && a.kind === 'Binding' && a.key.name.name === name,
          );

        const stroke = named('strokeWidth');
        if (stroke) context.report({ node: stroke, messageId: 'stroke' });

        const title = named('title');
        const is = primitive(node);
        if (title && is !== null && !TITLED.has(is)) context.report({ node: title, messageId: 'tooltip' });
        if (title && node.kind === 'html') {
          const role = named('role')?.value?.[0]?.value;
          if (CONTROLS.has(nameOf(node.name)) || CONTROL_ROLES.has(role))
            context.report({ node: title, messageId: 'tooltip' });
        }
        if (is === null) return;

        if (named('onchange'))
          for (const value of VALUES) {
            const both = bound(value);
            if (both) context.report({ node: both, messageId: 'both', data: { name: value } });
          }

        const own = UNSTYLED.has(is) ? undefined : named('class');
        for (const { node: at, text } of strings(own?.value))
          for (const name of text.split(/\s+/).filter(Boolean))
            if (OWN_LOOK.some((pattern) => pattern.test(utilityOf(name))))
              context.report({ node: at, messageId: 'look', data: { name } });
      },

      SvelteLiteral(node) {
        const name = node.parent?.key?.name ?? '';
        if (/class$/i.test(name)) classes(node, node.value);
      },
      Literal(node) {
        if (typeof node.value === 'string') classes(node, node.value);
      },
      TemplateElement(node) {
        classes(node, node.value.cooked ?? node.value.raw);
      },
      SvelteStyleElement(node) {
        const text = context.sourceCode.getText(node);
        // One scroll bar for every box (lib/scrollbars.ts, styles/scrollbars.css): drawn over the
        // content, so no box styles one, keeps room for one or brings the native one back.
        const own = /scrollbar-(?:width|color|gutter)(?=\s*:)|::-webkit-scrollbar/.exec(text);
        if (own) context.report({ node, messageId: 'scroll', data: { name: own[0] } });
      },
    };
  },
};
