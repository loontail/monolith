// Pure helpers of the worktree-chat UI (W2-11; docs/design/worktrees.md): which base a new
// worktree starts from, when Create and Remove may be clicked, and the order the removal
// checks show in. No IO; the store and the dialogs use them.

import type { PortRange, RemovalCheck, RemovalItem, WorktreePlan } from '$lib/runtime/types';

/** The base a new worktree starts from: the user's pick while the plan offers it, else the
 * plan's default (the project folder's branch). */
export function baseOf(plan: WorktreePlan | null, picked: string | null): string | null {
  if (!plan) return picked;
  if (picked && plan.bases.some((b) => b.name === picked)) return picked;
  return plan.defaultBase ?? plan.bases[0]?.name ?? null;
}

/**
 * Create may be clicked: a plan with no problem, the project folder trusted (git runs the
 * repository's hooks, C10), a base, and nothing in flight.
 */
export function canCreate(plan: WorktreePlan | null, base: string | null, busy: boolean): boolean {
  return !!plan && plan.problem === null && plan.trusted && !!base && plan.name !== '' && !busy;
}

/**
 * Remove may be clicked (BG-56): the checks ran, none blocks, and the user ticked every
 * check that could not run.
 */
export function canRemove(check: RemovalCheck | null, confirmed: readonly string[], busy = false): boolean {
  if (!check || busy || !check.canRemove) return false;
  if (check.checks.some((c) => c.state === 'blocks')) return false;
  return check.needsConfirm.every((id) => confirmed.includes(id));
}

const ORDER: Record<RemovalItem['state'], number> = { blocks: 0, unknown: 1, warns: 2, ok: 3 };

/** The checks as the dialog lists them: what blocks first, then what to confirm, then
 * warnings, then what passed; the core's order within each. */
export function orderedChecks(checks: readonly RemovalItem[]): RemovalItem[] {
  return checks
    .map((c, i) => ({ c, i }))
    .sort((a, b) => ORDER[a.c.state] - ORDER[b.c.state] || a.i - b.i)
    .map(({ c }) => c);
}

/** Ticks or unticks a check the user confirmed; ids the check does not ask for are dropped. */
export function toggled(confirmed: readonly string[], id: string, asked: readonly string[]): string[] {
  const next = confirmed.includes(id) ? confirmed.filter((c) => c !== id) : [...confirmed, id];
  return next.filter((c) => asked.includes(c));
}

/** A port range as text (`41000–41009`), or null. */
export function portsText(ports: PortRange | null | undefined): string | null {
  if (!ports || ports.count < 1) return null;
  const end = ports.start + ports.count - 1;
  return ports.count === 1 ? `${ports.start}` : `${ports.start}–${end}`;
}

/** The last segment of a branch for narrow places (`monolith/cedar-3f2` → `cedar-3f2`). */
export function shortBranch(branch: string): string {
  const i = branch.lastIndexOf('/');
  return i >= 0 && i < branch.length - 1 ? branch.slice(i + 1) : branch;
}
