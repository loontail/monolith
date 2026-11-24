// The status bar's slots (W3-11; docs/design/attention.md): one bar for the whole window, so
// the editor's line and column, encoding and line endings (W3-14) live here too instead of a
// second bar inside file tabs. A WP adds its item component and one line in a list; items
// read the stores themselves and render nothing when they have nothing to say.
//
// - STATUSBAR_START (left): the app's health: accounts with their limits and sign-in, then
//   the running work.
// - STATUSBAR_CONTEXT (right, first): the active tab's own items (W3-14's editor: Ln/Col,
//   selection, wrap, whitespace, indentation, encoding, EOL, language). Each renders only
//   while its tab is the active one.
// - STATUSBAR_END (right, last): the policy badge and the CLI version.

import type { Slot } from '$lib/slots';
import PolicyBadge from '../policy/PolicyBadge.svelte';
import AccountsItem from './AccountsItem.svelte';
import CliItem from './CliItem.svelte';
import EditorItems from './EditorItems.svelte';
import LspItem from './LspItem.svelte';
import RunningItem from './RunningItem.svelte';

export const STATUSBAR_START: Slot = [
  { id: 'accounts', component: AccountsItem },
  { id: 'running', component: RunningItem },
];

export const STATUSBAR_CONTEXT: Slot = [
  // W4-10: the active file's language server and the problem counts.
  { id: 'lsp', component: LspItem },
  // W3-14's editor footer, while a file tab is active (lib/workspace/editor/active.svelte.ts).
  { id: 'editor', component: EditorItems },
];

export const STATUSBAR_END: Slot = [
  // W2-12's badge, moved here from the title bar (W3-11).
  { id: 'policy', component: PolicyBadge },
  { id: 'cli', component: CliItem },
];
