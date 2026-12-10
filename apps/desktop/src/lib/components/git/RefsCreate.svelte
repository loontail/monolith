<script lang="ts">
  // The one "+" beside the refs' filter (the Filters popover's, as high and round as the field): a
  // menu of what can be made here, each opening the window it has elsewhere. A branch from HEAD (the toolbar's popover), a worktree, a tag on the selected
  // commit or else on HEAD, a remote; and, where HEAD's branch is on a connected host that has a page
  // for it, that page to open a pull request from the branch. Stashes are not made by name: none.
  import { IconButton, Menu } from '$lib/components/ui';
  import { Cloud, FolderPlus, GitBranchPlus, GitPullRequest, Plus, Tag } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git, gitDialogs } from '$lib/git';
  import { openPage, openWorktree } from '$lib/git/open';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { newPullUrl } from '$lib/git/urls';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '$lib/sizes';

  let { projectId, repo }: { projectId: string; repo: RepoState } = $props();
  const t = i18n.t;

  let open = $state(false);
  let button = $state<HTMLButtonElement | null>(null);

  let head = $derived(repo.detail?.brief.head ?? null);
  /** HEAD's commit; none before the first one. */
  let at = $derived(head?.oid ?? null);
  /** Where a tag goes: the selected commit, else HEAD. */
  let tagAt = $derived(repo.selection.kind === 'commit' ? repo.selection.id : at);

  /** HEAD's branch on its upstream's remote, where that remote's host is connected and has the page. */
  let pull = $derived.by(() => {
    const upstream = repo.detail?.upstream;
    if (head?.kind !== 'branch' || !upstream || upstream.gone) return null;
    const remote = repo.detail?.remotes.find((r) => r.name === upstream.remote);
    if (!remote || remote.hostId === null || remote.hostId === undefined) return null;
    const url = newPullUrl(remote, upstream.branch);
    return url ? { remote, url } : null;
  });

  function branch() {
    if (button)
      gitUi.toggleNewBranch({
        repo,
        start: null,
        from: repo.head?.label ?? '',
        anchor: button,
        align: 'start',
      });
  }
</script>

<Menu.Root kind="action" bind:open>
  <Menu.Trigger>
    {#snippet child({ props })}
      <IconButton
        {...props}
        bind:ref={button}
        label={t('git.ref.create')}
        icon={Plus}
        size="pop"
        data-git-refs-create
      />
    {/snippet}
  </Menu.Trigger>
  <Menu.Content width={POP_WIDTH.sm} align="start" label={t('git.ref.create')}>
    <Menu.Item icon={GitBranchPlus} disabled={at === null} onselect={branch}>
      {t('git.ref.newBranch')}
    </Menu.Item>
    <Menu.Item
      icon={FolderPlus}
      disabled={at === null}
      onselect={() =>
        git.newWorktree({ projectId, repoId: repo.id, oncreated: (made) => openWorktree(projectId, made) })}
    >
      {t('git.ref.newWorktree')}
    </Menu.Item>
    <Menu.Item
      icon={Tag}
      disabled={tagAt === null}
      onselect={() => tagAt !== null && gitDialogs.open({ kind: 'tag', repo, commit: tagAt })}
    >
      {t('git.ref.newTag')}
    </Menu.Item>
    <Menu.Item icon={Cloud} onselect={() => gitDialogs.open({ kind: 'addRemote', repo })}>
      {t('git.ref.newRemote')}
    </Menu.Item>
    {#if pull}
      {@const { remote, url } = pull}
      <Menu.Divider />
      <Menu.Item
        icon={GitPullRequest}
        detail={visibleText(remote.host ?? remote.name)}
        tone="faint"
        onselect={() => openPage(projectId, remote, url)}
      >
        {t(remote.kind === 'gitlab' ? 'git.ref.newMerge' : 'git.ref.newPull')}
      </Menu.Item>
    {/if}
  </Menu.Content>
</Menu.Root>
