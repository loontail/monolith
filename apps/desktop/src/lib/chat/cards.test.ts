import { describe, expect, it } from 'vitest';
import {
  agentFacts,
  editFacts,
  fileUriPath,
  firstChangedLine,
  gitChips,
  patchCounts,
  patchOf,
  patchRows,
  readExcerpt,
  readFacts,
  readLine,
  resourceLinks,
  shellFacts,
} from './cards';
import { structuredOf, type StructuredResult } from './events';
import type { Value } from '$lib/ipc/client';

const s = (v: Record<string, Value>) => structuredOf({ v: 1, ...v }) as StructuredResult;

describe('rich tool cards from structured results (W3-06b)', () => {
  it('a Read keeps the file’s own line numbers and opens at its first line', () => {
    expect(readExcerpt('     3\tfn main() {\n     4\t}\r\n')).toEqual([
      { n: 3, text: 'fn main() {' },
      { n: 4, text: '}' },
    ]);
    expect(readExcerpt('  12→let a = 1;')).toEqual([{ n: 12, text: 'let a = 1;' }]);
    expect(readExcerpt('no numbers here')).toEqual([]);
    const read = s({
      kind: 'read',
      tool: 'Read',
      type: 'text',
      filePath: 'C:\\p\\a.rs',
      startLine: 3,
      numLines: 2,
      totalLines: 40,
    });
    expect(readFacts(read)).toMatchObject({ type: 'text', start: 3, lines: 2, total: 40, capped: false });
    expect(readLine({ file_path: 'x' }, read)).toBe(3);
    expect(readLine({ file_path: 'x', offset: 1 }, null)).toBeNull();
    expect(readLine({ file_path: 'x', offset: 20 }, null)).toBe(20);
    const pdf = s({
      kind: 'read',
      tool: 'Read',
      type: 'parts',
      filePath: 'a.pdf',
      originalSize: 1000,
      count: 3,
      firstPage: 2,
    });
    expect(readFacts(pdf)).toMatchObject({ type: 'parts', pages: 3, firstPage: 2, bytes: 1000 });
    // An unknown read type, another kind or a newer version: no card.
    expect(readFacts(s({ kind: 'read', tool: 'Read', type: 'hologram' }))).toBeNull();
    expect(readFacts(s({ kind: 'edit', tool: 'Edit' }))).toBeNull();
    expect(structuredOf({ v: 2, kind: 'read', tool: 'Read', type: 'text' })).toBeNull();
  });

  it('an Edit shows its own patch with old and new line numbers', () => {
    const edit = s({
      kind: 'edit',
      tool: 'Edit',
      filePath: 'C:\\p\\README.md',
      userModified: true,
      patchTruncated: true,
      patch: [
        {
          oldStart: 10,
          oldLines: 3,
          newStart: 10,
          newLines: 4,
          lines: [' a', '-b', '+c', '+d', ' e', '\\ No newline at end of file'],
        },
        { oldStart: 'x', newStart: 1, lines: [] },
      ],
      gitDiff: { status: 'modified', additions: 2, deletions: 1 },
    });
    const hunks = patchOf(edit);
    expect(hunks).toHaveLength(1);
    const rows = patchRows(hunks ?? []);
    expect(rows[0]).toEqual({ kind: 'hunk', text: '@@ -10,3 +10,4 @@' });
    expect(rows.slice(1)).toEqual([
      { kind: 'context', old: 10, new: 10, text: 'a' },
      { kind: 'del', old: 11, new: null, text: 'b' },
      { kind: 'add', old: null, new: 11, text: 'c' },
      { kind: 'add', old: null, new: 12, text: 'd' },
      { kind: 'context', old: 12, new: 13, text: 'e' },
    ]);
    expect(firstChangedLine(hunks)).toBe(11);
    expect(patchCounts(hunks ?? [])).toEqual({ added: 2, removed: 1 });
    expect(editFacts(edit)).toEqual({
      path: 'C:\\p\\README.md',
      created: false,
      userModified: true,
      cut: true,
      gitStatus: 'modified',
    });
    const write = s({
      kind: 'write',
      tool: 'Write',
      type: 'create',
      filePath: 'n.md',
      patch: [{ oldStart: 0, newStart: 1, lines: ['+x'] }],
    });
    expect(editFacts(write)?.created).toBe(true);
    expect(firstChangedLine(patchOf(write))).toBe(1);
    expect(patchOf(s({ kind: 'edit', tool: 'Edit' }))).toBeNull();
  });

  it('a shell call’s git operation becomes chips; a pull request link only when it is http(s)', () => {
    const bash = s({
      kind: 'shell',
      tool: 'Bash',
      interrupted: false,
      returnCodeInterpretation: 'No matches found',
      persistedOutputPath: 'C:\\t\\out.txt',
      gitOperation: {
        commit: { sha: 'abc1234def', kind: 'committed', branch: 'main' },
        push: { branch: 'main' },
        branch: { ref: 'feature', action: 'created' },
        pr: { number: 12, url: 'javascript:alert(1)', action: 'opened' },
      },
    });
    expect(gitChips(bash)).toEqual([
      { kind: 'commit', sha: 'abc1234', branch: 'main', amend: false },
      { kind: 'push', branch: 'main' },
      { kind: 'branch', ref: 'feature', action: 'created' },
      { kind: 'pr', number: 12, action: 'opened', url: null },
    ]);
    expect(
      gitChips(s({ kind: 'shell', tool: 'Bash', gitOperation: { commit: { sha: 'not-a-sha' } } })),
    ).toEqual([]);
    expect(shellFacts(bash)).toMatchObject({
      returnCode: 'No matches found',
      persistedPath: 'C:\\t\\out.txt',
    });
    expect(gitChips(null)).toEqual([]);
  });

  it('MCP resource links: local files as paths, web links for the dialog, others as text', () => {
    const mcp = s({
      kind: 'mcp',
      tool: 'mcp__x__y',
      resourceLinks: [
        { uri: 'file:///C:/p/shot%201.png', name: 'shot.png', mimeType: 'image/png', size: 10 },
        { uri: 'https://example.com/doc', name: 'doc', title: 'The doc' },
        { uri: 'file://server/share/x.png', name: 'share' },
        { uri: 'ui://widget', name: 'widget' },
        { name: 'no uri' },
      ],
    });
    const links = resourceLinks(mcp);
    expect(links.map((l) => [l.name, l.path, l.href])).toEqual([
      ['shot.png', 'C:\\p\\shot 1.png', null],
      ['doc', null, 'https://example.com/doc'],
      ['share', null, null],
      ['widget', null, null],
    ]);
    expect(fileUriPath('file:///C:/a/b.txt')).toBe('C:\\a\\b.txt');
    expect(fileUriPath('file://localhost/D:/x')).toBe('D:\\x');
    expect(fileUriPath('file:////server/share')).toBeNull();
  });

  it('an Agent’s facts', () => {
    const agent = s({
      kind: 'agent',
      tool: 'Agent',
      status: 'completed',
      agentType: 'Explore',
      resolvedModel: 'm',
      totalToolUseCount: 4,
      totalTokens: 1200,
      toolStats: { linesAdded: 3, linesRemoved: 1 },
    });
    expect(agentFacts(agent)).toMatchObject({
      agentType: 'Explore',
      tools: 4,
      tokens: 1200,
      added: 3,
      removed: 1,
    });
  });
});
