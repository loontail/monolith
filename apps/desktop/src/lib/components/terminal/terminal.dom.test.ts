// The terminal panel's head: its tabs' names while their shells
// start, no tip on a tab, the + where no shell was found, and a row of tabs that does not fit. The
// store is tested over a fake port in lib/terminal/shells.test.ts; the terminals themselves, the
// keys and the pictures are scenes (scripts/ui/terminal.mjs).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, measureCuts, resizeCuts, settle, show } from '@monolith/design-system/dom';
import { BufferedTerminal } from '$lib/runtime/terminal';
import type { Result } from '$lib/runtime/types';
import { app, layout, ui } from '$lib/stores';
import { shellPanel } from '$lib/terminal';
import {
  shellPort,
  useShellPort,
  type ShellHandle,
  type ShellKind,
  type ShellPort,
  type ShellsView,
} from '$lib/terminal/shells';
import { chat, project } from '$lib/testing';
import TerminalPanel from './TerminalPanel.svelte';

const SHELLS: ShellsView = {
  shells: [
    { kind: 'windowsPowerShell', program: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' },
  ],
  default: 'windowsPowerShell',
};
const NONE: ShellsView = { shells: [], default: null };

/** A port whose shells never finish starting, or with `running` start at once in the asked folder. */
function port(view: ShellsView, running = false): ShellPort {
  const starting = () => new Promise<Result<ShellHandle>>(() => {});
  let n = 0;
  const open = async (kind: ShellKind | null, cwd: string | null): Promise<Result<ShellHandle>> => {
    const shellId = `sh-${++n}`;
    const io = { write: () => {}, resize: () => {}, close: () => {} };
    const info = {
      shellId,
      kind: kind ?? 'windowsPowerShell',
      cwd: cwd ?? 'C:\\Users\\u',
      cwdFallback: false,
      ended: false,
      exitCode: null,
      input: { key: 0, paste: 0, pointer: 0, reply: 0, refused: 0, resize: 0 },
    };
    return { status: 'ok', data: { info, source: new BufferedTerminal(io, shellId) } };
  };
  return {
    available: true,
    detect: vi.fn(async () => ({ status: 'ok' as const, data: view })),
    list: async () => ({ status: 'ok', data: [] }),
    open: vi.fn(running ? open : starting),
    attach: vi.fn(starting),
    start: vi.fn(starting),
  };
}

const tabs = () => all('[data-terminal-tab]');
const before = shellPort();

beforeEach(() => {
  app.projects = [project('p1', 'atlas')];
  app.sessions = [chat('c1', 'p1')];
  ui.openChat('c1', 'p1');
});
afterEach(async () => {
  await cleanup();
  for (const tab of [...shellPanel.tabs]) shellPanel.close(tab.id);
  shellPanel.detected = null;
  layout.setTerminal(false);
  useShellPort(before);
  if (layout.chatId) layout.dropChat(layout.chatId);
  app.projects = [];
  app.sessions = [];
});

async function open(view = SHELLS, running = false): Promise<ShellPort> {
  const fake = port(view, running);
  useShellPort(fake);
  show(TerminalPanel, { visible: true });
  await settle();
  return fake;
}

describe('the head', () => {
  it('names a tab by its shell and the project it was asked to start in, while it starts', async () => {
    await open();
    // The panel is named by its place ("Terminal"); its head has the tabs only.
    expect(document.querySelector('[data-terminal-panel] h2')).toBeNull();
    expect(tabs().map((tab) => tab.getAttribute('aria-label'))).toEqual(['PowerShell, atlas']);
    expect($('[data-terminal-view] [role="status"]').textContent?.trim()).toBe('Starting PowerShell…');
  });

  it('gives a tab no tip of its own', async () => {
    await open(SHELLS, true);
    expect(shellPanel.active).toMatchObject({ state: 'running', cwd: 'C:\\src\\p1' });
    const [tab] = tabs();
    expect(tab?.getAttribute('aria-label')).toBe('PowerShell, atlas');
    expect([tab?.dataset.tip, tab?.querySelector('[data-tip]')]).toEqual([undefined, null]);
  });

  it('names a tab in a tooltip only when its name is cut at rest, not when the pointer cuts it', async () => {
    // 7 px a letter: "PowerShell, atlas" is 119 px. Under the pointer the close mark takes 16 px of
    // the name's room, the tab staying as wide as its name.
    const width = 'PowerShell, atlas'.length * 7;
    let widest = Infinity;
    measureCuts((el) => {
      const rest = Math.min(width, widest);
      return el.hasAttribute('data-terminal-name') ? rest - 16 : rest;
    });
    await open(SHELLS, true);
    const name = $('[data-terminal-name]');
    expect(name.dataset.cut).toBe('end');
    expect(name.dataset.tip).toBeUndefined();
    // The tab at its widest: the name is cut at rest too, and its whole name is said.
    widest = 100;
    await resizeCuts((el) => (el.hasAttribute('data-terminal-name') ? widest - 16 : widest));
    expect($('[data-terminal-name]').dataset.tip).toBe('PowerShell, atlas');
  });

  it('says why + starts nothing where no shell was found', async () => {
    const fake = await open(NONE);
    expect($('[data-terminal-panel]').textContent).toContain('No shell was found');
    const plus = $('[data-terminal-new]');
    expect([plus.getAttribute('aria-disabled'), plus.dataset.tip]).toEqual(['true', 'No shell was found']);
    await click(plus);
    expect(fake.detect).toHaveBeenCalledTimes(1);
    expect(fake.open).not.toHaveBeenCalled();
    // Found one since: + starts it.
    shellPanel.detected = SHELLS;
    await settle();
    expect($('[data-terminal-new]').hasAttribute('data-why')).toBe(false);
  });
});

describe('a row of tabs that does not fit', () => {
  it('moves with the wheel and a sideways swipe, and fades an edge with tabs beyond it', async () => {
    await open();
    for (let i = 0; i < 3; i++) void shellPanel.newTerminal();
    await settle();
    expect(tabs()).toHaveLength(4);
    const row = $('[data-terminal-tabs]');
    Object.defineProperty(row, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(row, 'scrollWidth', { value: 900, configurable: true });
    // happy-dom lays nothing out, so it would keep the row unscrolled.
    let scrolled = 0;
    Object.defineProperty(row, 'scrollLeft', {
      get: () => scrolled,
      set: (value: number) => (scrolled = value),
      configurable: true,
    });
    const fades = async () => {
      row.dispatchEvent(new Event('scroll'));
      await settle();
      return (['l', 'r'] as const).filter((edge) =>
        [...row.classList].some((name) => name.startsWith(`mask-${edge}-from-`)),
      );
    };
    const wheel = (deltaX: number, deltaY: number) => {
      row.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY, bubbles: true }));
      return scrolled;
    };
    expect(await fades()).toEqual(['r']);
    expect(wheel(0, 120)).toBe(120);
    expect(await fades()).toEqual(['l', 'r']);
    expect(wheel(480, -20)).toBe(600);
    expect(await fades()).toEqual(['l']);
    expect(wheel(-100, 0)).toBe(500);
  });
});
