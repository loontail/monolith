// What the parts of one menu share. A `pick` menu only picks: in development a part that does
// something else throws in it (design-system.md 2.1 rule 1, 2.10).

import { getContext, setContext } from 'svelte';

/** What a part is, for the rule of `kind`. */
export type MenuPart =
  'Label' | 'Picks' | 'Pick' | 'Divider' | 'Add' | 'Loading' | 'Failed' | 'Item' | 'Toggle' | 'Stepper';

const IN_PICK: readonly MenuPart[] = ['Label', 'Picks', 'Pick', 'Divider', 'Add', 'Loading', 'Failed'];

export interface MenuState {
  readonly kind: 'pick' | 'action';
  /** `context`: the menu of a right click, one size for every area. */
  readonly look: 'menu' | 'context';
  close(): void;
  /** The label that stands before the next group: it names the group. */
  label: string | undefined;
}

const KEY = Symbol('menu');

export function setMenu(menu: MenuState): MenuState {
  return setContext(KEY, menu);
}

/** The menu this part stands in; throws when the part may not stand there. */
export function menuOf(part: MenuPart): MenuState {
  const menu = getContext<MenuState | undefined>(KEY);
  if (!menu) throw new Error(`Menu.${part} stands outside a menu.`);
  if (import.meta.env.DEV && menu.kind === 'pick' && !IN_PICK.includes(part)) {
    throw new Error(`A menu that picks only picks: Menu.${part} belongs into kind="action".`);
  }
  return menu;
}

/** The menu whose content this is. */
export function contentMenu(): MenuState {
  const menu = getContext<MenuState | undefined>(KEY);
  if (!menu) throw new Error('Menu.Content stands outside Menu.Root.');
  return menu;
}
