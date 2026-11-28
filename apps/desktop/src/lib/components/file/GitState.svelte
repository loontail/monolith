<script lang="ts" module>
  import type { FolderState } from '$lib/git/api';
  import type { MessageKey } from '$lib/i18n/index.svelte';

  /** What a file's Diff or History knows of its repository before git's view shows. */
  export type GitFileState =
    | { kind: 'reading' }
    /** The folder has no repository to read it from. */
    | { kind: 'folder'; folder: FolderState }
    /** The file's root is gone. */
    | { kind: 'gone' }
    | { kind: 'failed'; message: string };

  /** What a folder without a repository to read says. */
  export const FOLDER_TEXT: Readonly<Record<FolderState['state'], MessageKey>> = {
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
</script>

<script lang="ts">
  // What stands in a file's Diff or History while git has no view of it, and why: the folder
  // states, with "Create repository" where the file is in the project's own folder.
  import { EmptyState, ErrorState, LoadingState } from '$lib/components/ui';
  import { git } from '$lib/git';
  import type { GitError } from '$lib/git/api';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { RootInfo } from '$lib/ipc/bindings';
  import RefusedFolder from '../files/RefusedFolder.svelte';

  interface Props {
    state: GitFileState;
    /** What is being read. */
    reading: string;
    /** The tab's project, and the root its file is in: `git init` makes the project's folder one. */
    projectId: string | null;
    root: Pick<RootInfo, 'kind'> | null;
    onretry: () => void;
  }

  let { state: shown, reading, projectId, root, onretry }: Props = $props();
  const t = i18n.t;

  /** A spinner only for what takes a moment. */
  const WAIT_MS = 150;

  let late = $state(false);
  $effect(() => {
    if (shown.kind !== 'reading') return;
    const timer = setTimeout(() => (late = true), WAIT_MS);
    return () => clearTimeout(timer);
  });

  let again = $derived([{ label: t('file.do.retry'), onclick: onretry }]);

  // ---- Create repository ----

  let creating = $state(false);
  let refusedInit = $state.raw<GitError | null>(null);

  /** The user's click: the project's folder becomes a repository, and the file is looked up in it. */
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

{#if shown.kind === 'reading'}
  {#if late}<LoadingState scale="page" text={reading} />{/if}
{:else if shown.kind === 'gone'}
  <EmptyState scale="page" text={t('file.state.gone')} />
{:else if shown.kind === 'folder'}
  {@const folder = shown.folder}
  {#if folder.state === 'refused'}
    <div class="p-4"><RefusedFolder reason={folder.reason} /></div>
  {:else if folder.state === 'none' || folder.state === 'ok'}
    <EmptyState scale="page" text={t('file.git.none')} details={refusedInit?.message} actions={made} />
  {:else}
    <EmptyState
      scale="page"
      text={t(FOLDER_TEXT[folder.state])}
      details={folder.state === 'broken' ? folder.detail : undefined}
      actions={again}
    />
  {/if}
{:else}
  <ErrorState scale="page" text={t('file.git.failed')} details={shown.message} actions={again} />
{/if}
