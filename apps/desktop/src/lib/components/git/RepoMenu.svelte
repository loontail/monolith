<script lang="ts" module>
  import { git } from '$lib/git';
  import type { RepoView } from '$lib/git/api';
  import type { PanelChat } from '$lib/git/projects.svelte';

  /**
   * What the menu lists, the same inside Git and beside a chat: a worktree that shows there first
   * (the chat's, or one the tab shows), then the project's repositories, submodules among them. More
   * than one row is a choice.
   */
  export function repoRows(projectId: string, where: 'tab' | 'panel', chat: PanelChat | null): RepoView[] {
    const current = git.view(projectId, where, chat);
    const worktree =
      where === 'panel' ? git.worktreeOf(projectId, chat) : current?.kind === 'worktree' ? current : null;
    return [...(worktree ? [worktree] : []), ...git.repositories(projectId)];
  }
</script>

<script lang="ts">
  // Choosing a repository: a menu that picks among `repoRows`, each its name over its branch (or what
  // is wrong with it), the one that shows checked; in Git another repository is another tab. Nothing
  // else: worktrees are made and shown from Filters, the Worktrees panel and the refs' menus. Opening
  // it reads the list again for the branches, as their HEAD files say: nothing of their changes is read for it.
  import type { Snippet } from 'svelte';
  import { Menu } from '$lib/components/ui';
  import { FolderGit2, Git } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { openRepoTab } from '$lib/git/tabs';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    projectId: string;
    where: 'tab' | 'panel';
    /** The panel's chat (`PanelContext.checkout`). */
    chat?: PanelChat | null;
    offset: number;
    alignOffset: number;
    trigger: Snippet<[{ props: Record<string, unknown> }]>;
  }

  let { projectId, where, chat = null, offset, alignOffset, trigger }: Props = $props();
  const t = i18n.t;

  let open = $state(false);
  let current = $derived(git.view(projectId, where, chat));
  let rows = $derived(repoRows(projectId, where, chat));

  function onopen(next: boolean) {
    open = next;
    if (next) void git.relist(projectId);
  }

  /**
   * The branch, the tag a detached HEAD is at, or its first digits: as the repository on screen
   * says, else its HEAD and tag files.
   */
  const label = (view: RepoView): string =>
    visibleText(git.repo(view.id)?.head?.label ?? view.head ?? view.brief?.head.label ?? '');

  /**
   * In Git each repository has a tab of its own: another one opens its tab, or shows it (a worktree
   * shows in its repository's), and the panel beside a chat keeps its own; beside a chat the panel
   * shows it.
   */
  function choose(id: string): void {
    const view = rows.find((row) => row.id === id);
    if (where === 'panel') git.pick(projectId, id, chat);
    else if (view) {
      git.showInTab(projectId, id);
      openRepoTab(projectId, view);
    }
  }

  function problem(view: RepoView): string | undefined {
    const host = git.signIn(view);
    if (view.problem) return t('git.panel.unreadable');
    return host ? t('git.panel.signIn', { host }) : undefined;
  }
</script>

<Menu.Root kind="pick" bind:open={() => open, onopen}>
  <Menu.Trigger>
    {#snippet child({ props })}{@render trigger({ props })}{/snippet}
  </Menu.Trigger>
  <Menu.Content width={340} maxPicks={10} {offset} {alignOffset} label={t('git.repository')}>
    <Menu.Picks value={current?.id ?? null} label={t('git.repository')} onchange={choose}>
      {#each rows as view (view.id)}
        {@const wrong = problem(view)}
        <Menu.Pick
          value={view.id}
          icon={view.kind === 'worktree' ? FolderGit2 : Git}
          iconSize={16}
          detail={wrong ?? (label(view) || undefined)}
          tone={wrong ? 'error' : 'faint'}
        >
          {git.nameOf(projectId, view)}
        </Menu.Pick>
      {/each}
    </Menu.Picks>
    {#if git.project(projectId).partial}
      <!-- The look through the folder stopped at its cap. -->
      <Menu.Empty text={t('git.state.partial')} />
    {/if}
  </Menu.Content>
</Menu.Root>
