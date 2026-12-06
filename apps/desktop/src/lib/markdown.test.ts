import { describe, expect, it } from 'vitest';
import { NAMED_REFERENCES, namedReference } from './entities';
import { decodeEntities, parseMarkdown, safeHref, type Block, type Inline } from './markdown';

function text(nodes: Inline[]): string {
  return nodes
    .map((n) =>
      n.t === 'text' || n.t === 'code'
        ? n.text
        : n.t === 'br'
          ? '\n'
          : n.t === 'image'
            ? n.alt
              ? `[${n.alt}] (${n.href})`
              : `(${n.href})`
            : n.t === 'math'
              ? `$${n.tex}$`
              : text(n.children),
    )
    .join('');
}

describe('markdown for plan cards', () => {
  it('keeps raw HTML as visible text', () => {
    const blocks = parseMarkdown('<script>alert(1)</script>\n\nA <b>bold</b> word');
    expect(blocks[0]).toEqual({ t: 'raw', text: '<script>alert(1)</script>' });
    const p = blocks[1] as Extract<Block, { t: 'p' }>;
    expect(text(p.children)).toBe('A <b>bold</b> word');
  });

  it('makes only http(s) links into links', () => {
    const [p] = parseMarkdown('[ok](https://x.io/a) [bad](javascript:alert(1)) [file](file:///c:/x)');
    const children = (p as Extract<Block, { t: 'p' }>).children;
    const links = children.filter((n) => n.t === 'link');
    expect(links).toEqual([{ t: 'link', href: 'https://x.io/a', children: [{ t: 'text', text: 'ok' }] }]);
    expect(text(children)).toContain('bad');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('not a url')).toBeNull();
  });

  it('shows images as text and loads nothing', () => {
    const [p] = parseMarkdown('![diagram](https://example.com/d.png)');
    // An image node: the view loads only a local file inside the roots.
    expect((p as Extract<Block, { t: 'p' }>).children).toEqual([
      { t: 'image', href: 'https://example.com/d.png', alt: 'diagram' },
    ]);
    expect(text((p as Extract<Block, { t: 'p' }>).children)).toBe('[diagram] (https://example.com/d.png)');
  });

  it('parses headings, lists, tasks, code, quotes and tables', () => {
    const blocks = parseMarkdown(
      '# Title\n\n1. one\n2. two\n\n- [x] done\n- [ ] open\n\n```ts\nlet a = 1 < 2;\n```\n\n> quoted\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n---',
    );
    expect(blocks.map((b) => b.t)).toEqual(['heading', 'list', 'list', 'code', 'quote', 'table', 'hr']);
    expect(blocks[1]).toMatchObject({ t: 'list', ordered: true, start: 1 });
    const tasks = (blocks[2] as Extract<Block, { t: 'list' }>).items;
    expect(tasks.map((i) => i.checked)).toEqual([true, false]);
    // The checkbox is the item's state, not text.
    expect(tasks[0]?.blocks).toEqual([{ t: 'p', children: [{ t: 'text', text: 'done' }] }]);
    expect(blocks[3]).toEqual({ t: 'code', lang: 'ts', text: 'let a = 1 < 2;' });
  });

  it('keeps how a table aligns its columns', () => {
    const [table] = parseMarkdown('| File | Kind | Lines |\n|---|:-:|--:|\n| a.rs | Rust | 212 |');
    expect(table).toMatchObject({ t: 'table', align: [null, 'center', 'right'] });
  });

  it('decodes the entities marked leaves in text', () => {
    expect(decodeEntities('a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39; &nbsp;')).toBe(
      'a & b <c> "d" \'e\'  ',
    );
  });
});

// Code spans show their source; text decodes every HTML5 named reference; nothing goes
// through innerHTML or DOMParser.
const codeSpans = (blocks: Block[]): string[] =>
  blocks.flatMap((b) => (b.t === 'p' ? b.children.filter((n) => n.t === 'code').map((n) => n.text) : []));
const plain = (md: string): string => {
  const [p] = parseMarkdown(md);
  return p && p.t === 'p' ? text(p.children) : '';
};

describe('character references', () => {
  it('keeps code spans raw, as CommonMark does', () => {
    expect(codeSpans(parseMarkdown('write `&amp;` and `&lt;`'))).toEqual(['&amp;', '&lt;']);
    expect(codeSpans(parseMarkdown('`&copy; &#8212;`'))).toEqual(['&copy; &#8212;']);
    // Fenced code too.
    expect(parseMarkdown('```xml\n<a>&amp;</a>\n```')[0]).toEqual({
      t: 'code',
      lang: 'xml',
      text: '<a>&amp;</a>',
    });
  });

  it('decodes every named reference with its semicolon, and numeric ones', () => {
    expect(NAMED_REFERENCES).toBe(2125);
    expect(plain('&copy; 2026 &mdash; caf&eacute; &nbsp;x &hellip; &NotEqualTilde; &Afr;')).toBe(
      '© 2026 — café  x … ≂̸ \u{1d504}',
    );
    expect(decodeEntities('&#8212; &#x2014; &#X41; &#65;')).toBe('— — A A');
    expect(namedReference('amp')).toBe('&');
    expect(namedReference('nope')).toBeUndefined();
  });

  it('leaves what is not a reference as written', () => {
    expect(decodeEntities('&bogus; &copy &amp &#; &#x; &#12345678; &#xFFFFFFF; AT&T')).toBe(
      '&bogus; &copy &amp &#; &#x; &#12345678; &#xFFFFFFF; AT&T',
    );
  });

  it('turns hostile references into visible text, never markup or hidden characters', () => {
    // Markup from references stays text (the view renders text nodes only).
    expect(plain('&lt;script&gt;alert(1)&lt;/script&gt; &lt;img src=x onerror=alert(1)&gt;')).toBe(
      '<script>alert(1)</script> <img src=x onerror=alert(1)>',
    );
    // Invalid code points become U+FFFD.
    expect(decodeEntities('&#0; &#xD800; &#x110000; &#1114112;')).toBe('� � � �');
    // Bidi overrides and controls show as tokens, however they were written.
    expect(decodeEntities('a&#x202E;b &#8238;c &#x7; &#x1B;[31m')).toBe(
      'a⟨U+202E⟩b ⟨U+202E⟩c ⟨U+0007⟩ ⟨U+001B⟩[31m',
    );
    expect(plain('rm -rf &#x202E;txt.exe')).toBe('rm -rf ⟨U+202E⟩txt.exe');
    expect(codeSpans(parseMarkdown('`a‮b`'))).toEqual(['a⟨U+202E⟩b']);
    // Tabs and line breaks stay.
    expect(decodeEntities('a&Tab;b&NewLine;c')).toBe('a\tb\nc');
  });

  it('builds no HTML string: the renderer has no innerHTML, DOMParser or {@html}', () => {
    const sources = import.meta.glob(['./markdown.ts', './entities.ts', './components/markdown/*.svelte'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(5);
    // Code only: comments may name what the code avoids.
    const code = (source: string) =>
      source
        .replace(/\/\*[\s\S]*?\*\//gu, '')
        .replace(/<!--[\s\S]*?-->/gu, '')
        .replace(/^\s*\/\/.*$/gmu, '');
    for (const [file, source] of Object.entries(sources))
      expect(code(source), file).not.toMatch(/innerHTML|outerHTML|DOMParser|\{@html|insertAdjacentHTML/u);
  });
});
