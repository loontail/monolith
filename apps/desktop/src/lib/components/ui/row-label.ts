// The label of a settings row names the control in it: a control without a name of its own asks the
// row for one.

import { getContext, setContext } from 'svelte';

export interface RowLabel {
  /** The id of the label's element. */
  readonly labelledby: string;
  /** The id of the second line, while there is one. */
  readonly describedby: string | undefined;
}

const KEY = Symbol('row-label');

export function setRowLabel(row: RowLabel): void {
  setContext(KEY, row);
}

/** The row this control stands in. */
export function rowLabel(): RowLabel | undefined {
  return getContext<RowLabel | undefined>(KEY);
}
