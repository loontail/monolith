// Title-bar badge slot (W2-00b): the buttons right of the search box, before the panel
// toggle and the window controls. A WP adds its badge component and one line in the list
// (e.g. a running-work chip). Badges read the stores themselves. W2-12's policy badge moved
// to the status bar with W3-11 (components/statusbar/slots.ts).

import type { Slot } from '$lib/slots';
import RunningPopover from '../activity/RunningPopover.svelte';
import TitleBarBypassBadge from '../bypass/TitleBarBypassBadge.svelte';
import InboxButton from '../InboxButton.svelte';
import WarningsButton from '../WarningsButton.svelte';

export const TITLEBAR_BADGES: Slot = [
  // W3-03: the open chat is a bypass chat.
  { id: 'bypass', component: TitleBarBypassBadge },
  // W3-01b: every chat's background work, with Show in chat and Stop (ui-v2 2.7).
  { id: 'background', component: RunningPopover },
  { id: 'inbox', component: InboxButton },
  { id: 'warnings', component: WarningsButton },
];
