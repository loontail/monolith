// What ESLint does not read (stylesheets, editor themes) and what must stay true of the whole
// tree: no colour values outside the tokens, no text
// under 12 px, and no name of the palettes before the redesign.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TOKENS } from './palette';
import { PRESSED } from './pressLight';

const src = fileURLToPath(new URL('../', import.meta.url));
const viewers = fileURLToPath(new URL('../../src-viewers/', import.meta.url));

function walk(dir: string, pattern: RegExp): { path: string; text: string }[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === 'dist') return [];
    if (statSync(path).isDirectory()) return walk(path, pattern);
    return pattern.test(name)
      ? [{ path: relative(src, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }]
      : [];
  });
}

/** `path: match` for every match of `pattern` outside comments. */
function hits(files: { path: string; text: string }[], pattern: RegExp): string[] {
  return files.flatMap(({ path, text }) =>
    [...text.replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/[^\n]*/g, '').matchAll(pattern)].map(
      (m) => `${path}: ${m[0]}`,
    ),
  );
}

const components = walk(join(src, 'lib', 'components'), /\.svelte$/);
const sources = walk(src, /\.(svelte|ts|css|html)$/).filter((f) => !f.path.endsWith('.test.ts'));
const stylesheets = walk(src, /\.css$/);

/**
 * Every rule of a stylesheet with the selectors it nests in, from the outermost (`@utility …`, a
 * media query) to its own, and its own declarations; comments out.
 */
function ruleChains(css: string): { chain: string[]; body: string }[] {
  const out: { chain: string[]; body: string }[] = [];
  const open: { selector: string; body: string }[] = [];
  let text = '';
  for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (ch === '{') {
      const cut = text.lastIndexOf(';');
      const outer = open.at(-1);
      if (outer) outer.body += text.slice(0, cut + 1);
      open.push({ selector: text.slice(cut + 1).trim(), body: '' });
      text = '';
    } else if (ch === '}') {
      const rule = open.pop();
      if (rule) {
        rule.body += text;
        out.push({ chain: [...open.map((r) => r.selector), rule.selector], body: rule.body });
      }
      text = '';
    } else text += ch;
  }
  return out;
}

