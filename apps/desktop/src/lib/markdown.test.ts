import { describe, expect, it } from 'vitest';
import { decodeEntities, parseMarkdown, safeHref, type Block, type Inline } from './markdown';

function text(nodes: Inline[]): string {
  return nodes
    .map((n) => (n.t === 'text' || n.t === 'code' ? n.text : n.t === 'br' ? '\n' : text(n.children)))
    .join('');
}

describe('markdown for plan cards (brief 9.2)', () => {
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

  it('decodes the entities marked leaves in text', () => {
    expect(decodeEntities('a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39; &nbsp;')).toBe(
      'a & b <c> "d" \'e\' &nbsp;',
    );
  });
});
