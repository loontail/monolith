// The components no story covers yet, by the sidebar's group they belong to (./coverage.test.ts).
// A story that covers one takes it out of here; each group's list ends empty.

/** The sidebar's groups, in its order. */
export const GROUPS = [
  'Foundations',
  'Kit/Controls',
  'Kit/Fields',
  'Kit/Overlays',
  'Kit/Rows & lists',
  'Kit/Containers & feedback',
  'Kit/Data & identity',
  'App/Shell',
  'App/Chat',
  'App/Git',
  'App/Files & viewers',
  'App/Settings & accounts',
] as const;

export const UNCOVERED: Readonly<Record<(typeof GROUPS)[number], readonly string[]>> = {
  Foundations: [],
  'Kit/Controls': [],
  'Kit/Fields': [],
  'Kit/Overlays': [],
  'Kit/Rows & lists': [],
  'Kit/Containers & feedback': [],
  'Kit/Data & identity': [],
  'App/Shell': [],
  'App/Chat': [],
  'App/Git': [],
  'App/Files & viewers': [],
  'App/Settings & accounts': [],
};
