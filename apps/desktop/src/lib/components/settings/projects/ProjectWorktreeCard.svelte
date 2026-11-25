<script lang="ts">
  // The card "New worktree" of a project's page (docs/design/redesign/git-profiles.md 2.5), only for a
  // project in a repository: the files a new worktree copies (`.worktreeinclude`, which the CLI's own
  // worktrees read too) and the command its first chat runs in a terminal tab. Each is changed in its
  // dialog, and only there.
  import { untrack } from 'svelte';
  import { Button, CardList, LoadingState, SettingRow } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { worktreeSetup } from '$lib/stores';
  import RowState from '../RowState.svelte';
  import CopyFilesDialog from './CopyFilesDialog.svelte';
  import RunDialog from './RunDialog.svelte';

  let { project }: { project: ProjectItem } = $props();
  const t = i18n.t;

  $effect(() => {
    const id = project.id;
    untrack(() => void worktreeSetup.load(id));
  });

  let known = $derived(worktreeSetup.of(project.id));
  let unread = $derived(worktreeSetup.failed.get(project.id));
  let editing = $state<'copy' | 'run' | null>(null);
</script>

{#snippet command()}<span class="mono">{visibleText(known?.run ?? '')}</span>{/snippet}

{#if unread !== undefined}
  <CardList label={t('settings.projects.worktree')} density="settings" data-settings-group="worktree">
    <RowState
      label={t('settings.projects.worktree.notRead')}
      row="worktree"
      failed={visibleText(unread)}
      onretry={() => void worktreeSetup.retry(project.id)}
    />
  </CardList>
{:else if known === undefined}
  <CardList label={t('settings.projects.worktree')} density="settings" data-settings-group="worktree">
    <LoadingState scale="row" data-setting-row="worktree" />
  </CardList>
{:else if known.repository}
  <CardList label={t('settings.projects.worktree')} density="settings" data-settings-group="worktree">
    <SettingRow
      label={t('settings.projects.worktree.copy')}
      detail={known.patterns.length > 0
        ? visibleText(known.patterns.join(', '))
        : t('settings.projects.worktree.nothing')}
      data-setting-row="copy-files"
    >
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('settings.projects.worktree.editCopy')}
        onclick={() => (editing = 'copy')}
      >
        {t('settings.projects.worktree.edit')}
      </Button>
    </SettingRow>
    <SettingRow
      label={t('settings.projects.worktree.run')}
      detail={known.run ? command : t('settings.projects.worktree.nothing')}
      data-setting-row="run"
    >
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('settings.projects.worktree.editRun')}
        onclick={() => (editing = 'run')}
      >
        {t('settings.projects.worktree.edit')}
      </Button>
    </SettingRow>
  </CardList>
  <CopyFilesDialog
    open={editing === 'copy'}
    projectId={project.id}
    patterns={known.patterns}
    version={known.version}
    onclose={() => (editing = null)}
  />
  <RunDialog
    open={editing === 'run'}
    projectId={project.id}
    run={known.run}
    onclose={() => (editing = null)}
  />
{/if}
