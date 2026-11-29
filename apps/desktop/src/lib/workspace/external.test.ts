// Show in Explorer (Finder, the file manager) and Copy path: what did not happen is an error notice,
// which stays until it is closed; what did is an info that goes by itself, or nothing.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppInfo } from '$lib/ipc/bindings';
import { app, notices } from '$lib/stores';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { copyText, fileManagerOf, reveal, revealLabel } from './external';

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

describe('the file manager', () => {
  it('is named by the target the core was built for, not by a guess', () => {
    expect(fileManagerOf('x86_64-pc-windows-msvc')).toBe('explorer');
    expect(fileManagerOf('aarch64-pc-windows-msvc')).toBe('explorer');
    expect(fileManagerOf('aarch64-apple-darwin')).toBe('finder');
    expect(fileManagerOf('x86_64-unknown-linux-gnu')).toBe('other');
    expect(fileManagerOf(null)).toBe('other');
  });

  it('words Show in for the system the app reports', () => {
    const was = app.info;
    const on = (target: string | null) =>
      (app.info = target === null ? null : ({ build: { target } } as unknown as AppInfo));
    try {
      on('x86_64-pc-windows-msvc');
      expect(revealLabel()).toBe('Show in Explorer');
      on('aarch64-apple-darwin');
      expect(revealLabel()).toBe('Show in Finder');
      on('x86_64-unknown-linux-gnu');
      expect(revealLabel()).toBe('Show in file manager');
      on(null);
      expect(revealLabel()).toBe('Show in file manager');
    } finally {
      app.info = was;
    }
  });
});

describe('reveal', () => {
  it('shows the root and path it was given, and says nothing when Explorer opened', async () => {
    const asked: [string, string][] = [];
    useWorkspace({
      fsReveal: async (root: string, path: string) => {
        asked.push([root, path]);
        return { status: 'ok', data: null };
      },
    } as unknown as WorkspaceApi);
    expect(await reveal({ id: 'r1' }, 'src/a.ts')).toBe(true);
    expect([asked, said()]).toEqual([[['r1', 'src/a.ts']], []]);
  });

  it('says it could not, as an error, when it is refused or fails', async () => {
    useWorkspace({
      fsReveal: async () => ({ status: 'error', error: { kind: 'platform', code: null, message: 'x' } }),
    } as unknown as WorkspaceApi);
    const failed = [['error', 'The file could not be shown in its folder.']];
    expect(await reveal({ id: 'r1' }, 'src/a.ts')).toBe(false);
    expect(said()).toEqual(failed);
    for (const n of notices.items) notices.dismiss(n.id);
    useWorkspace({ fsReveal: () => Promise.reject(new Error('gone')) } as unknown as WorkspaceApi);
    expect(await reveal({ id: 'r1' }, 'src/a.ts')).toBe(false);
    expect(said()).toEqual(failed);
  });
});
