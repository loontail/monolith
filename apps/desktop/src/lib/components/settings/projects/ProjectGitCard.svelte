<script lang="ts">
  // The card "Git profile" of a project's page: who commits
  // in its repository, or in each of them where it holds several (nested ones and submodules too;
  // worktrees share their repository's settings and are not listed). A pick is written into the
  // repository's own settings by the core, as at the commit button; it shows at once and goes back
  // with the reason when it could not be written.
  import { untrack } from 'svelte';
  import { Button, CardList, EmptyState, LoadingState, SettingRow } from '@monolith/design-system';
  import { Git } from '@monolith/design-system/icons';
  import ProfileSelect from '$lib/components/git-profiles/ProfileSelect.svelte';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { gitProfiles, projectRepos } from '$lib/git-profiles';
  import type { ListedRepo } from '$lib/git-profiles/projects.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import RowState from '../RowState.svelte';
  import { ROW_STATE } from '../states';
  import { reason, refusal } from './words';

  let { project }: { project: ProjectItem } = $props();
  const t = i18n.t;

  void gitProfiles.ensure();
  $effect(() => {
    const id = project.id;
    untrack(() => void projectRepos.load(id));
  });

  let known = $derived(projectRepos.of(project.id));
  let repos = $derived(known.state === 'ready' ? known.repos : []);
  /** Names two repositories share: their rows say where each is. */
  let shared = $derived(repos.map((repo) => repo.name).filter((name, i, all) => all.indexOf(name) !== i));

  /** The row's second line: why git cannot read it, why the last pick was not written, or where it is. */
  function detailOf(repo: ListedRepo, single: boolean): { detail?: string; detailTone?: 'error' } {
    if (repo.error) return { detail: reason(t, repo.error), detailTone: 'error' };
    const failed = gitProfiles.pickFailed.get(repo.id);
    if (failed)
      return {
        detail: t('gitProfiles.picker.failed', { message: refusal(t, failed.error) }),
        detailTone: 'error',
      };
    if (!single && shared.includes(repo.name)) return { detail: visibleText(repo.rel.replaceAll('/', '\\')) };
    return {};
  }
</script>

{#snippet controls(repo: ListedRepo)}
  {#if gitProfiles.pickFailed.has(repo.id)}
    <Button variant="ghost" size="sm" onclick={() => void gitProfiles.again(repo)}>{t('ui.tryAgain')}</Button>
  {/if}
  <ProfileSelect {repo} name={repo.name} disabled={repo.error !== null} />
{/snippet}

<CardList label={t('settings.projects.git')} density="settings" data-settings-group="git-profile">
  {#if known.state === 'loading'}
    <LoadingState scale="row" class={ROW_STATE} data-setting-row="git-profile" />
  {:else if known.state === 'failed'}
    <RowState
      label={t('settings.projects.git.repositories')}
      row="git-profile"
      failed={reason(t, known.error)}
      onretry={() => void projectRepos.retry(project.id)}
    />
  {:else if repos.length === 0}
    <EmptyState
      scale="row"
      class={ROW_STATE}
      text={t('settings.projects.git.none')}
      data-setting-row="git-profile"
    />
  {:else if repos.length === 1 && repos[0]}
    {@const repo = repos[0]}
    <SettingRow
      label={t('settings.projects.git.commits')}
      {...detailOf(repo, true)}
      data-setting-row="git-profile"
      data-project-repo={repo.id}
    >
      {@render controls(repo)}
    </SettingRow>
  {:else}
    {#each repos as repo (repo.id)}
      <SettingRow
        label={visibleText(repo.name)}
        {...detailOf(repo, false)}
        data-setting-row="git-profile"
        data-project-repo={repo.id}
      >
        {#snippet leading()}<Git size={16} class="text-muted" />{/snippet}
        {@render controls(repo)}
      </SettingRow>
    {/each}
  {/if}
</CardList>
