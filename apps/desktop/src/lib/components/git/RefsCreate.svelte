<script lang="ts">
  // The "+" of what can be made here, each opening the window it has elsewhere: a branch from HEAD
  // (the toolbar's popover, hung from the +), a worktree, a tag on the selected commit or else on
  // HEAD, a remote; and, where HEAD's branch is on a connected host that has a page for it, that page
  // to open a pull request from the branch. Stashes are not made by name: none. Beside the branch
  // menu's field (as high and round as it) a menu of them all; at the end of the Filters popover's
  // find line (`group`) a quiet button that makes what its chosen group holds, its name in its
  // tooltip, none where that group has nothing to make.
  import { IconButton, Menu } from '@monolith/design-system';
  import { Cloud, FolderPlus, GitBranchPlus, GitPullRequest, Plus, Tag } from '@monolith/design-system/icons';
  import type { GroupId } from '$lib/git/refs';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { git, gitDialogs } from '$lib/git';
  import { openPage, openWorktree } from '$lib/git/open';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { newPullUrl } from '$lib/git/urls';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';

  interface Props {
    projectId: string;
    repo: RepoState;
    /** The Filters popover's chosen group: one button that makes what it holds. */
    group?: GroupId;
  }

  let { projectId, repo, group }: Props = $props();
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
  const worktree = () =>
    git.newWorktree({ projectId, repoId: repo.id, oncreated: (made) => openWorktree(projectId, made) });

  /** What the chosen group's button makes; null: nothing, or nothing now. */
  let made = $derived.by((): { label: MessageKey; run: () => void } | null => {
    if (group === 'local') return at === null ? null : { label: 'git.ref.newBranch', run: branch };
    if (group === 'remote')
      return { label: 'git.ref.newRemote', run: () => gitDialogs.open({ kind: 'addRemote', repo }) };
    if (group === 'worktrees') return at === null ? null : { label: 'git.ref.newWorktree', run: worktree };
    if (group === 'tags') {
      const commit = tagAt;
      if (commit === null) return null;
      return { label: 'git.ref.newTag', run: () => gitDialogs.open({ kind: 'tag', repo, commit }) };
    }
    if (group === 'prs' && pull) {
      const { remote, url } = pull;
      return {
        label: remote.kind === 'gitlab' ? 'git.ref.newMerge' : 'git.ref.newPull',
        run: () => openPage(projectId, remote, url),
      };
    }
    return null;
  });
</script>

{#if group !== undefined}
  {#if made}
    <!-- Inside the find line: flat, the hover's ground under the pointer only. -->
    <IconButton
      bind:ref={button}
      label={t(made.label)}
      icon={Plus}
      size="sm"
      flat
      onclick={made.run}
      data-git-refs-create={group}
    />
  {/if}
{:else}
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
      <Menu.Item icon={FolderPlus} disabled={at === null} onselect={worktree}>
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
{/if}
