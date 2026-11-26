<script lang="ts">
  // What stands in a file's Diff or Blame while git has nothing to show of it, and why: the folder
  // states of git.md 2.3, with "Create repository" where the file is in the project's own folder.
  import { EmptyState, ErrorState, LoadingState } from '$lib/components/ui';
  import { git } from '$lib/git';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { FolderState, GitError } from '$lib/git/api';
  import type { RootInfo } from '$lib/ipc/bindings';
  import type { GitFileView } from '$lib/workspace/gitFile.svelte';
  import RefusedFolder from '../workspace/RefusedFolder.svelte';

  interface Props {
    view: GitFileView<unknown>;
    /** What is being read. */
    reading: string;
    /** Words for a failure that has its own. */
    failures?: Readonly<Record<string, MessageKey>>;
    /** The tab's project, and the root its file is in: `git init` makes the project's folder one. */
    projectId: string | null;
    root: Pick<RootInfo, 'kind'> | null;
    onretry: () => void;
  }

  let { view, reading, failures = {}, projectId, root, onretry }: Props = $props();
  const t = i18n.t;

  /** A spinner only for what takes a moment. */
  const WAIT_MS = 150;

  const FOLDER: Readonly<Record<FolderState['state'], MessageKey>> = {
    ok: 'file.git.none',
    none: 'file.git.none',
    missing: 'file.state.gone',
    refused: 'file.state.refused',
    notTrusted: 'file.git.notTrusted',
    bare: 'file.git.broken',
    gitMissing: 'file.git.missing',
    gitTooOld: 'file.git.old',
    broken: 'file.git.broken',
  };

  let late = $state(false);
  $effect(() => {
    if (view.kind !== 'reading') return;
    const timer = setTimeout(() => (late = true), WAIT_MS);
    return () => clearTimeout(timer);
  });

  let again = $derived([{ label: t('file.do.retry'), onclick: onretry }]);

  // ---- Create repository ----

  let creating = $state(false);
  let refusedInit = $state.raw<GitError | null>(null);

  /** The user's click: the project's folder becomes a repository, and the file is read from it. */
  async function create(project: string): Promise<void> {
    if (creating) return;
    creating = true;
    const made = await git.createRepository(project);
    creating = false;
    refusedInit = made ? null : git.project(project).error;
    if (made) onretry();
  }

  /** Only a file of the project's own folder is in the repository `git init` makes. */
  let made = $derived(
    projectId && root?.kind === 'project'
      ? [{ label: t('file.git.create'), busy: creating, onclick: () => void create(projectId) }]
      : [],
  );
</script>

{#if view.kind === 'reading'}
  {#if late}<LoadingState scale="page" text={reading} />{/if}
{:else if view.kind === 'gone'}
  <EmptyState scale="page" text={t('file.state.gone')} />
{:else if view.kind === 'folder'}
  {@const folder = view.folder}
  {#if folder.state === 'refused'}
    <div class="p-4"><RefusedFolder reason={folder.reason} /></div>
  {:else if folder.state === 'none' || folder.state === 'ok'}
    <EmptyState scale="page" text={t('file.git.none')} details={refusedInit?.message} actions={made} />
  {:else}
    <EmptyState
      scale="page"
      text={t(FOLDER[folder.state])}
      details={folder.state === 'broken' ? folder.detail : undefined}
      actions={again}
    />
  {/if}
{:else if view.kind === 'failed'}
  {@const own = view.code ? failures[view.code] : undefined}
  {#if own}
    <EmptyState scale="page" text={t(own)} />
  {:else}
    <ErrorState scale="page" text={t('file.git.failed')} details={view.message} actions={again} />
  {/if}
{/if}
