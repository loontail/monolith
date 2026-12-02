// Formulas, Markdown images and the viewers' safety: math nodes and what
// stays text, hostile TeX rendering as text, remote images never loading, KaTeX in its own
// lazy chunk, SVG only ever as <img>, and no HTML string anywhere in the new code.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import Markdown from '$lib/components/markdown/Markdown.svelte';
import { localImage } from '$lib/components/markdown/images';
import { KATEX_OPTIONS, mathMarkup } from './katex';
import { lex, parseMarkdown, type Block, type Inline } from './markdown';
import { MarkdownStream } from './chat/markdownStream';

const inlines = (b: Block | undefined): Inline[] => (b && 'children' in b ? b.children : []);

describe('formulas in Markdown', () => {
  it('reads $…$, $$…$$, \\(…\\) and \\[…\\] as math, dollar amounts and code as text', () => {
    expect(inlines(parseMarkdown('Energy $E = mc^2$ here')[0])).toEqual([
      { t: 'text', text: 'Energy ' },
      { t: 'math', tex: 'E = mc^2', display: false },
      { t: 'text', text: ' here' },
    ]);
    expect(parseMarkdown('$$\n\\int_0^1 x\\,dx\n$$')).toEqual([{ t: 'math', tex: '\\int_0^1 x\\,dx' }]);
    expect(parseMarkdown('\\[a^2\\]')).toEqual([{ t: 'math', tex: 'a^2' }]);
    expect(inlines(parseMarkdown('so \\(x+1\\) is')[0])).toContainEqual({
      t: 'math',
      tex: 'x+1',
      display: false,
    });
    expect(inlines(parseMarkdown('inline $$x$$ display')[0])).toContainEqual({
      t: 'math',
      tex: 'x',
      display: true,
    });
    // Prices and shell variables stay text.
    for (const text of ['It costs $5 and $10.', 'Set $PATH and $HOME first', 'a $ b', '$5,$6'])
      expect(
        inlines(parseMarkdown(text)[0]).some((n) => n.t === 'math'),
        text,
      ).toBe(false);
    // Code spans and fences are never math.
    expect(inlines(parseMarkdown('`$x$` here')[0])[0]).toEqual({ t: 'code', text: '$x$' });
    expect(parseMarkdown('```\n$$x$$\n```')[0]).toMatchObject({ t: 'code', text: '$$x$$' });
    // The streaming parser reads the same tokens.
    expect(new MarkdownStream().update('a $x$ b\n\nnext')).toEqual(parseMarkdown('a $x$ b\n\nnext'));
    expect(lex('$x$')[0]?.type).toBe('paragraph');
  });

  it('a hostile formula draws no link, no image, no style and runs nothing', () => {
    expect(KATEX_OPTIONS.trust).toBe(false);
    const hostile = [
      '\\href{javascript:alert(1)}{x}',
      '\\url{https://example.com}',
      '\\includegraphics{https://example.com/x.png}',
      '\\htmlClass{evil}{x}',
      '\\htmlId{root}{x}',
      '\\htmlStyle{background:url(https://e.com)}{x}',
      '\\htmlData{x=1}{y}',
    ];
    // Each asks for trust: it is not drawn at all, and the view shows its source as text.
    for (const tex of hostile) expect(mathMarkup(tex, false), tex).toBeNull();
    // A formula drawn as usual makes no link or image either.
    expect(mathMarkup('\\frac{a}{b}', true)).not.toMatch(/<a\b|href=|<img/iu);
    // Macro bombs and broken TeX: refused, so the view shows the source as text.
    expect(mathMarkup('\\def\\a{\\a\\a}\\a', false)).toBeNull();
    expect(mathMarkup('\\frac{1}{', false)).toBeNull();
    expect(mathMarkup('E = mc^2', false)).toContain('katex');
  });

  it('renders a formula as its source until KaTeX has drawn it', () => {
    const html = render(Markdown, { props: { text: 'x $E = mc^2$ y\n\n$$\\frac{1}{3}$$' } }).body;
    expect(html).toContain('data-math="loading"');
    expect(html).toContain('$E = mc^2$');
    expect(html).toContain('$$\\frac{1}{3}$$');
  });
});

