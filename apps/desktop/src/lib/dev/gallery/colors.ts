// The colours of the gallery's accounts, Git profiles and browser profiles.

import { AVATAR_COLORS, RING_COLORS } from '@monolith/design-system/identity';

type Four = readonly [string, string, string, string, ...string[]];

/** Accounts: violet, blue, teal, slate. */
export const ACCOUNTS = AVATAR_COLORS as Four;
/** Git and browser profiles: violet, blue, teal, magenta. */
export const RINGS = RING_COLORS as Four;

/** A picture for the media viewer, 480 x 300: what a screenshot in a chat would be. */
export const PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">' +
    '<rect width="480" height="300" fill="#f8f9fa"/><rect width="140" height="300" fill="#e2e6e9"/>' +
    '<rect x="172" y="36" width="260" height="14" rx="7" fill="#48515a"/>' +
    '<rect x="172" y="70" width="200" height="10" rx="5" fill="#adb6bf"/>' +
    '<rect x="172" y="96" width="232" height="10" rx="5" fill="#adb6bf"/>' +
    '<rect x="172" y="140" width="276" height="120" rx="8" fill="#ffffff" stroke="#d0d6db"/></svg>',
)}`;