describe('colours', () => {
  it('have values in the tokens only, never in a component', () => {
    expect(hits(components, /#(?:[0-9a-f]{8}|[0-9a-f]{6})(?![0-9a-z])/gi)).toEqual([]);
    expect(hits(components, /\b(?:rgb|rgba|hsl|hsla|oklch)\(\s*\d/g)).toEqual([]);
    const others = stylesheets.filter((f) => f.path !== 'styles/tokens.css');
    expect(hits(others, /#[0-9a-f]{3,8}(?![0-9a-z])|\b(?:rgb|rgba|hsl|hsla)\(\s*\d/gi)).toEqual([]);
  });

  it('have no names in a component’s styles either: a mask’s black is no colour that is seen', () => {
    const styles = components.flatMap(({ path, text }) =>
      [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => ({
        path,
        text: (m[1] as string)
          .split('\n')
          .filter((line) => !/mask(?:-image)?:/.test(line))
          .join('\n'),
      })),
    );
    expect(styles.length).toBeGreaterThan(10);
    const named =
      /(?<![\w-])(?:black|white|red|green|blue|gray|grey|yellow|orange|purple|silver|navy|maroon|teal|olive|lime|aqua|fuchsia)(?![\w-])/g;
    expect(hits(styles, named)).toEqual([]);
  });

  it('of editor themes are tokens', () => {
    const themes = sources.filter((f) => /EditorView\.(?:theme|baseTheme)\(/.test(f.text));
    expect(themes.length).toBeGreaterThanOrEqual(3);
    expect(hits(themes, /#[0-9a-f]{6}|\b(?:rgb|rgba|hsl)\(\s*\d/gi)).toEqual([]);
  });

  it('of code stay on the editor’s selection', () => {
    const rules = sources.flatMap((f) => [...f.text.matchAll(/'[^'\n]*::selection': \{([^}]*)\}/g)]);
    expect(rules).toHaveLength(1);
    for (const [rule, body] of rules) expect(body, rule).toContain("color: 'currentcolor'");
  });

  it('of amber and green marks have the inner edge of C3: a dot is a `dot-*`, never a bare fill', () => {
    const bare = hits(components, /(?<![\w-])bg-(?:attention|ok)-fill(?![\w/-])/g);
    // Bars with their percentage beside them, and the Inbox count, which is text on amber.
    const filled = ['ui/CountBadge', 'ui/ProgressBar'];
    expect([...new Set(bare)].sort()).toEqual(
      filled.map((name) => `lib/components/${name}.svelte: bg-attention-fill`).sort(),
    );
  });

  it('follow one switch, data-theme: there is no dark class', () => {
    expect(hits(sources, /(?<![\w-])dark:[a-z-]|:global\(\.dark\)|\.dark\s|class="dark"/g)).toEqual([]);
  });
});

describe('the base rules', () => {
  const theme = readFileSync(join(src, 'styles', 'theme.css'), 'utf8');

  it('show the arrow over what a click does something on and the hand over a link alone', () => {
    const rule = (cursor: string) =>
      (new RegExp(String.raw`:where\(([^{]*)\)\s*\{\s*cursor: ${cursor};`, 'u').exec(theme)?.[1] ?? '')
        .split(/,(?![^(]*\))/u)
        .map((s) => s.trim())
        .filter(Boolean);
    const arrow = rule('default');
    for (const control of [
      'button',
      'summary',
      'select',
      "[role='button']",
      "[role='tab']",
      "[role='menuitem']",
      "[role='option']",
      "[role='treeitem']",
      "[role='switch']",
      '[data-press]',
    ])
      expect(arrow, control).toContain(control);
    expect(arrow.some((s) => /a\[href\]|role='link'/u.test(s))).toBe(false);
    expect(rule('pointer')).toEqual([
      'a[href]',
      "[role='link']",
      '.link',
      '[data-path-link]',
      '.md-path',
      '.path-link',
    ]);
    // A text field keeps the caret, what is off the arrow, after both.
    expect(theme.indexOf('cursor: text;')).toBeGreaterThan(theme.indexOf('cursor: pointer;'));
    expect(theme).toMatch(/:is\(:disabled, \[aria-disabled='true'\]\) \{\s*cursor: default;/u);
    // No control brings the hand back by a class or a style of its own; a path link's look keeps it.
    const own = [...sources, ...walk(viewers, /\.(svelte|ts|css|html)$/)].filter(
      (f) => f.path !== 'styles/theme.css' && f.path !== 'styles/prose.css',
    );
    expect(hits(own, /(?<![\w-])cursor-pointer(?![\w-])|cursor:\s*['"]?pointer/g)).toEqual([]);
  });

  it('give placeholders and native controls the tokens, so no field or box needs a class for it', () => {
    expect(theme).toMatch(/::placeholder {[^}]*color: var\(--fg-faint\);[^}]*opacity: 1;/);
    expect(theme).toMatch(/:root {[^}]*accent-color: var\(--primary\);/);
    expect(hits(components, /(?<![\w-])accent-(?!primary)[a-z]+(?=[\s"'])/g)).toEqual([]);
    expect(hits(components, /placeholder:(?!text-faint)[a-z][a-z-]*/g)).toEqual([]);
  });

  it('end what moves for a user who prefers less: scripts take their times from lib/motion', () => {
    expect(theme).toMatch(
      /prefers-reduced-motion: reduce\) {[^}]*animation-duration: 1ms !important;[^}]*transition-duration: 0s !important;/,
    );
    expect(
      // A directive stands apart (not the end of a class's variant such as `focus-within:`).
      hits(
        components,
        /(?<![\w-])(?:transition|in|out|animate):\w+(?:=\{\{[^}]*duration: ?\d[^}]*\}\}|[\s>])/g,
      ),
    ).toEqual([]);
    expect(hits(sources, /behavior: ?'smooth'/g)).toEqual([]);
    // A spinner turns once in 1.1 s, everywhere.
    expect(theme).toContain('--animate-spin: spin 1.1s linear infinite;');
    expect(hits(components, /\[animation-duration:/g)).toEqual([]);
  });

  it('never sink a press nor light it: a well is a well’s, and the light is the pointer’s alone', () => {
    const tab = readFileSync(join(src, 'lib', 'components', 'shell', 'Tab.svelte'), 'utf8');
    const utilities = [...theme.matchAll(/@utility ([\w-]+) \{([\s\S]*?)\n\}/g)].map(([, name, body]) => ({
      name: name as string,
      body: body as string,
    }));
    // A well is what takes input or holds a choice (a switch's track, a box, a groove), never what
    // is pressed or latched on: no veil of what is pressed in, no sunk ink.
    const wells = utilities.filter(({ body }) =>
      /var\(--(?:well|glass-sink|well-edge|well-rim)\)/.test(body),
    );
    expect(wells.map(({ name }) => name).sort()).toEqual(['glass-groove', 'glass-well']);
    for (const sheet of [theme, tab])
      expect(sheet).not.toMatch(/--sunk-veil|--ink-sink|var\(--well\)\s*;\s*box-shadow: var\(--glass-sink\)/);
    // The light's layers are declared on every material that draws them (an undeclared one would
    // void the material's whole ground), at rest too.
    const declared = /(:root\[data-glass\][^{}]*)\{[^{}]*--press-lit:/.exec(theme)?.[1] ?? '';
    expect(declared).not.toMatch(/:active|data-held|data-lit|:hover/);
    const lit = new Set([...declared.matchAll(/\.([\w-]+)/g)].map((m) => m[1]));
    expect(lit).toContain('row-press');
    expect(tab).toContain('var(--press-lit');
    const drawn = utilities.filter(({ body }) => body.includes('var(--press-lit)'));
    expect(drawn.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['row-press', 'glass-plate', 'glass-ghost']),
    );
    for (const { name } of drawn)
      expect(lit.has(name), `${name} draws the light without declaring it`).toBe(true);
    expect(theme).toMatch(/@property --press-glow \{\s*syntax: '<color>';\s*inherits: false;/);
    // The light is lit only under the pointer (`data-lit`), never by a press: no bloom, no glow.
    const glows = ruleChains(theme).filter(({ body }) => /--press-glow:/.test(body));
    expect(glows.length).toBeGreaterThan(0);
    for (const { chain } of glows)
      expect(chain.at(-1), chain.join(' > ')).toMatch(/\[data-lit\]:hover:not\(:active/);
    expect(tab).not.toMatch(/--press-glow:/);
    expect(theme).not.toMatch(/--press-(?:bloom|focus|near)\b/);
  });

  it('press a plate into itself in one rule: by its size, drawn where it stands with no layer, its colours at once', () => {
    const tokens = readFileSync(join(src, 'styles', 'tokens.css'), 'utf8');
    const utilities = [...theme.matchAll(/@utility ([\w-]+) \{([\s\S]*?)\n\}/g)].map(([, name, body]) => ({
      name: name as string,
      body: body as string,
    }));
    const rules = ruleChains(theme);
    const list = (value: string) => value.split(',').map((s) => s.trim());
    // What a press goes into is lib/pressLight.ts's, and one rule says what moves on each of them.
    const own = rules.find(({ body }) => /transition-property:\s*--press-s,/.test(body));
    const selector = own?.chain.at(-1) ?? '';
    const pressed = list(PRESSED);
    expect(list(/^:root\[data-glass\]\s*:is\(([^)]*)\)$/u.exec(selector)?.[1] ?? '')).toEqual(pressed);
    const body = own?.body ?? '';
    const moves = list(/transition-property:([^;]*);/.exec(body)?.[1] ?? '');
    const times = list(/transition-duration:([^;]*);/.exec(body)?.[1] ?? '');
    expect(moves).toEqual(
      expect.arrayContaining([
        '--press-s',
        'background-color',
        'box-shadow',
        '--veil',
        '--veil-under',
        '--press-glow',
        '--sheen',
        '--gloss',
      ]),
    );
    expect(times).toHaveLength(moves.length);
    expect(times[0]).toBe('var(--scale-time)');
    expect(new Set(times.slice(1))).toEqual(new Set(['var(--tint-time)']));
    // No material says what of it moves: its list would be the one that counts no more.
    for (const name of pressed.map((s) => /^\.([\w-]+)/.exec(s)?.[1]))
      expect(utilities.find((u) => u.name === name)?.body ?? '', `${name}`).not.toMatch(
        /transition-property:/,
      );
    // Held, by its size, in its time; back in another; eased by `--press-s` itself, its scale on it
    // from the press till it is back, never in a layer; colours at once.
    const held = rules.find(({ body }) => /--press-s: var\(--press-depth\);/.test(body));
    expect(held?.chain.at(-1)).toBe(
      ':root[data-glass] [data-held][data-press-in]:not([data-held-off], [data-dragging])',
    );
    expect(rules.find(({ body }) => /(^|[;\s])scale: var\(--press-s\);/.test(body))?.chain.at(-1)).toBe(
      ':root[data-glass] [data-press-in]',
    );
    expect(held?.body).toContain('--scale-time: var(--motion-press-in);');
    expect(body).toContain('--scale-time: var(--motion-press-out);');
    expect(rules.filter(({ body }) => /will-change: transform;/.test(body))).toEqual([]);
    expect(theme).toMatch(
      /@property --press-s \{\s*syntax: '<number>';\s*inherits: false;\s*initial-value: 1;/,
    );
    expect(tokens).toMatch(/--motion-press: 0ms;/);
    // On Windows every plate always stands turned by a hair, too little to see, so the engine draws
    // what it holds on the same pixels at rest and pressed; a turn, as a scale other than one would
    // take ClearType from its words.
    const turned = rules.filter(({ chain }) => /\[data-os='windows'\]/u.test(chain.at(-1) ?? ''));
    expect(turned).toHaveLength(1);
    const where = /^:root\[data-glass\]\[data-os='windows'\]\s*:is\(([^)]*)\)$/u.exec(
      turned[0]?.chain.at(-1) ?? '',
    );
    expect(list(where?.[1] ?? '')).toEqual(pressed);
    const turn = Number(/(?:^|;)\s*rotate: ([\d.]+)deg;/u.exec(turned[0]?.body ?? '')?.[1]);
    expect(turn).toBeGreaterThan(0);
    expect(turn).toBeLessThanOrEqual(0.001);
    // Nothing else moves or scales what is pressed: no transform on a press, no scale elsewhere.
    expect(rules.filter(({ body }) => /(?:^|;)\s*scale:/.test(body))).toHaveLength(1);
  });

  it('give the scrollers of an island its tone, so their words keep ClearType over glass too', () => {
    // WebView2 draws subpixel text only over a ground opaque in the same layer, and a scroller is a
    // layer of its own: the transcript, the graph and the code paint the island's tone themselves.
    const rule =
      /\[data-island\]:not\(\[data-panel-floating\]\)\s*:is\(([^)]*)\):not\(([^{]*)\) \{\s*background-color: var\(--surface\);/u.exec(
        theme,
      );
    expect(rule).not.toBeNull();
    const scrollers = (rule?.[1] ?? '').split(',').map((s) => s.trim());
    expect(scrollers).toEqual(expect.arrayContaining(['.overflow-y-auto', '.overflow-auto', '.cm-scroller']));
    // Not what floats over the content or is a menu: those keep their own ground.
    expect(rule?.[2]).toMatch(/\.z-sticky[\s\S]*\[data-overlay\]/u);
    const source = (name: string) => components.find((f) => f.path.endsWith(name))?.text ?? '';
    expect(source('chat/VirtualList.svelte')).toMatch(/'[^']*\boverflow-y-auto\b[^']*focus-region'/u);
    expect(source('git/GraphView.svelte')).toMatch(/'[^']*\boverflow-y-auto\b[^']*focus-inset'/u);
  });

  it('draw the glass always but under forced colours, and nothing of it hangs on the window’s focus', () => {
    // The frame's drawing, the rims and the shadows on the islands, the stronger words on the frame,
    // the plates, wells and fields, the frost of what floats and its scrim: the look, `data-glass`.
    // A rule of a material nests in `:root[data-glass] &`, or is one.
    for (const token of [
      /--frame-drawing/u,
      /--rim-island/u,
      /--rim-plate/u,
      /--drop-island/u,
      /--glass-edge/u,
      /var\(--plate\)/u,
      /var\(--well\)/u,
      /--ink-rim/u,
      /--frost-filter/u,
      /--frost-plate-filter/u,
      /--scrim-glass/u,
      /backdrop-filter/u,
    ]) {
      const found = ruleChains(theme).filter((r) => token.test(r.body));
      expect(found.length, String(token)).toBeGreaterThan(0);
      for (const { chain } of found)
        expect(chain.join(' { '), String(token)).toMatch(/(?:^|\{ ):root\[data-glass\]/u);
    }
    const tab = components.find((f) => f.path.endsWith('shell/Tab.svelte'))?.text ?? '';
    expect(tab).toMatch(
      /:global\(:root\[data-glass\]\) \.tab\[data-on\]::before \{\s*box-shadow: var\(--rim-plate\);/u,
    );
    // The window is opaque and the frame the app's own: nothing lets the desktop through, and nothing
    // changes as the window loses the focus.
    const tokens = readFileSync(join(src, 'styles', 'tokens.css'), 'utf8');
    for (const text of [theme, tokens])
      expect(text).not.toMatch(
        /data-see-through|data-material|reduce-transparency|:window-inactive|backdrop-filter: none/u,
      );
    expect(theme).toMatch(/body \{\s*background: var\(--frame\);/u);
  });

  it('give a link the system’s colour of links under forced colours, and what is in it the system’s', () => {
    const link = /@utility link {([\s\S]*?)\n}/.exec(theme)?.[1] ?? '';
    expect(link).toMatch(/@media \(forced-colors: active\) {\s*color: LinkText;/);
    // Taking the system's colours away would leave a code span in a link on the theme's ground.
    expect(link).not.toContain('forced-color-adjust');
  });
});

describe('tooltips', () => {
  it('are the page’s own: no element has the system’s, but a frame its name', () => {
    // Cut text gets its whole as the system’s only while it is cut (`use:fullText`), at run time.
    const markup = components.map(({ path, text }) => ({
      path,
      text: text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, ''),
    }));
    expect(hits(markup, /<(?!iframe\b)[a-z][a-z0-9-]*\b(?:[^>{]|\{[^}]*\})*?\btitle=/g)).toEqual([]);
  });

  it('come with the working spinner, never a turning loader icon', () => {
    expect(hits(sources, /LoaderCircle|loader-circle|Loader2|(?<![\w-])animate-spin/g)).toEqual([]);
  });
});

describe('a selected row', () => {
  // `over:` is the primitives' hover; `row-hover` an island row's.
  it('has no hover tint (2.4): the tint is the other branch, or the selection holds under the pointer', () => {
    // Every list of classes that can both select and tint: cn(…) and class={[…]}, to its own end.
    const lists = components.flatMap(({ path, text }) =>
      [...text.matchAll(/cn\(|class=\{\[/g)]
        .map((m) => {
          const [open, close] = m[0] === 'cn(' ? ['(', ')'] : ['[', ']'];
          const from = m.index + m[0].length;
          let at = from;
          for (let depth = 1; depth > 0 && at < text.length; at++)
            depth += text[at] === open ? 1 : text[at] === close ? -1 : 0;
          return { path, list: text.slice(from, at) };
        })
        .filter(
          ({ list }) =>
            /(?<![:\w-])(?:bg-selected|row-chosen|band-chosen)(?![/\w-])/.test(list) &&
            /over:bg-hover|(?<![:\w-])row-hover(?![\w-])/.test(list),
        ),
    );
    expect(lists.length).toBeGreaterThan(5);
    // The tint in the other branch: `chosen ? '<chosen>' : '…over:bg-hover'` (or `row-hover`), the
    // chosen branch maybe a choice of its own (`(band ? 'band-chosen' : 'row-chosen')`), the other a
    // condition.
    const branch =
      /\?\s*(?:'[^']*(?:bg-selected|row-chosen|band-chosen)[^']*'|\([^()]*(?:row|band)-chosen[^()]*\))\s*:\s*[^'?:]*'[^']*(?:over:bg-hover|row-hover)/;
    const tinted = lists.filter(({ list }) => !list.includes('over:bg-selected') && !branch.test(list));
    expect(tinted.map((t) => t.path)).toEqual([]);
  });
});

describe('a primary button', () => {
  // The primitives say it with `over:` (hovered and enabled). A checked box is filled, not a button
  // (a checkbox, a pick list's row of several picks), also the mark of a done task in Markdown.
  it('answers the pointer wherever it is drawn', () => {
    const boxes = [
      'lib/components/ui/Checkbox.svelte',
      'lib/components/ui/PickListItem.svelte',
      'lib/components/markdown/Blocks.svelte',
    ];
    const drawn = components.filter(({ path }) => !boxes.includes(path));
    const buttons = drawn.flatMap(({ path, text }) =>
      [...text.matchAll(/["'`]([^"'`\n]*)["'`]/g)]
        .map((m) => ({ path, classes: (m[1] as string).split(/\s+/) }))
        .filter(({ classes }) => classes.includes('bg-primary') && classes.includes('text-on-primary')),
    );
    // The scan finds the primitives' own primary look, so it can find a hand-made one too.
    expect(buttons.map((b) => b.path)).toEqual(
      expect.arrayContaining(['lib/components/ui/Button.svelte', 'lib/components/ui/IconButton.svelte']),
    );
    const still = buttons.filter(
      ({ classes }) => !classes.some((c) => /(?:hover|over):bg-primary-hover$/.test(c)),
    );
    expect(still.map((b) => b.path)).toEqual([]);
  });
});

describe('scroll bars', () => {
  const frames = walk(viewers, /\.(svelte|ts|css|html)$/).filter((f) => !f.path.endsWith('.test.ts'));

  it('are drawn over the content: the native ones are hidden in every document that loads the layer', () => {
    expect(readFileSync(join(src, 'styles', 'scrollbars.css'), 'utf8')).toMatch(
      /^\* {\s*scrollbar-width: none;\s*}/m,
    );
    expect(readFileSync(join(src, 'app.css'), 'utf8')).toContain("@import './styles/scrollbars.css';");
    expect(readFileSync(join(src, 'routes', '+layout.svelte'), 'utf8')).toContain('followScrollbars()');
    for (const page of ['pdf', 'model'])
      expect(readFileSync(join(viewers, page, 'main.ts'), 'utf8')).toMatch(
        /import '\.\.\/\.\.\/src\/styles\/scrollbars\.css';[\s\S]*\nfollowScrollbars\(\);/,
      );
  });

  it('are the layer’s alone: nothing else styles one, keeps room for one or brings the native one back', () => {
    const own =
      /scrollbar-(?:width|color|gutter)\s*:|\[scrollbar-(?:width|color|gutter):|::-webkit-scrollbar|scrollbar(?:Width|Color|Gutter)\b/g;
    const others = [...sources, ...frames].filter((f) => f.path !== 'styles/scrollbars.css');
    expect(hits(others, own)).toEqual([]);
  });
});

describe('the look', () => {
  it('is read with lookNow() outside components, so building a view does not depend on it', () => {
    const modules = sources.filter((f) => f.path.endsWith('.ts') && f.path !== 'lib/theme.svelte.ts');
    expect(hits(modules, /(?<![\w.])look\.(?:theme|textSize|codeFont)/g)).toEqual([]);
  });
});

describe('text', () => {
  it('is never under 12 px in a stylesheet or a theme object', () => {
    const small = (files: { path: string; text: string }[]) =>
      files.flatMap(({ path, text }) =>
        [...text.matchAll(/(?:font-size:|fontSize: ?['"`]?|font:[^;{}]*?)\s*([0-9.]+)px/g)]
          .filter((m) => Number(m[1]) < 12)
          .map((m) => `${path}: ${m[0]}`),
      );
    expect(small(sources)).toEqual([]);
    expect(small(walk(viewers, /\.css$/))).toEqual([]);
    // Relative sizes have a floor.
    expect(hits(stylesheets, /font-size:\s*(?!max\(12px)[0-9.]*[0-9](?:em|rem|%)/g)).toEqual([]);
  });

  it('of CodeMirror’s own is sized by the app: each of its percent sizes has a rule of ours', () => {
    // An update that brings another one fails here: give it a rule in workspace/editor/theme.ts or
    // workspace/lsp/features.ts, then list it.
    const PERCENT: Readonly<Record<string, readonly string[]>> = {
      autocomplete: ['90%', '50%'], // .cm-completionIcon, .cm-completionIcon-text:after
      commands: [],
      language: [],
      lint: ['70%'], // .cm-diagnosticSource
      'lsp-client': ['80%', '70%', '80%'], // documentation, signature number, rename's label
      merge: [],
      search: ['80%'], // .cm-search label: its panel is not used (components/file/FindBar.svelte)
      view: ['80%', '70%', '70%'], // .cm-dialog label, .cm-button, .cm-textfield
    };
    for (const [name, sizes] of Object.entries(PERCENT)) {
      const code = readFileSync(
        fileURLToPath(new URL(`../../node_modules/@codemirror/${name}/dist/index.js`, import.meta.url)),
        'utf8',
      );
      const found = [...code.matchAll(/fontSize: "([0-9.]+(?:%|em))"/g)].map((m) => m[1]);
      expect(found, name).toEqual(sizes);
    }
  });
});

describe('the primitives', () => {
  /** Every one of them, and the menus. */
  const primitives = sources.filter((f) =>
    /^lib\/components\/ui\/(?:menu\/)?[^/]+\.(?:svelte|ts)$/.test(f.path),
  );

  it('take their icons from ui/icons, the one place that knows lucide', () => {
    expect(primitives.length).toBeGreaterThan(40);
    expect(hits(primitives, /@lucide\/svelte[^']*/g)).toEqual([]);
    const outside = sources.filter((f) => !f.path.startsWith('lib/components/ui/icons/'));
    expect(hits(outside, /from '@lucide\/svelte[^']*'/g)).toEqual([]);
  });

  it('are the only ones that build on bits-ui', () => {
    const outside = sources.filter((f) => !f.path.startsWith('lib/components/ui/'));
    expect(hits(outside, /from 'bits-ui'/g)).toEqual([]);
  });

  it('hold no text of their own: words are props or in i18n', () => {
    const markup = primitives
      .filter((f) => f.path.endsWith('.svelte'))
      .map((f) => ({
        path: f.path,
        text: f.text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, ''),
      }));
    expect(hits(markup, /(?:aria-label|placeholder|alt)="[^"{]+"/g)).toEqual([]);
    expect(hits(markup, />\s*[A-Za-z][A-Za-z ]{2,}\s*</g)).toEqual([]);
  });

  it('have one Copy button: the clipboard is written by CopyButton and a few helpers only', () => {
    const writers = new Set(
      hits(sources, /\b(?:window\.)?navigator\??\.clipboard\b|\bClipboardItem\b/g).map(
        (h) => h.split(': ')[0],
      ),
    );
    expect([...writers].sort()).toEqual([
      // A picture as PNG: the media viewer's Copy runs it.
      'lib/components/chat/pictures.ts',
      // The editor's menu: Cut, Copy and Paste of its selection.
      'lib/components/file/EditorMenu.svelte',
      // Every Copy button.
      'lib/components/ui/CopyButton.svelte',
      // The terminal: its selection, a right click's paste, and what a program sets (OSC 52).
      'lib/terminal/controller.ts',
      // Menu rows that copy (`copyText`), with the notice that says so.
      'lib/workspace/external.ts',
    ]);
  });
});

describe('names from before the redesign', () => {
  it('are gone: variables, classes, utilities', () => {
    expect(
      hits(
        sources,
        /var\(--(?:foreground|background|body|border|state-|muted|secondary|accent(?!-text\))|popover|sidebar|composer|bubble|code[,)]|code-head|inline-code|input|ring|backdrop|shadow-color|scrollbar|destructive|faint|editor-line|editor-match|editor-review|titlebar-h|statusbar-h)/g,
      ),
    ).toEqual([]);
    expect(hits(components, /(?<![\w-])eyebrow(?![\w-])|shadow-popover|md-compact/g)).toEqual([]);
  });

  it('every CSS variable the sources read is defined', () => {
    const defined = new Set(
      sources.flatMap((f) =>
        // A declaration, a component's `style:--name=` directive, or one a script sets.
        [
          ...f.text.matchAll(
            /(?<![\w-])--([a-z][a-z0-9-]*)\s*:|style:--([a-z][a-z0-9-]*)=|setProperty\('--([a-z][a-z0-9-]*)'/g,
          ),
        ].map((m) => (m[1] ?? m[2] ?? m[3]) as string),
      ),
    );
    const read = sources.flatMap((f) =>
      [...f.text.matchAll(/var\(--([a-z][a-z0-9-]*)/g)].map((m) => `${f.path}: ${m[1] as string}`),
    );
    const unknown = read.filter((r) => {
      const name = r.split(': ')[1] as string;
      // Tailwind's and bits-ui's own (`--spacing` too, the scale's step a functional utility
      // multiplies), the numbered ones that are built from a number, and the widths of a table's
      // columns, built from their ids (`ColumnWidths`).
      return !defined.has(name) && !/^(?:tw-|bits-|lane-|ansi-|blame-heat-|col-|spacing$)/.test(name);
    });
    expect(unknown).toEqual([]);
  });
});

describe('what the styles define', () => {
  const style = (name: string) => readFileSync(join(src, 'styles', name), 'utf8');

  it('is used: a rule nobody draws is a rule nobody sees broken', () => {
    // The viewer pages (src-viewers/) load the same tokens.
    const pages = walk(viewers, /\.(ts|css)$/).filter((f) => !f.path.endsWith('.test.ts'));
    const text = [...sources, ...pages].map((f) => f.text).join('\n');
    const tokens = [...style('tokens.css').matchAll(/(?<![\w-])--([a-z0-9-]+):/g)].map((m) => m[1] as string);
    // The lanes, their soft grounds, blame's steps and the terminal's sixteen are built from a number.
    // `bg-(--field)` is a use too, as is one with a fallback (`var(--name, …)`), and so is a token
    // JavaScript reads by its name: from lib/palette.ts
    // (the terminal's selection), or the 3D scene's from the model page (src-viewers/model/tones.ts).
    const tones = pages.find((f) => f.path.endsWith('model/tones.ts'))?.text ?? '';
    const read = new Set([
      ...Object.keys(TOKENS.dark),
      ...[...tones.matchAll(/'([a-z][a-z0-9-]*)'/g)].map((m) => m[1] as string),
    ]);
    expect(
      [...new Set(tokens)].filter(
        (n) =>
          !/^(?:lane-\d+(?:-soft)?|ansi-\d+|blame-heat-\d+)$/.test(n) &&
          !text.includes(`(--${n})`) &&
          !text.includes(`(--${n},`) &&
          !read.has(n),
      ),
    ).toEqual([]);
    const classes = sources
      .filter((f) => !f.path.startsWith('styles/'))
      .map((f) => f.text)
      .join('\n');
    const utilities = [...style('theme.css').matchAll(/@utility ([a-z-]+)/g)].map((m) => m[1] as string);
    // A functional one (`@utility corner-*`: its name ends in a dash) is used with a value after it.
    const used = (u: string) =>
      new RegExp(
        u.endsWith('-') ? String.raw`(?<![\w-])${u}[\w[]` : String.raw`(?<![\w-])${u}(?![\w-])`,
      ).test(classes);
    expect(utilities.filter((u) => !used(u))).toEqual([]);
  });
});

describe('the focus', () => {
  it('of a control that has no ring is seen on its border, or on the box around its field', () => {
    // Class lists that take the outline away without a focus style of their own.
    const bare = components.flatMap(({ path, text }) =>
      [...text.matchAll(/["'`]([^"'`\n]*(?<![\w:-])outline-(?:none|hidden)(?![\w-])[^"'`\n]*)["'`]/g)]
        .map((m) => ({ path, classes: m[1] as string }))
        .filter(({ classes }) => !/(?:focus|focus-visible|focus-within):(?:border|ring|bg)-/.test(classes)),
    );
    const left = bare.filter(
      ({ classes }) =>
        // What holds the focus as a whole (dialogs, menus, popovers), and rows drawn as picked.
        !/(?<![\w-])z-(?:dialog|pop)(?![\w-])|select-none/.test(classes) &&
        // A field that exists only while it has the focus.
        !/(?<![\w:-])ring-primary(?![\w-])/.test(classes),
    );
    // Fields whose box shows it (`focus-within`, `has-[input:focus]`), the name box of the file tree
    // and `Textarea` (their border is in the next string), the panels of a dialog, of a card in place
    // of the composer (its border says where it is) and of the settings window, a pick list whose
    // highlighted row says where its keys go, and an edge whose line shows.
    expect([...new Set(left.map((l) => l.path.replace('lib/components/', '')))].sort()).toEqual([
      'ui/DecisionFrame.svelte',
      'ui/Dialog.svelte',
      'ui/Input.svelte',
      'ui/PickListList.svelte',
      'ui/ResizeHandle.svelte',
      'ui/Textarea.svelte',
      'ui/Window.svelte',
    ]);
    // The border of a focused field is a step over its edge (`edge-focus`), or the focus colour where
    // the keys moved it, in any of the three forms; not the text colour, which stands out like a frame.
    expect(
      hits(
        components,
        /(?:focus|focus-visible|focus-within):(?:border|ring)-(?!(?:edge-)?focus(?![\w-]))[a-z][\w-]*/g,
      ),
    ).toEqual([]);
    expect(hits(components, /:focus\]:(?:border(?:-[trblxy])?|ring)-(?:fg|primary)(?![\w-])/g)).toEqual([]);
  });

  it('is ringed only where the keys moved it (lib/keys/modality.ts), never after a click', () => {
    // Classes: an outline on a focus comes from a utility of theme.css or the `keys` variant.
    expect(
      hits(
        components,
        /(?<![\w:-])(?:group-|peer-)?focus-visible(?:\/[\w-]+)?:-?outline-(?!none|hidden)[\w-]+/g,
      ),
    ).toEqual([]);
    // Rules: what draws an outline on `:focus-visible` says that the keys moved it. Only the sources
    // that name it are read: the pattern tried at every place of the others costs seconds.
    const drawn = sources
      .filter(({ text }) => text.includes(':focus-visible'))
      .flatMap(({ path, text }) =>
        [...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]*:focus-visible[^{};]*)\{([^{}]*)\}/g)]
          .filter(
            (m) =>
              /outline:(?!\s*none)/.test(m[2] as string) &&
              (m[1] as string).replace(/:not\([^)]*\)/g, '').includes(':focus-visible') &&
              !(m[1] as string).includes('[data-keys]'),
          )
          .map((m) => `${path}: ${(m[1] as string).trim()}`),
      );
    expect(drawn).toEqual([]);
  });
});

describe('what floats over a scroller', () => {
  const theme = readFileSync(join(src, 'styles', 'theme.css'), 'utf8');
  const file = (path: string) => components.find((f) => f.path.endsWith(path))?.text ?? '';

  it('keeps room for itself in the scroller it floats over, so nothing ends up under it', () => {
    // A pane whose own head stands over its scroller gives the scroller its height (`--head-room`);
    // a pane inside it (the Files panel's) measures its own.
    expect(theme).toMatch(
      /\[data-pane\]:has\(\[data-pane-head\]\[data-over\]\):not\(:has\(\[data-pane\] \[data-pane-head\]\[data-over\]\)\) \{\s*--head-room: var\(--space-bar\);/u,
    );
    // Each scroller under a glass head keeps the room at its top, and to scroll a row into view by:
    // a panel's (Agents, Context, the commit pane's views), the Files tree under its field.
    const body = file('ui/PanelBody.svelte');
    // 12 px under the head's line, as the head's title stands under its top.
    expect(body).toMatch(/pt-\[calc\(var\(--head-room,0px\)\+--spacing\(3\)\)\]/u);
    expect(body).toMatch(/scroll-pt-\(--head-room\)/u);
    const registry = readFileSync(join(src, 'lib', 'components', 'shell', 'registry.ts'), 'utf8');
    for (const id of ['agents', 'context']) {
      const entry = registry.slice(registry.indexOf(`id: '${id}'`));
      expect(entry.slice(0, entry.indexOf('\n  },'))).toMatch(/over: true,/u);
    }
    expect(file('shell/RightPanel.svelte')).toMatch(/<Bar inset="panel" ends over=\{panel\.over\}/u);
    expect(file('git/CommitColumn.svelte')).toMatch(/<Bar inset="panel" ends over /u);
    expect(file('files/FilesPanel.svelte')).toMatch(/style:--head-room="\{band\}px"/u);
    const tree = file('files/FileTree.svelte');
    expect(tree).toMatch(/-mt-\(--head-room\)/u);
    expect(tree).toMatch(/scroll-pt-\(--head-room\)/u);
    expect(tree).toMatch(/ pt-\(--head-room\)/u);
    // The chat's dock floats over the transcript's foot: the transcript keeps its height and 16 px
    // free under its last row, and to scroll a row into view by it.
    expect(file('ChatView.svelte')).toMatch(/style:--dock-room="\{dockHeight\}px"/u);
    expect(file('ChatView.svelte')).toMatch(
      /absolute inset-x-0 bottom-0 z-sticky"\s+bind:offsetHeight=\{dockHeight\}/u,
    );
    const transcript = file('chat/Transcript.svelte');
    expect(transcript).toMatch(/scroll-pb-\[calc\(var\(--dock-room,0px\)\+var\(--space-panel\)\)\]/u);
    expect(transcript).toMatch(/ pb-\[calc\(var\(--dock-room,0px\)\+var\(--space-panel\)\)\]/u);
    expect(transcript).toMatch(/scroll-pt-\(--head-room\)/u);
    // Git's tools are the graph's head in its island's flow: nothing floats over the graph's rows,
    // which keep nothing free over the first one.
    expect(file('git/GitTab.svelte')).not.toMatch(/headroom|bind:height|float/u);
    expect(file('git/GraphView.svelte')).not.toMatch(/headroom|padding-top/u);
    expect(file('ui/Bar.svelte')).not.toMatch(/float/u);
  });

  it('has no backdrop filter but the frost’s, a menu’s, the denser frost’s, a lifted plate’s and a glass head’s', () => {
    // Anywhere else a blur would cost the words under it ClearType for nothing. Every modal's scrim
    // (a dialog's, Search's, the Settings window's) dims alike and blurs nothing.
    expect(hits(components, /backdrop-(?:filter|blur)/g)).toEqual([]);
    expect(hits(components, /scrim-quick/g)).toEqual([]);
    const outside = ruleChains(theme).filter(
      (r) =>
        /backdrop-filter/u.test(r.body) &&
        !r.chain.some(
          (s) =>
            /^@utility (?:frost|frost-pop|frost-plate|frost-lifted|glass-composer)$/u.test(s) ||
            /\[data-panel-floating\]|\[data-dock\]|\[data-pane-head\]\[data-over\]/u.test(s),
        ),
    );
    expect(outside.map((r) => r.chain.join(' { '))).toEqual([]);
  });

  it('draws no outer ring on glass: a ring is inside its box', () => {
    // Tailwind's `ring-*` is a spread shadow outside the box: an edge drawn so would lie on the
    // ground and part from the fill. Only an inset one (`ring-inset`), or a ring of the ground's own
    // tone that cuts a badge out of the mark it sits on, is one.
    const outer = components.flatMap(({ path, text }) =>
      text
        .split(/['"`]/)
        .filter((classes) => / (?:[a-z-]+:)*ring-[12[]|^(?:[a-z-]+:)*ring-[12[]/.test(classes))
        .filter(
          (classes) => !['ring-inset', 'ring-card', 'ring-(--surface)'].some((c) => classes.includes(c)),
        )
        .map((classes) => `${path}: ${classes.trim().slice(0, 60)}`),
    );
    expect(outer).toEqual([]);
  });
});
