// The mock world's paths on the OS it pretends to be: a Mac's and Linux's paths for Windows' on the
// way to the page, Windows' again on the way in, and a Windows world left as it is.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { useOs } from '$lib/platform';
import { onOs, pathTurns } from './osPaths';
import { MOCK_AREAS } from './areas';
import { MockWorld } from './world';

afterEach(() => useOs(null));

describe('a Mac’s paths', () => {
  const { out, into } = pathTurns('macos');

  it('are the places a Mac has', () => {
    expect(
      [
        'C:\\src\\atlas',
        'C:\\src\\atlas\\crates\\runtime\\src\\session.rs',
        'C:\\Users\\<user>\\AppData\\Local\\Monolith-dev\\profiles\\<id>\\claude',
        'C:\\Users\\<user>\\.local\\bin\\claude.exe',
        'C:\\Users\\<user>\\AppData\\Roaming\\npm\\claude.cmd',
        'C:\\Program Files\\Git\\cmd\\git.exe',
        'C:\\Program Files\\ClaudeCode\\managed-settings.json',
        'C:\\tools\\ssh-wrapper.exe --fast',
      ].map(out),
    ).toEqual([
      '/Users/<user>/src/atlas',
      '/Users/<user>/src/atlas/crates/runtime/src/session.rs',
      '/Users/<user>/Library/Application Support/Monolith-dev/profiles/<id>/claude',
      '/Users/<user>/.local/bin/claude',
      '/opt/homebrew/bin/claude',
      '/usr/bin/git',
      '/Library/Application Support/ClaudeCode/managed-settings.json',
      '/Users/<user>/tools/ssh-wrapper --fast',
    ]);
  });

  it('turn the paths inside a text and a file URI, never a URL', () => {
    expect(out('Read C:\\src\\monolith\\docs\\notes.md, then C:\\Users\\<user>\\.claude.')).toBe(
      'Read /Users/<user>/src/monolith/docs/notes.md, then /Users/<user>/.claude.',
    );
    expect(out('file:///C:/src/monolith/screenshot.png')).toBe(
      'file:///Users/<user>/src/monolith/screenshot.png',
    );
    expect(out('Load key "C:/Users/<user>/.ssh/id_ed25519"')).toBe(
      'Load key "/Users/<user>/.ssh/id_ed25519"',
    );
    expect(out('https://github.com/sreed/atlas')).toBe('https://github.com/sreed/atlas');
    expect(out('C:\\srcs')).toBe('/srcs');
  });

  it('are Windows’ again on the way in, but a URI’s', () => {
    expect(
      [
        '/Users/<user>/src/atlas/crates/x.rs',
        '/Users/<user>/Library/Application Support/Monolith-dev/mock',
        '/usr/bin/git',
        'file:///Users/<user>/src/atlas/x.rs',
        'plain words',
      ].map(into),
    ).toEqual([
      'C:\\src\\atlas\\crates\\x.rs',
      'C:\\Users\\<user>\\AppData\\Local\\Monolith-dev\\mock',
      'C:\\Program Files\\Git\\cmd\\git.exe',
      'file:///Users/<user>/src/atlas/x.rs',
      'plain words',
    ]);
  });
});

describe('a port of the world’s OS', () => {
  it('answers and calls back with its paths and takes the page’s', async () => {
    const seen: unknown[] = [];
    const port = {
      read: async (path: string) => {
        seen.push(path);
        return { status: 'ok', data: { path, files: ['C:\\src\\atlas\\a.rs'], bytes: new Uint8Array([1]) } };
      },
      nested: { home: () => 'C:\\Users\\<user>' },
      watch: (onEvent: (e: { path: string }) => void) => onEvent({ path: 'C:\\src\\atlas\\b.rs' }),
    };
    const mac = onOs(port, 'macos');
    const read = await mac.read('/Users/<user>/src/atlas');
    expect(seen).toEqual(['C:\\src\\atlas']);
    expect(read.data.path).toBe('/Users/<user>/src/atlas');
    expect(read.data.files).toEqual(['/Users/<user>/src/atlas/a.rs']);
    expect(read.data.bytes).toBeInstanceOf(Uint8Array);
    expect(mac.nested.home()).toBe('/Users/<user>');
    const events = vi.fn();
    mac.watch(events);
    expect(events).toHaveBeenCalledWith({ path: '/Users/<user>/src/atlas/b.rs' });
    expect(onOs(port, 'windows')).toBe(port);
  });

  it('is the webview’s OS, or the core’s the flags name', () => {
    const areas = Object.values(MOCK_AREAS);
    expect(new MockWorld(new Set(['ref']), areas).os).toBe('windows');
    expect(new MockWorld(new Set(['ref', 'os-mac']), areas).os).toBe('macos');
    useOs('macos');
    expect(new MockWorld(new Set(['ref']), areas).os).toBe('macos');
  });
});
