// @vitest-environment happy-dom
// The main window's start script (src-tauri/src/look.js), run as WebView2 runs it before the page:
// the look the window was built with, or the one the page applied last when it is loaded again, and
// from the page's storage only what is allowed.

import { runInThisContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOKENS } from '@monolith/design-system/palette';
import {
  applyLook,
  CODE_FONTS,
  codeFamily,
  LOOK_KEY,
  TEXT_SIZES,
  THEMES,
  type LookSettings,
} from '@monolith/design-system/theme';
import SCRIPT from '../../src-tauri/src/look.js?raw';

/** The ground of each theme, as look.rs gives them: its frame. */
const GROUNDS = { dark: TOKENS.dark.frame, light: TOKENS.light.frame };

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
const DUSK: LookSettings = { theme: 'dark', textSize: 'normal', codeFont: 'geistMono' };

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
      ground: expect.stringMatching(/^(#e3dfda|rgb\(227, 223, 218\))$/u),
    });
  });

  it('gives the dark theme Dusk’s ground', () => {
    start(DUSK);
    expect(put()).toMatchObject({
      theme: 'dark',
      ground: expect.stringMatching(/^(#2c2a27|rgb\(44, 42, 39\))$/u),
    });
    expect(root().dataset.palette).toBeUndefined();
  });

  it('starts a page loaded again in the look the page applied last', () => {
    applyLook(root(), { theme: 'light', textSize: 'small', codeFont: 'firaCode' }, true);
    root().removeAttribute('style');
    // The window was built in Dusk; Fog was chosen since.
    start(DUSK);
    expect(put()).toMatchObject({
      theme: 'light',
      textSize: 'small',
      codeFont: codeFamily('firaCode'),
    });
  });

  it('follows the system with System', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-color-scheme: dark)' }));
    start({ ...DUSK, theme: 'system' });
    expect(put().theme).toBe('dark');
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    start({ ...DUSK, theme: 'system' });
    expect(put().theme).toBe('light');
  });

  it('takes from the page’s storage only the values that are allowed', () => {
    sessionStorage.setItem(
      LOOK_KEY,
      JSON.stringify({
        theme: 'neon',
        textSize: 'large',
        codeFont: "x'); alert(1); ('",
      }),
    );
    start(DUSK);
    expect(put()).toMatchObject({
      theme: 'dark',
      textSize: 'large',
      codeFont: codeFamily('geistMono'),
    });
    for (const stored of [
      'not json',
      '"light"',
      '7',
      'null',
      '{"codeFont":"__proto__"}',
      '{"theme":["light"]}',
      '{"theme":"__proto__"}',
    ]) {
      sessionStorage.setItem(LOOK_KEY, stored);
      start({ ...DUSK, textSize: 'small' });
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
    start(DUSK);
    expect(put()).toMatchObject({ theme: 'dark', textSize: 'normal' });
  });
});
