// What a control stands in: the settings row whose label names it, a button that nothing else may
// be pressed in, a menu or popover that closes when a dialog opens. A layer starts anew, because
// what it holds stands in nothing of the page under it.

import { getContext, setContext } from 'svelte';

export interface RowLabel {
  /** The id of the label's element. */
  readonly labelledby: string;
  /** The id of the second line, while there is one. */
  readonly describedby: string | undefined;
}

interface Around {
  readonly row?: RowLabel;
  /** The buttons are a dialog's foot: Cancel and its action. */
  readonly foot?: true;
  /** A button; kept in development only. */
  readonly button?: true;
  /** A menu or popover; kept in development only. */
  readonly floating?: true;
  /** A field or a row: what is pressed in it is flat, its veils only, never a plate under glass. */
  readonly flat?: true;
  /** Whether the labelled groups of rows of the panel's body here are sections, now. */
  readonly sections?: () => boolean;
}

const KEY = Symbol('around');
const DEV = import.meta.env.DEV;

const around = (): Around => getContext<Around | undefined>(KEY) ?? {};

/** The label of a settings row names the control in it that has no name of its own. */
export function setRowLabel(row: RowLabel): void {
  setContext<Around>(KEY, { ...around(), row });
}

/** The row this control stands in. */
export function rowLabel(): RowLabel | undefined {
  return around().row;
}

/**
 * This control stands in a settings row: 24 high, so the last at its end stands as far from the
 * card's edge as from the row's top and foot, 8 (`SettingRow`), as far in as the card is round.
 */
export function inSettingRow(): boolean {
  const here = around();
  return here.row !== undefined && here.flat !== true;
}

const LAYER = Symbol('layer');

/**
 * Where the menus and popovers inside are drawn while `get` gives an element: a player in full
 * screen, which shows nothing outside it. Else they are drawn at the end of the page.
 */
export function setLayerRoot(get: () => Element | null): void {
  setContext(LAYER, get);
}

/** Where a menu or popover here is drawn: what `layerPlace()` gives, at the time it is drawn. */
export function layerPlace(): () => Element | string {
  const get = getContext<(() => Element | null) | undefined>(LAYER);
  return () => get?.() ?? 'body';
}

/** Here something nearer names the control: the label of a `Field`. */
export function noRowLabel(): void {
  setContext<Around>(KEY, { ...around(), row: undefined });
}

/** The buttons in here are a dialog's: Cancel and its action. */
export function setDialogFoot(): void {
  setContext<Around>(KEY, { ...around(), foot: true });
}

/** This button stands in a dialog's foot. */
export function dialogFoot(): boolean {
  return around().foot === true;
}

/** What is pressed or typed in stands in no button: one press would use both. Throws in development. */
export function notInButton(what: string): void {
  if (DEV && around().button) {
    throw new Error(`${what} stands in a button or a row with onclick: one press would use both.`);
  }
}

/** This is a field or a row: an icon button in it is flat. */
export function setFlat(): void {
  setContext<Around>(KEY, { ...around(), flat: true });
}

/** This control stands in a field or a row. */
export function flatHere(): boolean {
  return around().flat === true;
}

/**
 * This is a panel's body whose labelled groups of rows are sections while `on` says so (`PanelBody`
 * `sections`: a body that shows one page and then another); `false`: a section, in which nothing is a
 * section again.
 */
export function setSections(on: boolean | (() => boolean) = true): void {
  setContext<Around>(KEY, { ...around(), sections: typeof on === 'function' ? on : () => on });
}

/** A labelled group of rows made here now is a section (`CardList`). */
export function sectioned(): boolean {
  return around().sections?.() === true;
}

/** This is a button. */
export function setButton(): void {
  notInButton('A button');
  if (DEV) setContext<Around>(KEY, { ...around(), button: true });
}

/** This is the panel of a menu or popover. */
export function setFloating(): void {
  setContext<Around>(KEY, DEV ? { floating: true } : {});
}

/**
 * This is a dialog or the window. Menus and popovers close when it opens, so one that stands in
 * them would go with them: it stands beside. Throws in development.
 */
export function setModal(): void {
  if (DEV && around().floating) {
    throw new Error('A dialog stands beside the menu or popover that opens it, not in it.');
  }
  setContext<Around>(KEY, {});
}
