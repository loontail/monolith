<script lang="ts">
  // "Git: <project>" until GT-2 draws it: the repository the user was sent to (or the project's
  // own) in the earlier repository view, and every state in place: looking for repositories, a
  // failure with one action, a folder that is refused, no repository. It never hides itself.
  import { Button, Spinner, Tip } from '$lib/components/ui';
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
</script>

{#snippet again()}
  <Button size="sm" variant="outline" onclick={() => void git.refresh(projectId)}>
    {t('shell.git.again')}
  </Button>
{/snippet}

{#if picked}
  <div class="flex h-full min-h-0 flex-col">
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
  </div>
{:else if found?.error}
  <div class="flex h-full flex-col items-center justify-center gap-3 p-8 text-center" role="alert">
    <p class="max-w-120 text-base text-muted select-text">
      {t('shell.git.failed', { reason: found.error.message })}
    </p>
    {@render again()}
  </div>
{:else if list?.refused}
  <div class="p-4"><RefusedFolder reason={list.refused} /></div>
{:else if list}
  <div class="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
    <p class="max-w-120 text-base text-muted">
      {list.problem ?? t('shell.git.none')}
    </p>
    {#each list.refusedRepos as entry (entry.path)}
      <RefusedFolder reason={entry.reason} repository={entry.rel || entry.path} />
    {/each}
    {@render again()}
  </div>
{:else}
  <p class="flex h-full items-center justify-center gap-2 text-base text-muted" role="status">
    <Spinner size={16} />{t('shell.git.loading')}
  </p>
{/if}
