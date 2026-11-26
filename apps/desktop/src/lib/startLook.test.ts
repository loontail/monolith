// @vitest-environment happy-dom
// The main window's start script (src-tauri/src/look.js), run as WebView2 runs it before the page:
// the look the window was built with, or the one the page applied last when it is loaded again, and
// from the page's storage only what is allowed.

import { runInThisContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyLook,
  CODE_FONTS,
  codeFamily,
  LOOK_KEY,
  TEXT_SIZES,
  THEMES,
  type LookSettings,
} from './theme.svelte';
import SCRIPT from '../../src-tauri/src/look.js?raw';

const GROUNDS = { dark: '#000000', light: '#eef0f2' };

/** Runs the script as look.rs calls it (the arguments' shape is pinned there). */
function start(chosen: LookSettings): void {
  const args = {
    chosen,
    themes: THEMES,
    textSizes: TEXT_SIZES,
    fonts: Object.fromEntries(CODE_FONTS.map((font) => [font, codeFamily(font)])),
    grounds: GROUNDS,
    key: LOOK_KEY,
  };
  runInThisContext(`(${SCRIPT.trimEnd()})(${JSON.stringify(args)});`);
}

const root = () => document.documentElement;
const put = () => ({
  theme: root().dataset.theme,
  textSize: root().dataset.textSize,
  codeFont: root().style.getPropertyValue('--code-font'),
  ground: root().style.backgroundColor,
});
const BLACK: LookSettings = { theme: 'dark', textSize: 'normal', codeFont: 'geistMono' };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  delete root().dataset.theme;
  delete root().dataset.textSize;
  root().removeAttribute('style');
});

describe('the window’s start script', () => {
  it('puts the look the window was built with on the root, with its ground', () => {
    start({ theme: 'light', textSize: 'large', codeFont: 'consolas' });
    expect(put()).toEqual({
      theme: 'light',
      textSize: 'large',
      codeFont: codeFamily('consolas'),
      ground: expect.stringMatching(/^(#eef0f2|rgb\(238, 240, 242\))$/u),
    });
  });

  it('starts a page loaded again in the look the page applied last', () => {
    applyLook(root(), { theme: 'light', textSize: 'small', codeFont: 'firaCode' }, true);
    root().removeAttribute('style');
    // The window was built in Black; Fog was chosen since.
    start(BLACK);
    expect(put()).toMatchObject({ theme: 'light', textSize: 'small', codeFont: codeFamily('firaCode') });
  });

  it('follows the system with System', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-color-scheme: dark)' }));
    start({ ...BLACK, theme: 'system' });
    expect(put().theme).toBe('dark');
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    start({ ...BLACK, theme: 'system' });
    expect(put().theme).toBe('light');
  });

  it('takes from the page’s storage only the values that are allowed', () => {
    sessionStorage.setItem(
      LOOK_KEY,
      JSON.stringify({ theme: 'neon', textSize: 'large', codeFont: "x'); alert(1); ('" }),
    );
    start(BLACK);
    expect(put()).toMatchObject({ theme: 'dark', textSize: 'large', codeFont: codeFamily('geistMono') });
    for (const stored of [
      'not json',
      '"light"',
      '7',
      'null',
      '{"codeFont":"__proto__"}',
      '{"theme":["light"]}',
    ]) {
      sessionStorage.setItem(LOOK_KEY, stored);
      start({ ...BLACK, textSize: 'small' });
      expect(put(), stored).toMatchObject({
        theme: 'dark',
        textSize: 'small',
        codeFont: codeFamily('geistMono'),
      });
    }
  });

  it('starts in the window’s look where the storage cannot be read', () => {
    sessionStorage.setItem(
      LOOK_KEY,
      JSON.stringify({ theme: 'light', textSize: 'large', codeFont: 'consolas' }),
    );
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    start(BLACK);
    expect(put()).toMatchObject({ theme: 'dark', textSize: 'normal' });
  });
});
