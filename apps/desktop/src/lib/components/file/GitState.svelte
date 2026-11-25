<script lang="ts" module>
  import type { FolderState } from '$lib/git/api';

  /** What a file's Diff or Blame knows of its repository before git's view shows. */
  export type GitFileState =
    | { kind: 'reading' }
    /** The folder has no repository to read it from. */
    | { kind: 'folder'; folder: FolderState }
    /** The file's root is gone. */
    | { kind: 'gone' }
    | { kind: 'failed'; message: string };
</script>

<script lang="ts">
  // What stands in a file's Diff or Blame while git has no view of it, and why.
  import { EmptyState, ErrorState, LoadingState } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import RefusedFolder from '../workspace/RefusedFolder.svelte';

  interface Props {
    state: GitFileState;
    /** What is being read. */
    reading: string;
    onretry: () => void;
  }

  let { state: shown, reading, onretry }: Props = $props();
  const t = i18n.t;

  /** A spinner only for what takes a moment. */
  const WAIT_MS = 150;

  const FOLDER: Readonly<Record<FolderState['state'], MessageKey>> = {
    ok: 'file.git.none',
    none: 'file.git.none',
    missing: 'file.state.gone',
    refused: 'file.state.refused',
    notTrusted: 'file.git.notTrusted',
    bare: 'file.git.none',
    gitMissing: 'file.git.missing',
    gitTooOld: 'file.git.old',
    broken: 'file.git.broken',
  };

  let late = $state(false);
  $effect(() => {
    if (shown.kind !== 'reading') return;
    const timer = setTimeout(() => (late = true), WAIT_MS);
    return () => clearTimeout(timer);
  });

  let again = $derived([{ label: t('file.do.retry'), onclick: onretry }]);
</script>

{#if shown.kind === 'reading'}
  {#if late}<LoadingState scale="page" text={reading} />{/if}
{:else if shown.kind === 'gone'}
  <EmptyState scale="page" text={t('file.state.gone')} />
{:else if shown.kind === 'folder'}
  {@const folder = shown.folder}
  {#if folder.state === 'refused'}
    <div class="p-4"><RefusedFolder reason={folder.reason} /></div>
  {:else}
    <EmptyState
      scale="page"
      text={t(FOLDER[folder.state])}
      details={folder.state === 'broken' ? folder.detail : undefined}
      actions={folder.state === 'none' ? [] : again}
    />
  {/if}
{:else}
  <ErrorState scale="page" text={t('file.git.failed')} details={shown.message} actions={again} />
{/if}
