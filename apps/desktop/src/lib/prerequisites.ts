// The home screen shows one missing prerequisite at a time (docs/design/ui-v2.md 2.4).

export type Prerequisite = 'account' | 'project';

/**
 * The next missing step. Only accounts that were not removed count (profiles.md T4): with
 * only removed ones left, "Add an account" shows. A signed-out account still counts; it
 * signs in again instead.
 */
export function nextPrerequisite(
  accounts: readonly { readonly removed: boolean }[],
  projects: number,
): Prerequisite | null {
  if (!accounts.some((a) => !a.removed)) return 'account';
  if (projects === 0) return 'project';
  return null;
}
