// `monolith/ui-colours`: every colour of the front end lives in the palette (the design system’s tokens.css).
// A component, a script or a stylesheet names a token; it writes no colour of its own: no hex
// (#rgb, #rgba, #rrggbb, #rrggbbaa), no rgb()/rgba()/hsl()/hsla()/hwb()/lab()/lch()/oklab()/oklch()/
// color(), no named colour as a value (`transparent`, `currentColor`, `inherit` and the system colours
// of forced colours are no colour of ours), no colour-mix with a share of its own (a derived colour
// is a named token too), no 0xRRGGBB of a three.js colour, and nothing off is dimmed by opacity
// (`--fg-disabled`, `--fill-disabled`). The palette's own files and the dev mocks are left out by
// eslint.config.js; `color-mix()` may also derive in styles/theme.css, whose utilities take colours
// that come at run time (an identity's).

/** The colours CSS names: a value of a colour property, never a word of text. */
const NAMED = [
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown',
  'burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan',
  'darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid',
  'darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet',
  'deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro',
  'ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki',
  'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow',
  'lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray',
  'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine',
  'mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise',
  'mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab',
  'orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru',
  'pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown',
  'seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan',
  'teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen',
]
  .join(' ')
  .split(' ');
const NAMED_RE = new RegExp(String.raw`(?<![\w-])(?:${NAMED.join('|')})(?![\w-])`, 'i');

/**
 * A colour written out: hex of 3, 4, 6 or 8 digits (a short one with a letter, or one digit over
 * and over, so "#123" of an issue is text), or a colour function.
 */
