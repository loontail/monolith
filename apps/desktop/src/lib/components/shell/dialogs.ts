// The dialogs over the window (docs/design/redesign/shell.md 5.5): each is mounted once and shows
// itself when its store asks. An area adds its own with one line; AppShell only loops.

import type { Component } from 'svelte';
import AccountDialogs from '../accounts/AccountDialogs.svelte';
import ContinueDialog from '../accounts/ContinueDialog.svelte';
import HandOffDialog from '../accounts/HandOffDialog.svelte';
import LinkAccountDialog from '../accounts/LinkAccountDialog.svelte';
import SignInDialog from '../accounts/SignInDialog.svelte';
import TerminalDialog from '../accounts/TerminalDialog.svelte';
import CompactDialog from '../chat/CompactDialog.svelte';
import BranchDialog from '../chat/branch/BranchDialog.svelte';
import DeleteChatDialog from '../chat/lifecycle/DeleteChatDialog.svelte';
import TrustDialog from '../chat/TrustDialog.svelte';
import UnsavedDialog from '../file/UnsavedDialog.svelte';
import GitDialogs from '../git/dialogs/GitDialogs.svelte';
import ConnectHostDialog from '../git-profiles/ConnectHostDialog.svelte';
import LinkDialog from '../LinkDialog.svelte';
import QuitDialog from '../QuitDialog.svelte';
import RemoveProjectDialog from '../RemoveProjectDialog.svelte';
import OwnSetup from '../settings/OwnSetup.svelte';
import SettingsWindow from '../settings/SettingsWindow.svelte';
import UntitledDialog from '../workspace/UntitledDialog.svelte';
import SearchDialog from './SearchDialog.svelte';

export interface AppDialog {
  readonly id: string;
  readonly component: Component;
}

/** Later ones lie over earlier ones. */
export const APP_DIALOGS: readonly AppDialog[] = [
  { id: 'search', component: SearchDialog },
  { id: 'settings', component: SettingsWindow },
  { id: 'own-setup', component: OwnSetup },
  { id: 'remove-project', component: RemoveProjectDialog },
  { id: 'unsaved', component: UnsavedDialog },
  { id: 'untitled', component: UntitledDialog },
  { id: 'link-account', component: LinkAccountDialog },
  { id: 'sign-in', component: SignInDialog },
  { id: 'account-question', component: AccountDialogs },
  { id: 'continue-in', component: ContinueDialog },
  { id: 'hand-off', component: HandOffDialog },
  { id: 'connect-host', component: ConnectHostDialog },
  { id: 'link', component: LinkDialog },
  { id: 'quit', component: QuitDialog },
  { id: 'git', component: GitDialogs },
  { id: 'trust', component: TrustDialog },
  { id: 'delete-chat', component: DeleteChatDialog },
  { id: 'compact', component: CompactDialog },
  { id: 'branch', component: BranchDialog },
  { id: 'account-terminal', component: TerminalDialog },
];