describe('Markdown images', () => {
  it('only a local image file is ever asked for', () => {
    expect(localImage('docs/chart.png')).toBe(true);
    expect(localImage('C:\\p\\a.svg')).toBe(true);
    for (const href of [
      'https://example.com/a.png',
      'http://localhost/a.png',
      'data:image/png;base64,AA',
      'file:///C:/a.png',
      '\\\\server\\share\\a.png',
      '//server/a.png',
      'docs/a.png?x=1',
      'docs/readme.md',
      'javascript:alert(1)',
    ])
      expect(localImage(href), href).toBe(false);
  });

  it('a remote image stays text: no <img> in the page', () => {
    const html = render(Markdown, {
      props: { text: '![remote](https://example.com/x.png) and ![](http://e.com/y.gif)' },
    }).body;
    expect(html).not.toContain('<img');
    expect(html).toContain('[remote] (https://example.com/x.png)');
    expect(html).toContain('(http://e.com/y.gif)');
  });
});

describe('Markdown links', () => {
  it('have the app’s look: the link’s colour, and nothing under them at rest', () => {
    const html = render(Markdown, {
      props: { text: 'See the [design notes](https://example.com/notes).' },
    }).body;
    const link = /<button[^>]*class="([^"]*)"[^>]*>(?:<!--[^>]*-->)*design notes/u.exec(html);
    expect(link, html).not.toBeNull();
    const classes = (link?.[1] ?? '').split(/\s+/u);
    expect(classes).toContain('link');
    expect(classes.filter((c) => /^(?:underline|decoration-)/u.test(c))).toEqual([]);
  });
});

describe('the new code builds no HTML string and loads KaTeX lazily', () => {
  const sources = import.meta.glob(
    [
      './katex.ts',
      './components/markdown/*.svelte',
      './components/workspace/**/*.svelte',
      './components/viewers/*.svelte',
      './components/file/*.svelte',
      './components/chat/PathLink.svelte',
      './components/chat/PathMenu.svelte',
      './components/chat/rows/cards/*.svelte',
      './components/composer/AtPicker.svelte',
      './components/composer/AttachmentChips.svelte',
      './workspace/*.ts',
      './chat/cards.ts',
      './chat/mentions.ts',
      './chat/drafts.ts',
    ],
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>;
  const code = (source: string) =>
    source
      .replace(/\/\*[\s\S]*?\*\//gu, '')
      .replace(/<!--[\s\S]*?-->/gu, '')
      .replace(/^\s*\/\/.*$/gmu, '');

  it('no innerHTML, DOMParser or {@html}; SVG never inline, no <object>, <embed> or <iframe>', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(25);
    for (const [file, source] of Object.entries(sources)) {
      if (file.endsWith('.test.ts')) continue;
      const c = code(source);
      expect(c, file).not.toMatch(
        /innerHTML|outerHTML|DOMParser|\{@html|insertAdjacentHTML|createContextualFragment/u,
      );
      // The one frame element is the viewer frame host (checked below).
      if (file !== './components/viewers/ViewerFrames.svelte')
        expect(c, file).not.toMatch(/<object\b|<embed\b|<iframe\b|<svg\b[^>]*\bxmlns:xlink/u);
    }
    const host = code(sources['./components/viewers/ViewerFrames.svelte'] ?? '');
    expect(host.match(/<iframe\b/gu)?.length).toBe(1);
    expect(host).toContain('sandbox="allow-scripts allow-same-origin"');
    expect(host).toContain('src={PAGE_URL[lease.page]}');
    // The image viewer shows SVG as a picture, from the root's file address.
    const image = sources['./components/viewers/ImageViewer.svelte'] ?? '';
    expect(image).toMatch(/<img\b/u);
    expect(image).toContain('fileUrl(root, target.path)');
  });

  it('KaTeX is imported by $lib/katex only, and that only through import()', () => {
    const all = import.meta.glob(['./**/*.ts', './**/*.svelte', '!./**/*.test.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    for (const [file, source] of Object.entries(all)) {
      const c = code(source);
      if (file === './katex.ts') {
        expect(c).toMatch(/from 'katex'/u);
        continue;
      }
      expect(c, file).not.toMatch(/from ['"]katex/u);
      expect(c, file).not.toMatch(/from ['"]\$lib\/katex['"]/u);
    }
    expect(code(all['./components/markdown/Formula.svelte'] ?? '')).toContain("import('$lib/katex')");
  });

  it('KaTeX itself builds its nodes without HTML strings', async () => {
    const katex = (await import('katex/dist/katex.mjs?raw')).default as string;
    expect(katex).not.toMatch(/innerHTML|insertAdjacentHTML|DOMParser/u);
  });
});
