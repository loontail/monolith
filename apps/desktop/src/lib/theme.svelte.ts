// How the app looks: the theme (Black or Fog), Black's palette, the text size and the code font.
// The settings store holds what the user chose;
// `applyLook` puts it on <html>, where styles/tokens.css reads it, and into `look`, which is
// what is applied now: xterm.js, CodeMirror and the viewer frames follow it.

import { untrack } from 'svelte';

export type ThemeSetting = 'dark' | 'light' | 'system'; // stored; shown as Black, Fog, System
export type Theme = 'dark' | 'light';
/** The colours Black is drawn in; Fog has one set. */
export type DarkPalette = 'zinc' | 'ember' | 'midnight' | 'dusk' | 'pine' | 'indigo' | 'contrast';
/** The colours in use: Fog's in the light theme, the chosen palette's in the dark one. */
export type Palette = DarkPalette | 'fog';
export type TextSize = 'small' | 'normal' | 'large';
export type CodeFont =
  'geistMono' | 'cascadiaMono' | 'cascadiaCode' | 'jetBrainsMono' | 'firaCode' | 'consolas';

export const THEMES: readonly ThemeSetting[] = ['dark', 'light', 'system'];
export const DARK_PALETTES: readonly DarkPalette[] = [
  'zinc',
  'ember',
  'midnight',
  'dusk',
  'pine',
  'indigo',
  'contrast',
];
/** Every set of colours: the dark palettes, then Fog. */
export const PALETTES: readonly Palette[] = [...DARK_PALETTES, 'fog'];
export const TEXT_SIZES: readonly TextSize[] = ['small', 'normal', 'large'];
export const CODE_FONTS: readonly CodeFont[] = [
  'geistMono',
  'cascadiaMono',
  'cascadiaCode',
  'jetBrainsMono',
  'firaCode',
  'consolas',
];

export const DEFAULT_THEME: ThemeSetting = 'dark';
export const DEFAULT_DARK_PALETTE: DarkPalette = 'zinc';
export const DEFAULT_TEXT_SIZE: TextSize = 'normal';
export const DEFAULT_CODE_FONT: CodeFont = 'geistMono';

/** The look the user chose. */
export interface LookSettings {
  theme: ThemeSetting;
  darkPalette: DarkPalette;
  textSize: TextSize;
  codeFont: CodeFont;
}

export function effectiveTheme(setting: ThemeSetting, prefersDark: boolean): Theme {
  if (setting === 'system') return prefersDark ? 'dark' : 'light';
  return setting;
}

/** The colours a theme is drawn in: Fog's, or the dark palette's. */
export function paletteOf({ theme, darkPalette }: { theme: Theme; darkPalette: DarkPalette }): Palette {
  return theme === 'light' ? 'fog' : darkPalette;
}

/** The family each id means; a stored value is never a family name. Geist Mono ships with the app. */
const FAMILIES: Readonly<Record<CodeFont, string>> = {
  geistMono: "'Geist Mono Variable'",
  cascadiaMono: "'Cascadia Mono'",
  cascadiaCode: "'Cascadia Code'",
  jetBrainsMono: "'JetBrains Mono'",
  firaCode: "'Fira Code'",
  consolas: 'Consolas',
};
/** What each is called. */
const FONT_NAMES: Readonly<Record<CodeFont, string>> = {
  geistMono: 'Geist Mono',
  cascadiaMono: 'Cascadia Mono',
  cascadiaCode: 'Cascadia Code',
  jetBrainsMono: 'JetBrains Mono',
  firaCode: 'Fira Code',
  consolas: 'Consolas',
};
export const codeFontName = (font: CodeFont): string => FONT_NAMES[font];

/** Where a font is missing or lacks a glyph: the app's own, then what Windows has. */
const FALLBACKS = [FAMILIES.geistMono, FAMILIES.cascadiaMono, FAMILIES.consolas, 'ui-monospace', 'monospace'];

/** The font stack of a code font. */
export function codeFamily(font: CodeFont): string {
  return [FAMILIES[font], ...FALLBACKS.filter((f) => f !== FAMILIES[font])].join(', ');
}

/** Wide and narrow letters: two different fonts hardly give this one width. */
const SAMPLE = 'mmmmWWWW0123456789iiiillll';

