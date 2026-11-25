<script lang="ts">
  // "Git: <project>" until GT-2 draws it: the repository the user was sent to (or the project's
  // own) in the earlier repository view, and every state in place: looking for repositories, a
  // failure with one action, a folder that is refused, no repository. It never hides itself.
  import { Button, EmptyState, ErrorState, LoadingState, Tip } from '$lib/components/ui';
  import { FolderGit2 } from '$lib/components/ui/icons';
  import { git } from '$lib/git';
  import { orderRepos } from '$lib/git/model';
  import { pickedRepo, pickRepo, repoTarget } from '$lib/git/open';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';
  import RepoTab from '../../git/RepoTab.svelte';
  import RefusedFolder from '../../workspace/RefusedFolder.svelte';
  import type { TabViewProps } from '../registry';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  let projectId = $derived(tab.projectId ?? '');
  $effect(() => {
    if (visible && projectId) void git.ensure(projectId);
  });
  $effect(() => {
    if (visible && projectId) return git.attach(projectId);
  });

  let found = $derived(git.state(projectId));
  let list = $derived(found?.list ?? null);
  let folder = $derived(app.projects.find((p) => p.id === projectId)?.path ?? null);
  let repos = $derived.by(() => {
    const order = orderRepos(list?.repos ?? [], folder);
    return [...order.open, ...order.clean].map((entry) => entry.repo);
  });
  let picked = $derived(
    (list?.repos ?? []).find((r) => r.path === pickedRepo(projectId)) ?? repos[0] ?? null,
  );
  let again = $derived([{ label: t('shell.git.again'), onclick: () => void git.refresh(projectId) }]);
</script>

<div class="flex h-full min-h-0 flex-col border-t border-line surface-ground">
  {#if picked}
    {#if repos.length > 1}
      <div
        class="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-2"
        role="group"
        aria-label={t('shell.git.repositories')}
        data-git-pick
      >
        {#each repos as repo (repo.id)}
          <Tip text={repo.path}>
            {#snippet children({ props })}
              <Button
                {...props}
                size="sm"
                variant="ghost"
                icon={FolderGit2}
                pressed={repo.path === picked.path}
                onclick={() => pickRepo(projectId, repo.path)}
              >
                {repo.name}
              </Button>
            {/snippet}
          </Tip>
        {/each}
      </div>
    {/if}
    <div class="min-h-0 flex-1">
      {#key picked.path}
        <RepoTab tab={{ ...tab, target: repoTarget(projectId, picked) }} {visible} />
      {/key}
    </div>
  {:else if found?.error}
    <!-- The sentence; what the core or Git said is its detail, unfolded on request. -->
    <ErrorState scale="page" text={t('shell.git.failed')} details={found.error.message} actions={again} />
  {:else if list?.refused}
    <div class="p-4"><RefusedFolder reason={list.refused} /></div>
  {:else if list}
    <EmptyState scale="page" text={list.problem ?? t('shell.git.none')} actions={again} />
    {#if list.refusedRepos.length > 0}
      <div class="shrink-0 p-4">
        {#each list.refusedRepos as entry (entry.path)}
          <RefusedFolder reason={entry.reason} repository={entry.rel || entry.path} />
        {/each}
      </div>
    {/if}
  {:else}
    <LoadingState scale="page" text={t('shell.git.loading')} />
  {/if}
</div>
