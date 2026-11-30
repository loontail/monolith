// The dialogs over the window: each is mounted once and shows
// itself when its store asks. An area adds its own with one line; AppShell only loops.

import type { Component } from 'svelte';
import AccountDialogs from '../accounts/AccountDialogs.svelte';
import ContinueDialog from '../accounts/ContinueDialog.svelte';
import HandOffDialog from '../accounts/HandOffDialog.svelte';
import LinkAccountDialog from '../accounts/LinkAccountDialog.svelte';
import SignInDialog from '../accounts/SignInDialog.svelte';
import CompactDialog from '../context/CompactDialog.svelte';
import ChatWorkDialog from '../chat/lifecycle/ChatWorkDialog.svelte';
import DeleteChatDialog from '../chat/lifecycle/DeleteChatDialog.svelte';
import TrustDialog from '../chat/TrustDialog.svelte';
import UnsavedDialog from '../file/UnsavedDialog.svelte';
import ArchivePasswordDialog from '../files/ArchivePasswordDialog.svelte';
import GitDialogs from '../git/dialogs/GitDialogs.svelte';
import ConnectHostDialog from '../git-profiles/ConnectHostDialog.svelte';
import NewProfileDialog from '../git-profiles/NewProfileDialog.svelte';
import LinkDialog from '../LinkDialog.svelte';
import QuitDialog from '../QuitDialog.svelte';
import NewProjectDialogs from '../projects/NewProjectDialogs.svelte';
import ProjectLookDialog from '../projects/ProjectLookDialog.svelte';
import RemoveProjectDialog from '../RemoveProjectDialog.svelte';
import OwnSetup from '../settings/OwnSetup.svelte';
import SettingsWindow from '../settings/SettingsWindow.svelte';
import SearchDialog from './SearchDialog.svelte';

export interface AppDialog {
  readonly id: string;
  readonly component: Component;
}

/** Later ones lie over earlier ones. */
export const APP_DIALOGS: readonly AppDialog[] = [
  { id: 'search', component: SearchDialog },
  { id: 'settings', component: SettingsWindow },
  { id: 'remove-project', component: RemoveProjectDialog },
  // A new folder, a clone, and a new project's card, under the icon's dialog the card opens.
  { id: 'new-project', component: NewProjectDialogs },
  { id: 'project-look', component: ProjectLookDialog },
  { id: 'unsaved', component: UnsavedDialog },
  { id: 'archive-password', component: ArchivePasswordDialog },
  { id: 'link-account', component: LinkAccountDialog },
  { id: 'sign-in', component: SignInDialog },
  { id: 'account-question', component: AccountDialogs },
  { id: 'continue-in', component: ContinueDialog },
  { id: 'hand-off', component: HandOffDialog },
  { id: 'connect-host', component: ConnectHostDialog },
  { id: 'link', component: LinkDialog },
  { id: 'quit', component: QuitDialog },
  { id: 'git', component: GitDialogs },
  // Over Settings › Git profiles and over Clone, whose profile it becomes.
  { id: 'new-git-profile', component: NewProfileDialog },
  { id: 'trust', component: TrustDialog },
  { id: 'delete-chat', component: DeleteChatDialog },
  { id: 'chat-work', component: ChatWorkDialog },
  { id: 'compact', component: CompactDialog },
  // Over the dialogs that ask for a change of the user's own setup.
  { id: 'own-setup', component: OwnSetup },
];
