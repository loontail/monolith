// The status bar's slots (W3-11; docs/design/attention.md): one bar for the whole window, so
// the editor's line and column, encoding and line endings (W3-14) live here too instead of a
// second bar inside file tabs. A WP adds its item component and one line in a list; items
// read the stores themselves and render nothing when they have nothing to say.
//
// - STATUSBAR_START (left): the app's health: accounts with their limits and sign-in, then
//   the running work.
// - STATUSBAR_CONTEXT (right, first): the active tab's own items (W3-14's editor: Ln/Col,
//   selection, language, encoding, EOL, indentation). Each renders only while its tab kind
//   is the active one (`layout.active.kind`).
// - STATUSBAR_END (right, last): the policy badge and the CLI version.

import type { Slot } from '$lib/slots';
import PolicyBadge from '../policy/PolicyBadge.svelte';
import AccountsItem from './AccountsItem.svelte';
import CliItem from './CliItem.svelte';
import RunningItem from './RunningItem.svelte';

export const STATUSBAR_START: Slot = [
  { id: 'accounts', component: AccountsItem },
  { id: 'running', component: RunningItem },
];

export const STATUSBAR_CONTEXT: Slot = [];

export const STATUSBAR_END: Slot = [
  // W2-12's badge, moved here from the title bar (W3-11).
  { id: 'policy', component: PolicyBadge },
  { id: 'cli', component: CliItem },
];
