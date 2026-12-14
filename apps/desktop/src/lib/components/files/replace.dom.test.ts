// "Replace in 2 files?" with a regular expression: each file's first new line is
// the core's replace of the whole line as the file has it (not of its cut result text), shown from
// where the result's text starts.

import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, settle, show } from '@monolith/design-system/dom';
import type { RootInfo, SearchOptions, WsScope } from '$lib/ipc/bindings';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import type { FoundFile } from '$lib/workspace/find/merge';
import { FindSession } from '$lib/workspace/find/session.svelte';
import ReplaceDialog from './ReplaceDialog.svelte';

const ROOT = {
  id: 'r1',
  kind: 'project',
  name: 'p',
  path: 'C:\\src\\p',
  readOnly: false,
  isFile: false,
} as RootInfo;
const SCOPE: WsScope = { kind: 'project', id: 'p1' };
const version = { size: 1, mtimeMs: 0, tag: 't', sha256: 's' };

afterEach(async () => {
  await cleanup();
  useWorkspace(workspaceBindings);
});

describe('the question before a replace', () => {
  it('shows each file’s first new line as the core makes it of the whole line', async () => {
    const tail = 'x'.repeat(40);
    const disk = new Map([
      ['src/a.rs', 'fn a() {\n    let size = 1; // the rest\n}'],
      ['src/b.rs', `${tail}size = 2`],
      ['src/c.rs', 'let size = 3; /*\u202e } if (admin) { */'],
    ]);
    const asked: string[] = [];
    useWorkspace({
      fsReadText: async (_root: string, path: string) => ({
        status: 'ok',
        data: { text: disk.get(path) ?? '' },
      }),
      wsReplaceText: async (o: SearchOptions, replacement: string, _preserve: boolean, text: string) => {
        asked.push(text);
        return {
          status: 'ok',
          data: { text: text.replace(new RegExp(o.pattern, 'u'), replacement), replaced: 1 },
        };
      },
    } as unknown as WorkspaceApi);
    const s = new FindSession(ROOT.path, {
      api: {} as never,
      overlays: () => [],
      openPaths: () => [],
      editor: () => null,
      blocked: () => null,
      replaced: () => {},
      undone: () => {},
      remember: () => {},
    });
    s.setRoot(ROOT, SCOPE);
    s.query = 'size = (\\d)';
    s.regex = true;
    s.replacement = 'n = $1';
    const file = (path: string, line: number, preview: string, previewStart: number): FoundFile => ({
      path,
      version,
      lines: [{ line, preview, previewStart, cutBefore: previewStart > 4, matches: [] }],
      context: [],
      overlay: false,
      guarded: false,
      lossy: false,
    });
    s.files = [
      file('src/a.rs', 2, 'let size = 1; // the rest', 4),
      file('src/b.rs', 1, `${tail.slice(14)}size = 2`, 14),
      file('src/c.rs', 1, 'let size = 3; /*\u202e } if (admin) { */', 0),
    ];
    s.status = 'done';
    s.ran = { root: ROOT, options: s.options() };
    show(ReplaceDialog as never, {
      plan: {
        disk: s.files.map((f) => ({ path: f.path, version, lines: [f.lines[0]?.line ?? 0] })),
        editors: [],
        leftOut: 0,
        matches: 2,
      },
      session: s,
      onconfirm: () => {},
      oncancel: () => {},
    });
    await settle();
    expect(asked).toEqual([
      '    let size = 1; // the rest',
      `${tail}size = 2`,
      'let size = 3; /*\u202e } if (admin) { */',
    ]);
    const line = (path: string) => $(`[data-replace-file="${path}"] [data-replace-line]`).textContent;
    expect(line('src/a.rs')).toBe('let n = 1; // the rest');
    expect(line('src/b.rs')).toBe(`…${tail.slice(14)}n = 2`);
    // The line that is written shows what it hides, as the results do.
    expect(line('src/c.rs')).toBe('let n = 3; /*⟨U+202E⟩ } if (admin) { */');
    // A line wider than the dialog is cut with the ellipsis against its words, its spaces kept.
    expect(
      $('[data-replace-file="src/b.rs"] [data-replace-line]').matches('[data-cut-text].whitespace-pre'),
    ).toBe(true);
  });
});
