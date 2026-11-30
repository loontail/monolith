// The file a finished edit names.

import { describe, expect, it } from 'vitest';
import type { StructuredResult } from './events';
import { editPath, type EditLike } from './edits';

const HUNK = {
  oldStart: 1,
  oldLines: 3,
  newStart: 1,
  newLines: 3,
  lines: [' a line 1', '-a line 2', '+a line 2 (changed)', ' a line 3'],
};

describe('the file an edit names', () => {
  it('is the input’s, or the result’s where the store cut the input', () => {
    const big: EditLike = {
      key: 'b',
      name: 'Write',
      input: { bytes: 900000 },
      result: {
        structured: {
          v: 1,
          kind: 'write',
          tool: 'Write',
          type: 'update',
          filePath: 'C:\\p\\big.txt',
          patch: [HUNK],
        } as StructuredResult,
      },
    };
    expect(editPath(big)).toBe('C:\\p\\big.txt');
    expect(editPath({ key: 'e', name: 'Edit', input: { file_path: 'C:\\p\\a.txt' } })).toBe('C:\\p\\a.txt');
    expect(editPath({ key: 'n', name: 'NotebookEdit', input: { notebook_path: 'C:\\p\\n.ipynb' } })).toBe(
      'C:\\p\\n.ipynb',
    );
    expect(editPath({ key: 'x', name: 'Edit', input: { file_path: '  ' } })).toBeNull();
  });
});
