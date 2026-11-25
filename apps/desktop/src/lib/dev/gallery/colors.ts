// The colours of the gallery's accounts and Git profiles.

import { AVATAR_COLORS, RING_COLORS } from '$lib/identity';

type Four = readonly [string, string, string, string, ...string[]];

/** Accounts: violet, blue, teal, slate. */
export const ACCOUNTS = AVATAR_COLORS as Four;
/** Git profiles: violet, blue, teal, magenta. */
export const RINGS = RING_COLORS as Four;
