// The large models the user said to show (W5-04), by file and version, for this run: a tab that
// hides and shows again does not ask again.

const allowed = new Set<string>();

export function allowLarge(key: string): void {
  allowed.add(key);
}

export function isAllowed(key: string): boolean {
  return allowed.has(key);
}
