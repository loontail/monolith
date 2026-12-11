// Git's commands in Search: each for the project in view and listed
// only while it applies there; each does what its control in the Git views does.

import { tick } from 'svelte';
import type { IconComponent } from '@monolith/design-system';
// The icons are the toolbar's and the refs', so a command looks like the control it stands for.
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Branch,
  Cloud,
  FolderDown,
  Git,
  GitCommitHorizontal,
  ListFilter,
  Pop,
  Redo2,
  RotateCw,
  Stash,
  Undo2,
} from '@monolith/design-system/icons';
import { panelContext } from '$lib/components/shell/panel';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { hasPanels } from '$lib/layout/strip';
import { layout } from '$lib/stores';
import { git, gitDialogs } from './index';
import { openRepo } from './open';
import type { RepoState } from './repo.svelte';
import { toolsOf, type Tool } from './tools';
import { gitUi } from './ui.svelte';

/** As shell's `Command` (`components/shell/commands.ts`), which lists these. */
export interface GitCommand {
  readonly id: string;
  readonly label: MessageKey;
  readonly icon: IconComponent;
  readonly words?: string;
  shown(): boolean;
  run(): void;
}

/** The repository the Git tab shows for the project in view. */
function shown(): { projectId: string; repo: RepoState } | null {
  const projectId = layout.projectId;
  const repo = projectId ? git.shown(projectId, 'tab') : null;
  return projectId && repo ? { projectId, repo } : null;
}

/**
 * The Changes window where the user is shows `repo`: inside Git the tab's checkout, beside a chat the
 * chats' one. A tab without the column (a page, the Inbox) has none.
 */
function changesHere(projectId: string, repo: RepoState): boolean {
  if (layout.beside || !hasPanels(layout.active.kind)) return false;
  if (layout.active.kind === 'git') return true;
  const { checkout, chat } = panelContext();
  return git.shown(projectId, 'panel', checkout ?? chat) === repo;
}

/** A tool of the toolbar that is on, with its repository. */
function ready(tool: Tool): RepoState | null {
  const at = shown();
  const detail = at?.repo.detail;
  if (!at || !detail) return null;
  // Publish stands in for Fetch, Pull and Push while there is no remote.
  const remotes = detail.remotes.length > 0;
  if (tool === 'publish' ? remotes : ['fetch', 'pull', 'push'].includes(tool) && !remotes) return null;
  const name = git.nameOf(at.projectId, at.repo.view);
  const state = toolsOf({ name, detail, refs: at.repo.refs, pull: gitUi.pull })?.[tool];
  return state && state.why === undefined ? at.repo : null;
}

/** Waits for an element of the Git tab that was just opened. */
async function element(selector: string): Promise<HTMLElement | null> {
  await tick();
  for (let frame = 0; frame < 30; frame++) {
    const found = [...document.querySelectorAll<HTMLElement>(selector)].find((el) => !el.closest('[inert]'));
    if (found) return found;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  return null;
}

const tool = (
  id: Tool,
  label: MessageKey,
  icon: IconComponent,
  run: (repo: RepoState) => unknown,
  words = '',
): GitCommand => ({
  id: `git-${id}`,
  label,
  icon,
  words: `git ${words}`.trim(),
  shown: () => ready(id) !== null,
  run: () => {
    const repo = ready(id);
    if (repo) void run(repo);
  },
});

export const GIT_COMMANDS: readonly GitCommand[] = [
  {
    id: 'git-commit',
    label: 'git.commit.label',
    icon: GitCommitHorizontal,
    words: 'git',
    shown: () => {
      const at = shown();
      return !!at?.repo.detail && (at.repo.groups.staged.length > 0 || at.repo.groups.changes.length > 0);
    },
    run: () => {
      const at = shown();
      if (!at) return;
      if (at.repo.canCommit) {
        void at.repo.commit();
        return;
      }
      // Without a message or anything staged: the box of the Changes window, where the user is when
      // it shows that checkout, else beside the Git tab.
      gitUi.message = at.repo.id;
      if (!changesHere(at.projectId, at.repo)) openRepo(at.projectId, at.repo);
      layout.openPanel('changes');
    },
  },
  tool('fetch', 'git.tool.fetch', RotateCw, (repo) => repo.fetch()),
  tool('pull', 'git.tool.pull', ArrowDownToLine, (repo) => repo.pull()),
  tool('push', 'git.tool.push', ArrowUpFromLine, (repo) => repo.push()),
  tool('publish', 'git.tool.publish', ArrowUpFromLine, (repo) => repo.publish(), 'remote host'),
  {
    id: 'git-check-out',
    label: 'git.command.checkOut',
    icon: Branch,
    words: 'git branches',
    shown: () => shown() !== null,
    run: () => {
      const at = shown();
      if (!at) return;
      openRepo(at.projectId, at.repo);
      gitUi.branches = at.repo.id;
    },
  },
  {
    id: 'git-refs',
    label: 'git.command.refs',
    icon: ListFilter,
    words: 'git filters branches tags stashes worktrees pull requests solo hide',
    shown: () => shown() !== null,
    run: () => {
      const at = shown();
      if (!at) return;
      openRepo(at.projectId, at.repo);
      gitUi.refs = at.repo.id;
    },
  },
  tool(
    'branch',
    'git.dialog.newBranch',
    Branch,
    async (repo) => {
      const at = shown();
      if (!at) return;
      openRepo(at.projectId, repo);
      const anchor = await element('[data-git-tab] [data-git-tool="branch"]');
      if (anchor)
        gitUi.toggleNewBranch({ repo, start: null, from: repo.head?.label ?? '', anchor, align: 'start' });
    },
    'create',
  ),
  tool('stash', 'git.tool.stash', Stash, (repo) => repo.stash()),
  tool('pop', 'git.tool.pop', Pop, (repo) => repo.pop(), 'stash'),
  tool('undo', 'git.tool.undo', Undo2, (repo) => repo.undo()),
  tool('redo', 'git.tool.redo', Redo2, (repo) => repo.redo()),
  {
    id: 'git-create-repository',
    label: 'git.state.create',
    icon: Git,
    words: 'git init',
    shown: () => layout.projectId !== null && git.project(layout.projectId).folder?.state === 'none',
    run: () => {
      if (layout.projectId) void git.createRepository(layout.projectId);
    },
  },
  {
    id: 'git-clone',
    label: 'git.command.clone',
    icon: FolderDown,
    words: 'git repository',
    shown: () => layout.projectId !== null && git.project(layout.projectId).folder?.state === 'none',
    run: () => {
      if (layout.projectId) gitDialogs.open({ kind: 'clone', projectId: layout.projectId });
    },
  },
  {
    id: 'git-add-remote',
    label: 'git.ref.addRemote',
    icon: Cloud,
    words: 'git origin',
    shown: () => !!shown()?.repo.detail,
    run: () => {
      const at = shown();
      if (at) gitDialogs.open({ kind: 'addRemote', repo: at.repo });
    },
  },
];
