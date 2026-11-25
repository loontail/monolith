// Settings › Editor and terminal: its panels, in order (a slot, W2-00b). W4-12 owns the section
// shell and the servers panel; W4-10 adds its per-language panel (enable, format on save,
// which server) with one line here.

import type { Slot } from '$lib/slots';
import FeaturesPanel from './FeaturesPanel.svelte';
import ServersPanel from './ServersPanel.svelte';

export const LANGUAGE_PANELS: Slot = [
  { id: 'servers', component: ServersPanel },
  // W4-10: per language, on or off, format on save, which server.
  { id: 'features', component: FeaturesPanel },
];
