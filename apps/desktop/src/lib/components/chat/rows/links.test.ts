// Paths in a chat become links only once the core found them in the chat's roots;
// a tool path opens its file in its tab at its line; images and data open their viewers.

import { render } from 'svelte/server';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Component } from 'svelte';
import { ToolItem } from '$lib/chat/timeline.svelte';
import { structuredOf } from '$lib/chat/events';
import type { RootInfo } from '$lib/ipc/bindings';
import type { Value } from '$lib/ipc/client';
import { layout } from '$lib/stores';
import type { Resolved } from '$lib/workspace/links';
import { openResolved } from '$lib/workspace/open';
import CodeSpan from '../../markdown/CodeSpan.svelte';
import PathLink from '../PathLink.svelte';
import PathsHarness from '../PathsHarness.svelte';
import type { ChatPaths } from '../paths';
import CallStep from './CallStep.svelte';
import OutputText from './cards/OutputText.svelte';

const root = {
  id: 'r1',
  kind: 'project',
  name: 'app',
  path: 'C:\\src\\app',
  readOnly: false,
  isFile: false,
  fileBase: 'http://monolith-fs.localhost/r/tok/',
  thumbBase: 'http://monolith-fs.localhost/t/tok/',
} as RootInfo;

function resolved(path: string, kind = 'code'): Resolved {
  return {
    target: { scope: { kind: 'chat', id: 'c1' }, base: root.path, path },
    isDir: false,
    display: `${root.path}\\${path.replaceAll('/', '\\')}`,
    root,
    stat: { kind, size: 10 } as Resolved['stat'],
  };
}

/** Paths the "core" knows: `README.md`, `src/main.rs`, `docs/chart.png`. */
const known: Record<string, Resolved> = {
  'README.md': resolved('README.md', 'markdown'),
  'src/main.rs': resolved('src/main.rs'),
  'C:\\src\\app\\src\\main.rs': resolved('src/main.rs'),
  'docs/chart.png': resolved('docs/chart.png', 'image'),
};
const paths: ChatPaths = {
  chatId: 'c1',
  peek: (p) => known[p] ?? null,
  resolve: async (p) => known[p] ?? null,
  open: () => {},
  menu: () => {},
};
const html = (component: unknown, props: object) =>
  render(PathsHarness, { props: { component: component as Component<never>, props, paths } }).body;

describe('paths in a chat', () => {
  it('a code span is a link only when the file is in the chat’s roots', () => {
    expect(html(CodeSpan, { text: 'src/main.rs' })).toContain('data-path-link');
    const outside = html(CodeSpan, { text: 'D:\\other\\x.rs' });
    expect(outside).not.toContain('data-path-link');
    expect(outside).toContain('data-path-candidate="none"');
    // A share is never even a candidate.
    const share = html(CodeSpan, { text: '\\\\server\\share\\x.rs' });
    expect(share).not.toContain('data-path-link');
    expect(share).not.toContain('data-path-candidate');
  });

  it('output paths and addresses: links for files in the roots, text for the rest', () => {
    const out = html(OutputText, { text: 'src/main.rs:3: fn main\nD:\\x\\y.rs\nhttps://example.com/a' });
    expect(out.match(/data-path-link="resolved"/gu)).toHaveLength(1);
    expect(out).toContain('data-path-text="none"');
    expect(out).toContain('data-output-url');
    expect(html(PathLink, { path: '\\\\srv\\s\\a.rs' })).not.toContain('data-path-link');
  });

  it('a Read’s step opens its file; outside the roots it does not', () => {
    const tool = new ToolItem(
      't1',
      'Read',
      'read',
      { file_path: 'C:\\src\\app\\src\\main.rs', offset: 3 } as Value,
      null,
      null,
      0,
    );
    tool.phase = 'done';
    tool.result = {
      text: '     3\tfn main() {}\n',
      truncated: false,
      bytes: 20,
      structured: structuredOf({
        v: 1,
        kind: 'read',
        tool: 'Read',
        type: 'text',
        filePath: 'C:\\src\\app\\src\\main.rs',
        startLine: 3,
      }),
    };
    const step = (item: ToolItem) =>
      html(CallStep, {
        step: { kind: 'call', key: item.key, item },
        first: true,
        last: true,
        cwd: 'C:\\src\\app',
        onToggle: () => {},
      });
    // The arrow beside its path opens it; what came of the read stands right before the chevron,
    // no room kept for the arrow there.
    expect(step(tool)).toContain('data-step-file');
    expect(step(tool)).toContain('aria-label="Open file"');
    expect(step(tool)).toMatch(/data-step-target[\s\S]*data-step-file[\s\S]*data-step-facts/u);
    expect(step(tool)).not.toMatch(/data-step-facts[\s\S]*data-step-file/u);
    const away = new ToolItem(
      't2',
      'Read',
      'read',
      { file_path: 'D:\\elsewhere\\x.rs' } as Value,
      null,
      null,
      0,
    );
    expect(step(away)).not.toContain('data-step-file');
  });
});

describe('opening a path', () => {
  beforeEach(() => layout.forceClose(layout.tabs.map((tab) => tab.id)));

  it('a link with a line opens the source there; images and data open their viewers', () => {
    openResolved(known['src/main.rs'] as Resolved, 3);
    expect(layout.active).toMatchObject({
      kind: 'file',
      mode: 'edit',
      reveal: { line: 3 },
      title: 'main.rs',
    });
    openResolved(known['docs/chart.png'] as Resolved, null);
    expect(layout.active).toMatchObject({
      kind: 'file',
      mode: 'preview',
      title: 'chart.png',
    });
    openResolved(known['README.md'] as Resolved, null);
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'preview', title: 'README.md' });
    const tabs = layout.tabs.length;
    // The same file is the same tab.
    openResolved(known['README.md'] as Resolved, 12);
    expect(layout.active).toMatchObject({ mode: 'edit', title: 'README.md', reveal: { line: 12 } });
    expect(layout.tabs.length).toBe(tabs);
    // A folder opens nothing here.
    const before = layout.tabs.length;
    openResolved({ ...(known['README.md'] as Resolved), isDir: true }, null);
    expect(layout.tabs.length).toBe(before);
  });
});
