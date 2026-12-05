// What floats tells the overlay registry the radius it draws (the browser pane cuts its hole by it),
// and what stands inset in a rounded box takes the box's radius less its inset: one curve apart.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PANEL_RADIUS } from './menu/place';

const theme = readFileSync(new URL('../../../styles/theme.css', import.meta.url), 'utf8');
const source = (file: string) => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');

/** A radius of the theme's scale, px. */
function radius(name: string): number {
  const found = new RegExp(String.raw`--radius-${name}: (\d+)px;`).exec(theme);
  if (!found) throw new Error(`no --radius-${name}`);
  return Number(found[1]);
}

/** A number a primitive names (`const RADIUS = 14;`). */
function constant(file: string, name: string): number {
  const found = new RegExp(String.raw`const ${name} = (\d+);`).exec(source(file));
  if (!found) throw new Error(`no ${name} in ${file}`);
  return Number(found[1]);
}

describe('an overlay', () => {
  it('registers the radius it is drawn with', () => {
    // Menus and popovers: their panel, rounded-pop.
    expect(PANEL_RADIUS).toBe(radius('pop'));
    expect(source('menu/look.ts')).toMatch(/export const menuPanel =[^;]*\brounded-pop\b/u);
    // A toast.
    expect(constant('NoticeCard.svelte', 'RADIUS')).toBe(radius('pop'));
    expect(source('NoticeCard.svelte')).toMatch(/'[^']*\brounded-pop\b[^']*'/u);
    // A dialog, and the command bar over the page.
    expect(constant('Dialog.svelte', 'RADIUS')).toBe(radius('xl'));
    expect(constant('Dialog.svelte', 'RADIUS_TOP')).toBe(radius('float'));
    expect(source('Dialog.svelte')).toMatch(/'flex max-w-full flex-col rounded-xl\b/u);
    expect(source('Dialog.svelte')).toMatch(/top: '[^']*\brounded-float\b/u);
    // The Settings window, a tooltip.
    expect(constant('Window.svelte', 'RADIUS')).toBe(radius('window'));
    expect(source('Window.svelte')).toMatch(/'[^']*\brounded-window\b[^']*'/u);
    expect(constant('TipLayer.svelte', 'RADIUS')).toBe(radius('md'));
    expect(source('TipLayer.svelte')).toMatch(/'[^']*\brounded-md\b[^']*'/u);
  });
});

describe('what stands inset in a box with round corners', () => {
  it('takes its radius less the inset', () => {
    // A menu's row, 4 px into its panel (under glass, with no border: `glass:p-1`).
    expect(source('menu/look.ts')).toMatch(/menuPanel =[^;]*\bglass:p-1\b/u);
    expect(source('menu/look.ts')).toMatch(/rowBox = '[^']*\brounded-sm\b/u);
    expect(radius('sm')).toBe(radius('pop') - 4);
    // A segment, 2 px into its groove; in a settings row the groove 6 round, its segments 4.
    expect(source('Segmented.svelte')).toMatch(/'h-\[30px\] rounded-md p-0\.5'/u);
    expect(source('Segmented.svelte')).toMatch(/'h-6 rounded-sm p-0\.5'/u);
    expect(source('Segmented.svelte')).toMatch(
      /'px-\[11px\] text-label leading-5', inRow \? 'relative hit-area rounded-xs' : 'rounded-sm'/u,
    );
    expect(radius('sm')).toBe(radius('md') - 2);
    expect(radius('xs')).toBe(radius('sm') - 2);
    // The composer's plates, 8 px into its card.
    expect(source('Plate.svelte')).toMatch(/'[^']*\brounded-md\b[^']*glass-plate'/u);
    expect(radius('md')).toBe(radius('float') - 8);
    // The Settings window's page: an island of 12, 8 px in; its close button 9 px into that.
    expect(source('Window.svelte')).toMatch(/py-2 pr-2/u);
    expect(radius('lg')).toBe(radius('window') - 8);
    expect(source('Window.svelte')).toMatch(/corner="2xs"\s+class="absolute top-\[9px\] right-\[9px\]/u);
    expect(radius('2xs')).toBe(radius('lg') - 9);
    // A floating plate's buttons: 8 in its 10, 2 px in.
    expect(radius('md')).toBe(radius('pop') - 2);
  });
});
