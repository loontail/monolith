<script lang="ts">
  // The card "New worktree" of a project's page, only for a
  // project in a repository: the files a new worktree copies (`.worktreeinclude`, which the CLI's own
  // worktrees read too) and the command its first chat runs in a terminal tab. Each is changed in its
  // dialog, and only there. Until the core says the project is in a repository the card takes no
  // room: a card that may not be there does not push the page down and then leave.
  import { untrack } from 'svelte';
  import { Button, CardList, CutText, SettingRow } from '@monolith/design-system';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { worktreeSetup } from '$lib/stores';
  import RowState from '../RowState.svelte';
  import CopyFilesDialog from './CopyFilesDialog.svelte';
  import RunDialog from './RunDialog.svelte';
  import { reason } from './words';

  let { project }: { project: ProjectItem } = $props();
  const t = i18n.t;

  $effect(() => {
    const id = project.id;
    untrack(() => void worktreeSetup.load(id));
  });

  let known = $derived(worktreeSetup.of(project.id));
  let unread = $derived(worktreeSetup.failed.get(project.id));
  let editing = $state<'copy' | 'run' | null>(null);
  /** Try again reads: the row stays, busy, until the answer. */
  let retrying = $state(false);

  async function retry(): Promise<void> {
    retrying = true;
    await worktreeSetup.retry(project.id);
    retrying = false;
  }
</script>

<!-- A second line each: one line, cut with its whole text on hover; the patterns in mono, as their
     dialog writes them and as the command stands under Run. -->
{#snippet copies()}
  <CutText text={visibleText(known?.patterns.join(', ') ?? '')} tip class="font-mono" />
{/snippet}
{#snippet command()}
  <CutText text={visibleText(known?.run ?? '')} tip class="font-mono" />
{/snippet}

{#if unread !== undefined}
  <CardList label={t('settings.projects.worktree')} density="settings" data-settings-group="worktree">
    <RowState
      label={t('settings.projects.worktree.notRead')}
      row="worktree"
      busy={retrying}
      failed={reason(t, unread)}
      onretry={() => void retry()}
    />
  </CardList>
{:else if known?.repository}
  <CardList label={t('settings.projects.worktree')} density="settings" data-settings-group="worktree">
    <SettingRow
      label={t('settings.projects.worktree.copy')}
      detail={known.patterns.length > 0 ? copies : t('settings.projects.worktree.nothing')}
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
