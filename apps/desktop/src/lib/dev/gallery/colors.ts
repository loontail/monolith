// The colours of the gallery's accounts, Git profiles and browser profiles.

import { ACCOUNT_COLORS, RING_COLORS } from '$lib/identity';

type Four = readonly [string, string, string, string, ...string[]];

/** Accounts: violet, blue, teal, slate. */
export const ACCOUNTS = ACCOUNT_COLORS as Four;
/** Git and browser profiles: violet, blue, teal, magenta. */
export const RINGS = RING_COLORS as Four;
