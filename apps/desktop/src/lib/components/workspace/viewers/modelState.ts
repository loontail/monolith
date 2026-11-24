// What the user chose for a model's tab (W5-04), by file and version, for this run: a tab that
// hides and shows again keeps its units and does not ask about a large file again. (What the
// frame draws, the frame keeps.)

import type { Unit } from '$lib/viewers/units';

const allowed = new Set<string>();
const units = new Map<string, Unit>();

export function allowLarge(key: string): void {
  allowed.add(key);
}

export function isAllowed(key: string): boolean {
  return allowed.has(key);
}

export function keepUnit(key: string, unit: Unit): void {
  units.set(key, unit);
}

export function keptUnit(key: string): Unit {
  return units.get(key) ?? 'file';
}
