// "Open with" and Copy path (W3-06b): what did not happen is an error notice, which stays until it
// is closed; what did is an info that goes by itself.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { notices } from '$lib/stores';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { copyText, openWith } from './external';

const said = () => notices.items.map((n) => [n.kind, n.text]);

afterEach(() => {
  vi.unstubAllGlobals();
  useWorkspace(workspaceBindings);
  for (const n of notices.items) notices.dismiss(n.id);
});

describe('copyText', () => {
  it('says Copied, and an error when the clipboard refuses', async () => {
    const written: string[] = [];
    vi.stubGlobal('navigator', { clipboard: { writeText: async (text: string) => void written.push(text) } });
    await copyText('https://example.org/a');
    expect([written, said()]).toEqual([['https://example.org/a'], [['info', 'Copied.']]]);
    vi.stubGlobal('navigator', {
      clipboard: { writeText: () => Promise.reject(new DOMException('Document is not focused.')) },
    });
    await copyText('https://example.org/a');
    expect(said().at(-1)).toEqual(['error', 'The clipboard could not be used.']);
  });
});

describe('openWith', () => {
  const refuse = (code: string | null) =>
    useWorkspace({
      openExternal: async () => ({ status: 'error', error: { kind: 'refused', code, message: 'x' } }),
    } as unknown as WorkspaceApi);

  it('says why a file did not open, as an error', async () => {
    for (const [code, text] of [
      ['executable', 'Windows would run this file. Use Show in Explorer instead.'],
      ['notInstalled', 'Zed is not installed.'],
      ['folder', 'A folder opens in Explorer.'],
      [null, 'The file could not be opened.'],
    ] as const) {
      refuse(code);
      expect(await openWith({ id: 'r1' }, 'src/a.ps1', 'zed')).toBe(false);
      expect(said().at(-1)).toEqual(['error', text]);
    }
    useWorkspace({
      openExternal: () => Promise.reject(new Error('gone')),
    } as unknown as WorkspaceApi);
    expect(await openWith({ id: 'r1' }, 'src/a.ts', 'vscode')).toBe(false);
    expect(said().at(-1)).toEqual(['error', 'The file could not be opened.']);
  });

  it('says nothing when it opened', async () => {
    useWorkspace({ openExternal: async () => ({ status: 'ok', data: null }) } as unknown as WorkspaceApi);
    expect(await openWith({ id: 'r1' }, 'src/a.ts', 'vscode', 12)).toBe(true);
    expect(said()).toEqual([]);
  });
});