/** The width of the sample in a font stack, or null where there is no canvas. */
function canvasWidth(): ((family: string) => number) | null {
  const context =
    typeof document === 'undefined'
      ? null
      : document.createElement('canvas').getContext('2d', { alpha: false });
  if (!context) return null;
  return (family) => {
    context.font = `32px ${family}`;
    return context.measureText(SAMPLE).width;
  };
}

/**
 * The code fonts this computer has, in the picker's order: a missing family falls through to
 * the generic one behind it, so it measures like a serif behind `serif` and like a monospaced
 * font behind `monospace`; an installed one measures the same behind both. Geist Mono is ours.
 */
export function installedFonts(width: ((family: string) => number) | null = canvasWidth()): CodeFont[] {
  return CODE_FONTS.filter((font) => {
    if (font === 'geistMono') return true;
    if (!width) return false;
    const family = FAMILIES[font];
    return width(`${family}, serif`) === width(`${family}, monospace`);
  });
}

/** The look that is applied, for everything that cannot read a CSS variable. */
export class Look {
  theme = $state<Theme>('dark');
  darkPalette = $state<DarkPalette>(DEFAULT_DARK_PALETTE);
  textSize = $state<TextSize>('normal');
  codeFont = $state<CodeFont>('geistMono');

  /** What the page starts with: whatever is on the root element before the settings are read. */
  constructor(root: HTMLElement | null) {
    if (!root) return;
    if (root.dataset.theme === 'light') this.theme = 'light';
    this.darkPalette = DARK_PALETTES.find((p) => p === root.dataset.palette) ?? DEFAULT_DARK_PALETTE;
    this.textSize = TEXT_SIZES.find((size) => size === root.dataset.textSize) ?? 'normal';
    const family = root.style.getPropertyValue('--code-font').trim();
    this.codeFont = CODE_FONTS.find((font) => codeFamily(font) === family) ?? 'geistMono';
  }
}

export const look = new Look(typeof document === 'undefined' ? null : document.documentElement);

/**
 * The look as it is now, read without depending on it, for modules that build a view from it and
 * follow it with `onLook` (a terminal, an editor, a document's frame): the effect that builds
 * such a view must not build it anew when the look changes.
 */
export function lookNow(): Readonly<Pick<Look, 'theme' | 'darkPalette' | 'textSize' | 'codeFont'>> {
  return untrack(() => ({
    theme: look.theme,
    darkPalette: look.darkPalette,
    textSize: look.textSize,
    codeFont: look.codeFont,
  }));
}

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- listeners, not state
const listeners = new Set<() => void>();

/**
 * Runs `listener` after every change of the look, for views that live outside components (a
 * terminal, an editor's state). Returns how to stop.
 */
export function onLook(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Where the look applied last is kept for the window's start script (src-tauri/src/look.js): a page
 * that is loaded again (its process ended, a reload) starts in it, not in the look of the window's
 * start. Session storage goes with the window.
 */
export const LOOK_KEY = 'monolith.look';

/**
 * Puts the chosen look on the root element and into `look`. Reads of `look` are untracked: the
 * effect that calls this depends on the settings and the system's theme only.
 */
export function applyLook(root: HTMLElement, chosen: LookSettings, prefersDark: boolean): void {
  const { theme: setting, darkPalette, textSize, codeFont } = chosen;
  const theme = effectiveTheme(setting, prefersDark);
  root.dataset.theme = theme;
  // Read with the dark theme only, so it stays while Fog is on.
  root.dataset.palette = darkPalette;
  root.dataset.textSize = textSize;
  root.style.setProperty('--code-font', codeFamily(codeFont));
  // The ground the window started with (src-tauri/src/look.rs): from here on the stylesheet's.
  root.style.removeProperty('background-color');
  try {
    sessionStorage.setItem(LOOK_KEY, JSON.stringify({ theme: setting, darkPalette, textSize, codeFont }));
  } catch {
    // No storage: a page loaded again starts in the look of the window's start.
  }
  untrack(() => {
    if (
      look.theme === theme &&
      look.darkPalette === darkPalette &&
      look.textSize === textSize &&
      look.codeFont === codeFont
    )
      return;
    look.theme = theme;
    look.darkPalette = darkPalette;
    look.textSize = textSize;
    look.codeFont = codeFont;
    for (const listener of [...listeners]) listener();
  });
}
