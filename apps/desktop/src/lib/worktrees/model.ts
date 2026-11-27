// Pure helpers of the worktree-chat UI (W2-11; docs/design/worktrees.md): which base a new
// worktree starts from and where it goes, when Remove may be clicked, and the order the removal
// checks show in. No IO; the store and the dialogs use them.

import type { RemovalCheck, RemovalItem, WorktreePlan } from '$lib/runtime/types';

/** The base a new worktree starts from: the user's pick while the plan offers it, else the
 * plan's default (the project folder's branch). */
export function baseOf(plan: WorktreePlan | null, picked: string | null): string | null {
  if (!plan) return picked;
  if (picked && plan.bases.some((b) => b.name === picked)) return picked;
  return plan.defaultBase ?? plan.bases[0]?.name ?? null;
}

/** What the dialog of a new worktree holds: a new branch with its base, or an existing one. */
export interface WorktreeChoice {
  mode: 'new' | 'existing';
  name: string;
  base: string | null;
  existing: string | null;
}

/** A request's first plan: its name, and the base the request asked for or the plan's default. */
export function firstChoice(plan: WorktreePlan, start: string | null): WorktreeChoice {
  return { mode: 'new', name: plan.branch, base: start ?? baseOf(plan, null), existing: null };
}

/**
 * The same request's plan read again (after the trust gate, or a refused Create; each plan names a new
 * branch): what the user chose stays while the plan offers it. A name nobody typed, `was` the last
 * plan's, is the new plan's.
 */
export function keptChoice(
  choice: WorktreeChoice,
  was: string,
  plan: WorktreePlan,
  start: string | null,
): WorktreeChoice {
  const offered = plan.bases.map((b) => b.name);
  const { base, existing } = choice;
  return {
    mode: choice.mode,
    name: choice.name === was ? plan.branch : choice.name,
    base: base !== null && base !== start && !offered.includes(base) ? baseOf(plan, null) : base,
    existing: existing !== null && !offered.includes(existing) ? null : existing,
  };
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

/** Two runs of the checks found the same: what one showed is what the other would ask. */
export function sameRemoval(a: RemovalCheck, b: RemovalCheck): boolean {
  const key = (c: RemovalCheck) =>
    JSON.stringify([
      c.canRemove,
      [...c.needsConfirm].sort(),
      c.checks.map((i) => [i.id, i.state, i.count, i.items]).sort(),
    ]);
  return key(a) === key(b);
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

/** The last segment of a branch for narrow places (`monolith/cedar-3f2` → `cedar-3f2`). */
export function shortBranch(branch: string): string {
  const i = branch.lastIndexOf('/');
  return i >= 0 && i < branch.length - 1 ? branch.slice(i + 1) : branch;
}

/**
 * The folder of a worktree on `branch`: the plan's, with the last part called after it
 * (`crates/monolith-git/src/location.rs` `slug`).
 */
export function folderFor(plan: Pick<WorktreePlan, 'path' | 'branch'>, branch: string): string {
  if (branch === plan.branch || branch === '') return plan.path;
  const name = branch
    .replace(/^monolith\//u, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-/u, '')
    .slice(0, 40)
    .replace(/-+$/u, '');
  return `${plan.path.replace(/[^\\/]+$/u, '')}${name || 'worktree'}`;
}
