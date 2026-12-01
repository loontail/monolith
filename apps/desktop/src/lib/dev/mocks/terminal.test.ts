import { afterEach, describe, expect, it } from 'vitest';
import { useOs } from '$lib/platform';
import { shellPort, useShellPort } from '$lib/terminal/shells';
import { MOCK_AREAS } from './areas';
import { terminal } from './terminal';
import { MockWorld } from './world';

const before = shellPort();
const SIZE = { cols: 80, rows: 24 };

/** The terminal mock of a fresh world, on the system the test answers as. */
function mockPort() {
  terminal.init?.(new MockWorld(new Set(), Object.values(MOCK_AREAS)));
  expect(shellPort()).not.toBe(before);
  return shellPort();
}

describe('the terminal mock', () => {
  afterEach(() => {
    useOs(null);
    useShellPort(before);
  });

  it('pretends a PC with Windows’ shells', async () => {
    const port = mockPort();
    const view = await port.detect();
    expect(view.status === 'ok' && view.data.shells.map((s) => s.kind)).toEqual([
      'pwsh',
      'windowsPowerShell',
      'cmd',
      'gitBash',
      'wsl',
    ]);
    const opened = await port.open(null, null, SIZE);
    expect(opened.status === 'ok' && opened.data.info).toMatchObject({
      kind: 'pwsh',
      cwd: 'C:\\Users\\<user>\\src\\monolith',
    });
  });

  it('pretends a Mac with zsh as the login shell, and no shell of Windows', async () => {
    useOs('macos');
    const port = mockPort();
    const view = await port.detect();
    expect(view.status).toBe('ok');
    if (view.status !== 'ok') return;
    expect(view.data.default).toBe('zsh');
    expect(view.data.shells.map((s) => s.kind)).toEqual(['zsh', 'bash', 'fish', 'pwsh']);
    expect(view.data.shells.every((s) => s.program.startsWith('/') && !s.distribution)).toBe(true);
    const opened = await port.open(null, null, SIZE);
    expect(opened.status === 'ok' && opened.data.info).toMatchObject({
      kind: 'zsh',
      cwd: '/Users/<user>/src/monolith',
    });
  });
});
