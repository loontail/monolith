// A terminal as the app opens it, for the unit tests (not used by the app): xterm.js with its own
// DOM renderer in happy-dom, which needs boxes with a size and a canvas to draw nothing on.

import { vi } from 'vitest';
import type { TerminalSource } from '$lib/runtime/ports';
import { TerminalController, type ControllerOptions } from './controller';

export interface OpenTerminal {
  view: TerminalController;
  /** Output of the program, drawn. */
  write(text: string): Promise<void>;
  /** The elements of a row on the screen that hold text. */
  row(y: number): HTMLElement[];
}

/** Opens a terminal; call it once the page's size stubs may be replaced (`vi.restoreAllMocks`). */
export function openTerminal(options: ControllerOptions = {}): OpenTerminal {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(256);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(16);
  const nothing = new Proxy({} as Record<string, unknown>, {
    get: (target, name: string) => {
      if (name in target) return target[name];
      return name === 'measureText'
        ? () => ({ width: 8, fontBoundingBoxAscent: 12, fontBoundingBoxDescent: 4 })
        : () => ({});
    },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(nothing as never);
  const source: TerminalSource = {
    attach: () => () => {},
    write: () => {},
    resize: () => {},
    close: () => {},
  } as unknown as TerminalSource;
  const view = new TerminalController(source, { onLink: () => {} }, options);
  const box = document.createElement('div');
  document.body.append(box);
  view.mount(box);
  const drawn = () => new Promise<void>((done) => setTimeout(done, 40));
  return {
    view,
    write: async (text) => {
      await new Promise<void>((done) => view.term.write(text, done));
      await drawn();
    },
    row: (y) => {
      const rows = view.host.querySelectorAll<HTMLElement>('.xterm-rows > div');
      return [...(rows[y]?.querySelectorAll<HTMLElement>('span') ?? [])].filter((e) => e.textContent?.trim());
    },
  };
}
