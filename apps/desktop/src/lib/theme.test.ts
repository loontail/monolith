import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyLook,
  CODE_FONTS,
  codeFamily,
  effectiveTheme,
  installedFonts,
  Look,
  look,
  lookNow,
  onLook,
  paletteOf,
  type CodeFont,
  type LookSettings,
} from './theme.svelte';

/** What applyLook touches of an element. */
function rootElement() {
  const styles = new Map<string, string>();
  return {
    dataset: {} as Record<string, string | undefined>,
    style: {
      setProperty: (name: string, value: string) => void styles.set(name, value),
      getPropertyValue: (name: string) => styles.get(name) ?? '',
      removeProperty: (name: string) => void styles.delete(name),
    },
  };
}
type FakeRoot = ReturnType<typeof rootElement>;
const as = (root: FakeRoot) => root as unknown as HTMLElement;
const NORMAL: LookSettings = {
  theme: 'dark',
  darkPalette: 'zinc',
  textSize: 'normal',
  codeFont: 'geistMono',
};

describe('the theme', () => {
  it('is the setting, or the system’s with System', () => {
    expect(effectiveTheme('dark', false)).toBe('dark');
    expect(effectiveTheme('light', true)).toBe('light');
    expect(effectiveTheme('system', true)).toBe('dark');
    expect(effectiveTheme('system', false)).toBe('light');
  });
});

describe('applyLook', () => {
  beforeEach(() => applyLook(as(rootElement()), NORMAL, true));

  it('puts theme, palette, text size and code font on the root, and tells what is applied', () => {
    const root = rootElement();
    applyLook(
      as(root),
      { theme: 'light', darkPalette: 'pine', textSize: 'large', codeFont: 'firaCode' },
      true,
    );
    expect(root.dataset).toEqual({ theme: 'light', palette: 'pine', textSize: 'large' });
    expect(root.style.getPropertyValue('--code-font')).toBe(codeFamily('firaCode'));
    expect([look.theme, look.darkPalette, look.textSize, look.codeFont]).toEqual([
      'light',
      'pine',
      'large',
      'firaCode',
    ]);
    expect(paletteOf(look)).toBe('fog');
    applyLook(as(root), { ...NORMAL, darkPalette: 'pine' }, true);
    expect(paletteOf(look)).toBe('pine');
  });

  it('takes away the ground the window started with', () => {
    const root = rootElement();
    root.style.setProperty('background-color', '#000000');
    applyLook(as(root), { ...NORMAL, theme: 'light' }, true);
    expect(root.style.getPropertyValue('background-color')).toBe('');
  });

  it('follows the system live with System', () => {
    const root = rootElement();
    applyLook(as(root), { ...NORMAL, theme: 'system' }, false);
    expect(root.dataset.theme).toBe('light');
    expect(look.theme).toBe('light');
    applyLook(as(root), { ...NORMAL, theme: 'system' }, true);
    expect(root.dataset.theme).toBe('dark');
    expect(look.theme).toBe('dark');
  });

  it('can be read as it is now, for a view that follows it by itself', () => {
    const before = lookNow();
    applyLook(
      as(rootElement()),
      { theme: 'light', darkPalette: 'ember', textSize: 'small', codeFont: 'consolas' },
      true,
    );
    expect(before).toEqual(NORMAL);
    expect(lookNow()).toEqual({
      theme: 'light',
      darkPalette: 'ember',
      textSize: 'small',
      codeFont: 'consolas',
    });
  });

  it('tells listeners once per change, and not when nothing changed', () => {
    const heard = vi.fn(() => look.theme);
    const stop = onLook(heard);
    const root = as(rootElement());
    applyLook(root, NORMAL, true);
    expect(heard).not.toHaveBeenCalled();
    applyLook(root, { ...NORMAL, theme: 'light' }, true);
    applyLook(root, { ...NORMAL, theme: 'light' }, true);
    expect(heard).toHaveBeenCalledTimes(1);
    // It runs after the change is in place.
    expect(heard.mock.results[0]?.value).toBe('light');
    applyLook(root, { ...NORMAL, theme: 'light', codeFont: 'consolas' }, true);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    applyLook(root, NORMAL, true);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe('what the page starts with', () => {
  it('is read from the root, so a start script and the app agree', () => {
    const root = rootElement();
    root.dataset.theme = 'light';
    root.dataset.palette = 'indigo';
    root.dataset.textSize = 'small';
    root.style.setProperty('--code-font', codeFamily('jetBrainsMono'));
    const start = new Look(as(root));
    expect([start.theme, start.darkPalette, start.textSize, start.codeFont]).toEqual([
      'light',
      'indigo',
      'small',
      'jetBrainsMono',
    ]);
  });

  it('is the default where the root says nothing, or something unknown', () => {
    const root = rootElement();
    root.dataset.theme = 'neon';
    root.dataset.palette = 'obsidian';
    root.dataset.textSize = 'huge';
    root.style.setProperty('--code-font', "'Comic Sans'");
    const start = new Look(as(root));
    expect([start.theme, start.darkPalette, start.textSize, start.codeFont]).toEqual([
      'dark',
      'zinc',
      'normal',
      'geistMono',
    ]);
    expect(new Look(null).theme).toBe('dark');
  });
});

describe('code fonts', () => {
  it('are fixed families with the app’s own font behind them', () => {
    for (const font of CODE_FONTS) {
      const families = codeFamily(font).split(', ');
      expect(new Set(families).size).toBe(families.length);
      expect(families).toContain("'Geist Mono Variable'");
      expect(families.at(-1)).toBe('monospace');
    }
    expect(codeFamily('geistMono')).toBe(
      "'Geist Mono Variable', 'Cascadia Mono', Consolas, ui-monospace, monospace",
    );
    expect(codeFamily('firaCode').startsWith("'Fira Code', 'Geist Mono Variable'")).toBe(true);
  });

  it('are listed when they are installed: the fallback behind them does not show', () => {
    const have: CodeFont[] = ['cascadiaMono', 'consolas'];
    const names = { cascadiaMono: "'Cascadia Mono'", consolas: 'Consolas' } as Record<string, string>;
    const width = (stack: string) => {
      const [first, generic] = stack.split(', ');
      if (have.some((font) => names[font] === first)) return 500;
      return generic === 'serif' ? 300 : 400;
    };
    expect(installedFonts(width)).toEqual(['geistMono', 'cascadiaMono', 'consolas']);
    expect(installedFonts(() => 1)).toEqual(CODE_FONTS);
    // Without a canvas only the font that ships with the app is certain.
    expect(installedFonts(null)).toEqual(['geistMono']);
  });
});

describe('text sizes', () => {
  const css = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');

  it('leave nothing under 12 px, and grow or shrink every step', () => {
    const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*--fs-caption[^{}]*)\}/g)];
    expect(blocks).toHaveLength(3);
    const sizes = blocks.map(([, , body]) =>
      Object.fromEntries(
        [...(body as string).matchAll(/--fs-([a-z]+):\s*([0-9.]+)px/g)].map(([, name, px]) => [
          name,
          Number(px),
        ]),
      ),
    );
    for (const size of sizes) {
      expect(Object.keys(size)).toHaveLength(9);
      for (const [name, px] of Object.entries(size)) expect(px, name).toBeGreaterThanOrEqual(12);
    }
    const [normal, small, large] = sizes as [
      Record<string, number>,
      Record<string, number>,
      Record<string, number>,
    ];
    for (const name of Object.keys(normal)) {
      expect(small[name], name).toBeLessThanOrEqual(normal[name] as number);
      expect(large[name], name).toBeGreaterThan(normal[name] as number);
    }
  });
});
