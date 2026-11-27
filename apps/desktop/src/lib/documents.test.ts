// The document viewers as markup (rendered to a string): hostile text stays text, remote pictures
// have no <img>, a notebook's JavaScript is only named, SVG is a picture. Source checks: one
// place starts LibreOffice, and it is a click.

import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/ipc/client', () => ({ api: {} }));

import { render } from 'svelte/server';
import type { DocBlock, NotebookOutput, RootInfo } from '$lib/ipc/bindings';
import DataGrid from '$lib/components/viewers/DataGrid.svelte';
import DocBlocks from '$lib/components/viewers/DocBlocks.svelte';
import NotebookOutputs from '$lib/components/viewers/NotebookOutputs.svelte';
import ViewerNote from '$lib/components/viewers/ViewerNote.svelte';
import { i18n } from '$lib/i18n/index.svelte';
import { noteKey } from '$lib/workspace/previewData';

const root = { id: 'r', fileBase: '', thumbBase: '' } as unknown as RootInfo;
const run = (text: string, extra: object = {}) => ({
  text,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  mono: false,
  href: null,
  ...extra,
});

describe('documents', () => {
  it('text is text, and a remote picture is an address without an <img>', () => {
    const blocks = [
      { t: 'heading', level: 1, runs: [run('<img src=x onerror=alert(1)>')] },
      { t: 'paragraph', align: 'start', runs: [run('a & b', { bold: true }), run('=cmd|calc')] },
      { t: 'remoteImage', address: 'http://track.example/pixel.png' },
      { t: 'listItem', level: 2, marker: '3.', runs: [run('item')] },
    ] as DocBlock[];
    const { body } = render(DocBlocks, { props: { blocks, root, path: 'a.docx' } });
    expect(body).not.toMatch(/<img/u);
    expect(body).toContain('&lt;img src=x onerror=alert(1)>');
    expect(body).toContain('http://track.example/pixel.png');
    expect(body).toContain('a &amp; b');
    expect(body).not.toMatch(/src="http/u);
    expect(body).toContain('3.');
  });

  it('a link is a button whose tooltip is its address, never an anchor', () => {
    const blocks = [
      { t: 'paragraph', align: 'start', runs: [run('site', { href: 'https://example.com/a' })] },
    ] as DocBlock[];
    const { body } = render(DocBlocks, { props: { blocks, root, path: 'a.docx' } });
    expect(body).not.toMatch(/<a\b|href=/u);
    expect(body).toMatch(/<button[^>]*data-tip="https:\/\/example\.com\/a"/u);
  });

  it('tables keep their spans', () => {
    const cell = (text: string, extra: object = {}) => ({
      blocks: [{ t: 'paragraph', align: 'start', runs: [run(text)] }],
      colspan: 1,
      rowspan: 1,
      ...extra,
    });
    const blocks = [{ t: 'table', rows: [[cell('a', { colspan: 2 }), cell('b', { rowspan: 3 })]] }];
    const { body } = render(DocBlocks, { props: { blocks: blocks as DocBlock[], root, path: 'a.docx' } });
    expect(body).toContain('colspan="2"');
    expect(body).toContain('rowspan="3"');
  });
});

describe('notebooks', () => {
  const data = (extra: object): NotebookOutput =>
    ({
      t: 'data',
      executionCount: null,
      text: null,
      markdown: null,
      latex: null,
      image: null,
      svg: null,
      html: null,
      json: null,
      blocked: [],
      ...extra,
    }) as NotebookOutput;

  it('JavaScript is named, HTML waits for a click, SVG is a picture', () => {
    const { body } = render(NotebookOutputs, {
      props: {
        outputs: [
          data({ text: 'plain <script>x</script>', blocked: ['application/javascript'] }),
          data({ text: 'frame', html: '<table><script>window.__ran = 1</script></table>' }),
          data({ svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="x"><script>x</script></svg>' }),
        ],
        onhtml: () => {},
      },
    });
    expect(body).toContain('application/javascript');
    expect(body).not.toContain('<script');
    expect(body).not.toContain('__ran');
    expect(body).not.toMatch(/<table|<svg|<iframe/u);
    expect(body).toMatch(/<img[^>]+src="data:image\/svg\+xml/u);
    expect(body).toContain('data-notebook-html');
  });

  it('streams and errors keep their colours as spans', () => {
    const { body } = render(NotebookOutputs, {
      props: {
        outputs: [
          { t: 'stream', error: true, text: '\u001b[31mred\u001b[0m <b>' },
          { t: 'error', name: 'E', value: 'v', traceback: '' },
        ] as NotebookOutput[],
        onhtml: () => {},
      },
    });
    expect(body).toContain('&lt;b>');
    // One of the 16: a token, so the output follows the theme.
    expect(body).toMatch(/color: ?var\(--ansi-1\)/u);
    expect(body).toContain('E: v');
  });
});

describe('tables', () => {
  it('a cell that looks like a formula, a link or markup is its own text', () => {
    const rows = [["=cmd|' /C calc'!A0", '<a href="http://x">x</a>', null]];
    const { body } = render(DataGrid, {
      props: {
        columns: [{ name: 'A' }, { name: 'B' }, { name: 'C', hint: 'TEXT' }],
        widths: [80, 80, 80],
        total: 1,
        row: (i: number) => rows[i] ?? null,
        want: () => {},
      },
    });
    expect(body).toContain("=cmd|' /C calc'!A0");
    expect(body).toContain('&lt;a href=');
    expect(body).not.toMatch(/<a\b/u);
    // A null is told apart from an empty text in a typed table.
    expect(body).toContain('null');
  });

  it('notes name what was left out, on the viewer’s one line', () => {
    const note = { code: 'remoteBlocked', count: 2 } as const;
    const text = i18n.t(noteKey(note), { count: note.count });
    expect(text).toBe('Remote pictures not loaded: 2');
    const { body } = render(ViewerNote, { props: { notes: [{ id: note.code, text }] } });
    expect(body).toContain('data-preview-note="remoteBlocked"');
    expect(body).toContain(text);
    expect(render(ViewerNote, { props: { notes: [] } }).body).not.toContain('data-viewer-note');
  });
});

describe('sources', () => {
  const files = import.meta.glob(['./components/**/*.svelte', './**/*.ts'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;
  const code = (source: string) =>
    source
      .replace(/\/\*[\s\S]*?\*\//gu, '')
      .replace(/<!--[\s\S]*?-->/gu, '')
      .replace(/^\s*\/\/.*$/gmu, '');
  const using = (needle: string) =>
    Object.entries(files)
      .filter(([f]) => !/\.test\.ts$|\/ipc\/bindings\.ts$|\/dev\/mocks\/|^\.\/workspace\/index\.ts$/u.test(f))
      .filter(([, s]) => code(s).includes(needle))
      .map(([f]) => f);

  it('LibreOffice starts in one place, from a click', () => {
    expect(using('officeConvert')).toEqual(['./components/viewers/officePages.svelte.ts']);
    // `convert` is called by the Show pages buttons and by nothing else.
    expect(using('.convert(')).toEqual([
      './components/viewers/DocumentViewer.svelte',
      './components/viewers/OfficeViewer.svelte',
    ]);
    expect(code(files['./components/viewers/DocumentViewer.svelte'] ?? '')).toContain(
      'onclick={() => void office.convert()}',
    );
    expect(code(files['./components/viewers/OfficeViewer.svelte'] ?? '')).toContain(
      'onclick: () => void office.convert()',
    );
  });

  it('no W5-05 command takes a query: the UI cannot send SQL', () => {
    const bindings = files['./ipc/bindings.ts'] ?? '';
    const commands = bindings.match(/^\s*preview[A-Za-z]+: \([^)]*\)/gmu) ?? [];
    expect(commands.length).toBeGreaterThanOrEqual(12);
    for (const c of commands) expect(c).not.toMatch(/sql|query|statement/iu);
  });
});
