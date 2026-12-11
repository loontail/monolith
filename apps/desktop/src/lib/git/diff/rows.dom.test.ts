// The rows of a small diff (`DiffRows` of the design system) take the editor's colours from the
// module the app hands them (`loadSyntax`), as a chat's change and a permission card draw them.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiffRows, type DiffLine, type DiffRowsProps } from '@monolith/design-system';
import { all, cleanup, show } from '@monolith/design-system/dom';
import { loadSyntax } from './load';

/** Its props, as a type the mounting helper takes. */
const Rows = DiffRows as unknown as Component<
  Pick<DiffRowsProps, 'rows' | 'label' | 'path' | 'syntax'>,
  Record<string, unknown>,
  ''
>;

afterEach(cleanup);

describe('the rows of a diff of a file of code', () => {
  const code: DiffLine[] = [
    { kind: 'context', old: 1, new: 1, text: 'fn resize(cols: u16) {' },
    { kind: 'del', old: 2, new: null, text: '    self.pty.resize(cols);' },
    { kind: 'add', old: null, new: 2, text: '    if cols > 0 { return; }' },
    { kind: 'context', old: 3, new: 3, text: '}' },
  ];
  /** The words drawn in a role. */
  const role = (name: string) => all(`.syn-${name}`).map((el) => el.textContent?.trim());

  it('are in the editor’s colours, every line of them, the unchanged ones in the text’s colour', async () => {
    show(Rows, { rows: code, label: 'Changes', path: 'src/session.rs', syntax: loadSyntax });
    await vi.waitFor(() => expect(role('function')).toEqual(['resize']), { timeout: 5000 });
    expect(role('type')).toEqual(['u16']);
    expect(role('method')).toEqual(['resize']);
    expect(role('property')).toEqual(['pty']);
    expect(role('control')).toEqual(['if', 'return']);
    expect(all('[data-diff="context"]').every((row) => row.classList.contains('text-fg'))).toBe(true);
  });
});
