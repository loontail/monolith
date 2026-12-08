// The parts a first click would wait for (the terminal, the editor, Git's diff, a code block's
// colours, formulas) are read ahead once the window has settled, one idle moment each, the
// likeliest first; none of them is in the start's own load (startLoad.test).

import { describe, expect, it } from 'vitest';
import source from './start.ts?raw';
import { AHEAD_AFTER_MS, readAhead } from './start';

/** An idle scheduler the test runs by hand: each wait, its delay, and what stops it. */
function idler() {
  const waits: { then: () => void; delay: number; stopped: boolean }[] = [];
  const idle = (then: () => void, delay = 0) => {
    const wait = { then, delay, stopped: false };
    waits.push(wait);
    return () => (wait.stopped = true);
  };
  const run = async () => {
    const wait = waits.at(-1);
    if (!wait || wait.stopped) return false;
    wait.then();
    // The part's promise and the step after it.
    for (let i = 0; i < 5; i++) await Promise.resolve();
    return true;
  };
  return { idle, waits, run };
}

describe('reading ahead', () => {
  it('waits for the window to settle, then reads one part per idle moment, in order', async () => {
    const read: string[] = [];
    const { idle, waits, run } = idler();
    readAhead(
      ['highlight', 'terminal', 'editor'].map((name) => () => read.push(name)),
      idle,
    );
    expect(waits.map((w) => w.delay)).toEqual([AHEAD_AFTER_MS]);
    expect(read).toEqual([]);
    await run();
    expect(read).toEqual(['highlight']);
    expect(waits.map((w) => w.delay)).toEqual([AHEAD_AFTER_MS, 0]);
    await run();
    await run();
    expect(read).toEqual(['highlight', 'terminal', 'editor']);
    expect(waits).toHaveLength(3);
  });

  it('goes on past a part that does not load, and stops when told', async () => {
    const read: string[] = [];
    const { idle, waits, run } = idler();
    const stop = readAhead(
      [
        () => Promise.reject(new Error('offline')),
        () => {
          throw new Error('broken');
        },
        () => read.push('third'),
        () => read.push('fourth'),
      ],
      idle,
    );
    await run();
    await run();
    await run();
    expect(read).toEqual(['third']);
    stop();
    expect(await run()).toBe(false);
    expect(read).toEqual(['third']);
    expect(waits.at(-1)?.stopped).toBe(true);
  });

  it('reads the heavy parts: code colours, file icons, a Settings page, the terminal, the editor, a diff, formulas', () => {
    const ahead = source.slice(
      source.indexOf('export const AHEAD:'),
      source.indexOf('];', source.indexOf('export const AHEAD:')),
    );
    for (const part of [
      "import('$lib/chat/highlight')",
      'fileIcons()',
      'entryOf(ui.settings.section).view()',
      "import('../terminal/TerminalPanel.svelte')",
      "import('../file/FileEdit.svelte')",
      'loadSyntax()',
      "import('../git/DiffView.svelte')",
      "import('$lib/katex')",
    ])
      expect(ahead).toContain(part);
    // After the start has read what it needs, the last thing it does (beside the chats' warm-up).
    expect(source).toMatch(/await sessions\.attachRunning\([^)]*\);[^}]*\sreadAhead\(\);\s*\}/u);
  });
});