const HEX = /(?<![\w&#])#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi;
const hexes = (text) =>
  [...text.matchAll(HEX)].filter(
    (m) => (m[1] ?? '').length > 4 || /[a-f]/i.test(m[1] ?? '') || /^(.)\1+$/.test(m[1] ?? ''),
  );
const FUNCTION = /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;
const MIX = /(?<![\w-])color-mix\(/gi;

/** CSS properties whose value is a colour (or holds one), in CSS's and in JavaScript's spelling. */
const COLOUR_PROPERTY =
  /^(?:color|background(?:-color)?|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?|fill|stroke|caret-color|accent-color|column-rule(?:-color)?|text-decoration(?:-color)?|text-emphasis-color|box-shadow|text-shadow|stop-color|flood-color|lighting-color|scrollbar-color)$/;
const camelToKebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Where `color-mix()` derives a colour: the palette and the utilities that take one at run time. */
const MIXES = /styles[\\/](?:tokens|theme)\.css$/;

/** `disabled:opacity-45`, `data-why:opacity-45`: what is off is dimmed by a colour, not by opacity. */
const OFF_OPACITY =
  /(?:^|:)(?:disabled|data-disabled|data-why|aria-disabled|group-disabled|peer-disabled)(?:\/[\w-]+)?:(?:[\w-]+:)*opacity-/;

/** A stylesheet's text without its comments, of the same length (so indexes stay). */
const blank = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'Every colour is a token of the design system’s tokens.css.' },
    schema: [],
    messages: {
      raw: '"{{name}}" is a colour of its own: name a token of the design system’s tokens.css.',
      named: '"{{name}}" is a named colour: name a token of the design system’s tokens.css.',
      mix: '"{{name}}": a derived colour is a named token too (the design system’s tokens.css).',
      number: '"{{name}}" is a colour of its own: read the token (src-viewers/model/tones.ts).',
      off: '"{{name}}": what is off is dimmed by --fg-disabled and --fill-disabled, not by opacity.',
    },
  },
  create(context) {
    const filename = context.filename;
    const mixes = MIXES.test(filename);
    const source = context.sourceCode;

    function report(node, messageId, name, index) {
      const at = index === undefined ? {} : { loc: source.getLocFromIndex(index) };
      context.report({ node, messageId, data: { name }, ...at });
    }

    /** A colour written out in any text: a class, a style, an attribute. */
    function written(node, text) {
      const hex = hexes(text)[0];
      if (hex) return report(node, 'raw', hex[0]);
      const fn = text.match(FUNCTION);
      if (fn) return report(node, 'raw', fn[0]);
      if (!mixes && MIX.test(text)) report(node, 'mix', 'color-mix()');
      MIX.lastIndex = 0;
      return undefined;
    }

    /** Declarations of a stylesheet (or a style attribute) at `offset` of the file. */
    function sheet(node, css, offset) {
      const text = blank(css);
      const at = (index) => (offset === null ? undefined : offset + index);
      for (const m of hexes(text)) report(node, 'raw', m[0], at(m.index));
      for (const m of text.matchAll(FUNCTION)) report(node, 'raw', m[0], at(m.index));
      if (!mixes) for (const m of text.matchAll(MIX)) report(node, 'mix', m[0], at(m.index));
      for (const m of text.matchAll(/(?<![\w-])([a-z-]+)\s*:\s*([^;{}]*)/gi)) {
        const property = m[1] ?? '';
        if (!COLOUR_PROPERTY.test(property.toLowerCase())) continue;
        const named = NAMED_RE.exec(m[2] ?? '');
        if (named) report(node, 'named', named[0], at(m.index + m[0].indexOf(named[0], property.length)));
      }
      for (const m of text.matchAll(/:disabled[^{}]*\{[^}]*\bopacity\s*:/g))
        report(node, 'off', ':disabled { opacity }', at(m.index));
    }

    function classes(node, text) {
      for (const token of text.split(/\s+/)) if (OFF_OPACITY.test(token)) report(node, 'off', token);
    }

    if (filename.endsWith('.css'))
      return {
        Program(node) {
          sheet(node, source.text, 0);
        },
      };

    return {
      Literal(node) {
        if (typeof node.value === 'string') {
          written(node, node.value);
          classes(node, node.value);
          // `{ color: 'white' }`, `backgroundColor: 'red'`: an editor's or a canvas's theme.
          const parent = node.parent;
          if (parent?.type === 'Property' && parent.value === node) {
            const key = parent.key.type === 'Identifier' ? parent.key.name : String(parent.key.value ?? '');
            if (COLOUR_PROPERTY.test(camelToKebab(key))) {
              const named = NAMED_RE.exec(node.value);
              if (named) report(node, 'named', named[0]);
            }
          }
        } else if (typeof node.value === 'number' && /^0x[0-9a-f]{6}$/i.test(node.raw ?? '')) {
          // A three.js colour: in a Color, a light, a material, a helper, or as a `color:`.
          const parent = node.parent;
          const callee =
            parent?.type === 'NewExpression' || parent?.type === 'CallExpression' ? parent.callee : null;
          const called = callee?.type === 'Identifier' ? callee.name : callee?.property?.name;
          const key = parent?.type === 'Property' ? (parent.key.name ?? parent.key.value) : null;
          if (
            /(?:Color|Light|Material|Helper)$|^set(?:Clear)?Colou?rs?$|^setHex$/.test(called ?? '') ||
            /colou?r/i.test(String(key ?? ''))
          )
            report(node, 'number', node.raw);
        }
      },
      TemplateElement(node) {
        const text = node.value.cooked ?? node.value.raw;
        written(node, text);
        classes(node, text);
      },
      /** `class="…"`, `style="…"`, `fill="#…"`. */
      SvelteLiteral(node) {
        const attribute = node.parent;
        const name = attribute?.key?.name?.name ?? attribute?.key?.name ?? '';
        if (attribute?.type === 'SvelteStyleDirective') {
          const named = NAMED_RE.exec(node.value);
          if (COLOUR_PROPERTY.test(name) && named) report(node, 'named', named[0]);
          written(node, node.value);
        } else if (name === 'style') sheet(node, node.value, null);
        else {
          written(node, node.value);
          if (/class$/i.test(name)) classes(node, node.value);
          if (/^(?:fill|stroke|color|stop-color|flood-color)$/.test(name)) {
            const named = NAMED_RE.exec(node.value);
            if (named) report(node, 'named', named[0]);
          }
        }
      },
      'SvelteDirective[kind="Class"]'(node) {
        const name = node.key.name.name ?? node.key.name;
        if (typeof name === 'string') classes(node.key, name);
      },
      SvelteStyleElement(node) {
        sheet(node, source.getText(node), node.range[0]);
      },
    };
  },
};
