// What bits-ui's groups (radios, tabs, menus that pick) are told their value is. To them an empty
// string says that nothing is chosen, and then their arrows only move the focus. So every value
// stands behind a sign, and nothing chosen is a value no item has.

const NOTHING = '-';

export const toKey = (value: string | null | undefined): string =>
  value === null || value === undefined ? NOTHING : `=${value}`;

export const fromKey = <V extends string>(key: string): V => key.slice(1) as V;
