// The program that answers for an account (docs/design/redesign/accounts-settings.md 2.5, 2.6), from
// what the core found (`cli_status`).

import type { CliInfo } from '$lib/runtime/types';

export type ProgramState =
  | { state: 'unknown' | 'ready' | 'missing' }
  /** One was found, but none that Monolith works with. */
  | { state: 'old'; version: string; required: string };

/** Null: it was not looked for yet. */
export function programOf(info: CliInfo | null): ProgramState {
  if (info === null) return { state: 'unknown' };
  if (info.meetsGate) return { state: 'ready' };
  const version = info.candidates.find((c) => c.version !== null && !c.meetsGate)?.version ?? null;
  return version === null ? { state: 'missing' } : { state: 'old', version, required: info.gate };
}
