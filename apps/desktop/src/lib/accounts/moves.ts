// Where a continue of a chat starts (docs/design/redesign/accounts-settings.md 6.6.3 step 5): from
// the account its pending move came from, which the continue takes back first, while no message
// followed that move and the account is still there; else from the chat's own account. The core
// decides the same (`start_of`, and its preview's `from`); the menu and the dialog name that
// account before the preview is in.

import type { MoveState } from '$lib/ipc/bindings';
import type { ProfileId } from '$lib/runtime/types';

/** What a move on a chat's row says here. */
export interface MoveLike {
  from: ProfileId;
  state: MoveState;
}

/** What a chat's row says of its account and its moves. */
export interface MovedRow<M extends MoveLike> {
  profileId: ProfileId;
  moves?: readonly M[] | undefined;
}

/**
 * The chat's last move while it can be taken back: pending, no message followed it (`answered`:
 * the conversation shows one after it), and the account it came from is still there.
 */
export function pendingMove<M extends MoveLike>(
  row: MovedRow<M>,
  there: (id: ProfileId) => boolean,
  answered = false,
): M | null {
  const last = row.moves?.at(-1);
  return last?.state === 'pending' && !answered && there(last.from) ? last : null;
}

/** The account a continue of the chat starts from. */
export function continueSource<M extends MoveLike>(
  row: MovedRow<M>,
  there: (id: ProfileId) => boolean,
  answered = false,
): ProfileId {
  return pendingMove(row, there, answered)?.from ?? row.profileId;
}
