<script lang="ts" module>
  import { git } from '$lib/git';
  import type { RepoView } from '$lib/git/api';
  import type { PanelChat } from '$lib/git/projects.svelte';

  /**
   * What the menu lists: the worktree the window follows or the tab shows first, then the project's
   * repositories, submodules among them. More than one row is a choice.
   */
  export function repoRows(projectId: string, where: 'tab' | 'panel', chat: PanelChat | null): RepoView[] {
    const current = git.view(projectId, where, chat);
    const worktree =
      where === 'panel' ? git.worktreeOf(projectId, chat) : current?.kind === 'worktree' ? current : null;
    return [...(worktree ? [worktree] : []), ...git.repositories(projectId)];
  }
</script>

<script lang="ts">
  // Choosing a repository: a menu that picks. A worktree that shows stands first, then the project's
  // repositories, each its name over its branch (or what is wrong with it). In the Git tab, where
  // the worktrees of the repository on screen are given, they stand under the repositories, the one
  // that shows among them, and New worktree… after them. Opening it reads the list again for the
  // branches, as their HEAD files say: nothing of their changes is read for it.
  import type { Snippet } from 'svelte';
  import { Menu } from '$lib/components/ui';
  import { FolderGit2, Git } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import type { WorktreeRef } from '$lib/git/api';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    projectId: string;
    where: 'tab' | 'panel';
    /** The panel's chat (`PanelContext.checkout`). */
    chat?: PanelChat | null;
    /** The worktrees of the repository on screen (its refs'): each shows in the tab. */
    worktrees?: readonly WorktreeRef[];
    /** New worktree…, after the worktrees. */
    onnewworktree?: () => void;
    offset: number;
    alignOffset: number;
    trigger: Snippet<[{ props: Record<string, unknown> }]>;
  }

  let {
    projectId,
    where,
    chat = null,
    worktrees,
    onnewworktree,
    offset,
    alignOffset,
    trigger,
  }: Props = $props();
  const t = i18n.t;

  let open = $state(false);
  let current = $derived(git.view(projectId, where, chat));
  /**
   * With the worktrees given, the repositories, and first a worktree that shows only where the
   * worktrees do not list it (their refs are not read yet).
   */
  let rows = $derived.by(() => {
    if (worktrees === undefined) return repoRows(projectId, where, chat);
    const listed = current?.kind === 'worktree' && worktrees.some((w) => w.repo === current?.id);
    return [...(current?.kind === 'worktree' && !listed ? [current] : []), ...git.repositories(projectId)];
  });
  /** Worktrees that can be shown and are not a repository listed above them (the main one). */
  let trees = $derived(
    (worktrees ?? []).filter((w) => w.repo !== null && !w.missing && !rows.some((r) => r.id === w.repo)),
  );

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
    <Menu.Picks
      value={current?.id ?? null}
      label={t('git.repository')}
      onchange={(id) => git.pick(projectId, id, where === 'panel' ? chat : null)}
    >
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
    {#if trees.length > 0}
      <Menu.Divider />
      <Menu.Label>{t('git.ref.worktrees')}</Menu.Label>
      <Menu.Picks
        value={current?.id ?? null}
        label={t('git.ref.worktrees')}
        onchange={(id) => {
          const tree = trees.find((w) => w.repo === id);
          if (tree) git.showWorktree(projectId, tree);
        }}
      >
        {#each trees as tree (tree.path)}
          <Menu.Pick
            value={tree.repo ?? ''}
            icon={FolderGit2}
            iconSize={16}
            detail={visibleText(tree.branch ?? tree.oid?.slice(0, 7) ?? '') || undefined}
            tone="faint"
          >
            {visibleText(tree.name)}
          </Menu.Pick>
        {/each}
      </Menu.Picks>
    {/if}
    {#if onnewworktree}
      <Menu.Add onselect={onnewworktree}>{t('git.ref.newWorktree')}</Menu.Add>
    {/if}
    {#if git.project(projectId).partial}
      <!-- The look through the folder stopped at its cap. -->
      <Menu.Empty text={t('git.state.partial')} />
    {/if}
  </Menu.Content>
</Menu.Root>
