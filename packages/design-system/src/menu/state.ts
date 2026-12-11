// What the parts of one menu share. A `pick` menu only picks: in development a part that does
// something else throws in it. A switch picks too (one setting on or off, as Ultracode under the
// effort levels); a toggle with a check is an action menu's.

import { getContext, setContext } from 'svelte';

/** What a part is, for the rule of `kind`. */
export type MenuPart =
  | 'Label'
  | 'Picks'
  | 'Pick'
  | 'Divider'
  | 'Add'
  | 'Empty'
  | 'Loading'
  | 'Failed'
  | 'Item'
  | 'Toggle'
  | 'Switch'
  | 'Stepper'
  | 'Card'
  | 'Segments'
  | 'Sub';

const IN_PICK: readonly MenuPart[] = [
  'Label',
  'Picks',
  'Pick',
  'Divider',
  'Add',
  'Empty',
  'Loading',
  'Failed',
  'Segments',
  'Switch',
];

export interface MenuState {
  readonly kind: 'pick' | 'action';
  /** `context`: the menu of a right click, as wide in every area; its rows are a menu's. */
  readonly look: 'menu' | 'context';
  readonly open: boolean;
  close(): void;
  /** What opened it; a right click has none. */
  trigger: HTMLElement | null;
  /** It was opened by the pointer, not by a key: what is picked is focused but not lit. */
  byPointer: boolean;
  /** The label that stands before the next group: it names the group. */
  label: string | undefined;
}

const KEY = Symbol('menu');

export function setMenu(menu: MenuState): MenuState {
  return setContext(KEY, menu);
}

/** What a submenu's row and its menu share: the panel the row stands in, once it is drawn. */
export interface SubState {
  panel: HTMLElement | null;
}

const SUB = Symbol('submenu');

export function setSub(sub: SubState): SubState {
  return setContext(SUB, sub);
}

/** The submenu this part stands in. */
export function subOf(): SubState {
  const sub = getContext<SubState | undefined>(SUB);
  if (!sub) throw new Error('Menu.SubTrigger and Menu.SubContent stand in Menu.Sub.');
  return sub;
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

/** The menu that this opens, or whose panel it is. */
export function menuAround(part: 'Trigger' | 'Content'): MenuState {
  const menu = getContext<MenuState | undefined>(KEY);
  if (!menu) throw new Error(`Menu.${part} stands outside Menu.Root.`);
  return menu;
}
