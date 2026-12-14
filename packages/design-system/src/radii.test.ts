// What floats tells the overlay registry the radius it draws (the browser pane cuts its hole by it),
// and what stands inset in a rounded box takes the box's radius less its inset: one curve apart.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PANEL_RADIUS } from './menu/place';

const theme = readFileSync(new URL('./styles/theme.css', import.meta.url), 'utf8');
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

describe('a menu, a popover and a pick list', () => {
  it('is a panel as round as an island, its rows 8 px in, so 6 round', () => {
    // Their panel, rounded-lg, registered with that radius; rows inside its 8 px (`p-inset`).
    expect(PANEL_RADIUS).toBe(radius('lg'));
    expect(source('menu/look.ts')).toMatch(/export const menuPanel =[^;]*\brounded-lg\b/u);
    expect(source('menu/look.ts')).toMatch(/menuPanel =[^;]*\bp-inset\b/u);
    expect(source('menu/look.ts')).not.toMatch(/menuPanel =[^;]*\bglass:p-/u);
    expect(source('menu/look.ts')).toMatch(/rowBox = '[^']*\brounded-sm\b/u);
    expect(radius('sm')).toBe(radius('lg') - 8);
  });
});

describe('an overlay', () => {
  it('registers the radius it is drawn with', () => {
    // A toast.
    expect(constant('NoticeCard.svelte', 'RADIUS')).toBe(radius('pop'));
    expect(source('NoticeCard.svelte')).toMatch(/'[^']*\brounded-pop\b[^']*'/u);
    // A dialog, and the command bar over the page.
    expect(constant('Dialog.svelte', 'RADIUS')).toBe(radius('lg'));
    expect(constant('Dialog.svelte', 'RADIUS_TOP')).toBe(radius('float'));
    expect(source('Dialog.svelte')).toMatch(/'flex max-w-full flex-col rounded-lg\b/u);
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
    // A segment, 2 px into its groove; in a settings row the groove 6 round, its segments 4.
    expect(source('Segmented.svelte')).toMatch(/'h-control rounded-md p-0\.5'/u);
    expect(source('Segmented.svelte')).toMatch(/'h-6 rounded-sm p-0\.5'/u);
    expect(source('Segmented.svelte')).toMatch(
      /'px-2\.5 text-label leading-font', inRow \? 'hit-area rounded-xs' : 'rounded-sm'/u,
    );
    expect(radius('sm')).toBe(radius('md') - 2);
    expect(radius('xs')).toBe(radius('sm') - 2);
    // The composer's plates, 8 px into its card.
    expect(source('Plate.svelte')).toMatch(/'[^']*\brounded-md\b[^']*glass-plate'/u);
    expect(radius('md')).toBe(radius('float') - 8);
    // The Settings window's page: an island of 14, 8 px in; its close button 10 px into that.
    expect(source('Window.svelte')).toMatch(/py-2 pr-2/u);
    expect(radius('lg')).toBe(radius('window') - 8);
    expect(source('Window.svelte')).toMatch(/corner="xs"\s+class="absolute top-2\.5 right-2\.5/u);
    expect(radius('xs')).toBe(radius('lg') - 10);
    // A floating plate's buttons: 8 in its 10, 2 px in.
    expect(radius('md')).toBe(radius('pop') - 2);
  });

  it('takes it from its place where a box holds things in its corners', () => {
    // The box says its radius, what places them their inset; they take the box's radius less it,
    // never under the scale's least (theme.css).
    expect(theme).toMatch(/--radius-nested: var\(--nested\);/u);
    expect(theme).toMatch(/@utility corner-\* \{\s*--corner: --value\(--radius-\*\);/u);
    expect(theme).toMatch(
      /@utility nested-\* \{\s*--nested: max\(var\(--radius-2xs\), calc\(var\(--corner\) - var\(--spacing\) \* --value\(number\)\)\);/u,
    );
    expect(theme).toMatch(/@utility surface-sheet \{[^}]*--corner: var\(--radius-lg\);/u);
    for (const file of ['IconButton.svelte', 'Button.svelte'])
      expect(source(file)).toMatch(/nested: 'rounded-nested'/u);
    // A pane's head: its controls 6 px into the island's corners, so 8.
    expect(source('Bar.svelte')).toMatch(/base: '[^']*\bnested-1\.5\b/u);
    expect(source('SearchField.svelte')).toMatch(/size === 'head' && 'h-control-md rounded-nested'/u);
    expect(radius('lg') - 6).toBe(radius('md'));
    // A tab's close mark 6 px into it; a row's action 4 px into it: the least, 3.
    expect(source('TabClose.svelte')).toMatch(/\brounded-nested\b/u);
    expect(source('FileRow.svelte')).toMatch(/'[^']*\brounded-sm corner-sm nested-act-in\b/u);
    expect(Math.max(radius('2xs'), radius('md') - 6, radius('sm') - 4)).toBe(radius('2xs'));
    // The side bar's pane: its rows, the switcher too, 8 px in, so 6.
    const side = readFileSync(
      new URL('../../../apps/desktop/src/lib/components/shell/SideBar.svelte', import.meta.url),
      'utf8',
    );
    expect(side).toMatch(/rounded-lg pt-inset corner-lg nested-inset"\s+data-side-pane/u);
    const project = readFileSync(
      new URL('../../../apps/desktop/src/lib/components/shell/ProjectSwitch.svelte', import.meta.url),
      'utf8',
    );
    expect(project.match(/\brounded-nested\b/gu)).toHaveLength(2);
    expect(radius('lg') - 8).toBe(radius('sm'));
    // The composer's card: Attach, Stop and Send 8 px into its 16, so 8.
    const box = readFileSync(
      new URL('../../../apps/desktop/src/lib/components/composer/PromptBox.svelte', import.meta.url),
      'utf8',
    );
    expect(box).toMatch(/rounded-float [^']*\bcorner-float\b/u);
    expect(box).toMatch(/pb-2 [^"]*\bnested-2\b[^"]*" data-composer-row/u);
    expect(radius('float') - 8).toBe(radius('md'));
  });
});
