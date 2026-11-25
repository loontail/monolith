<script lang="ts">
  // What stands in a file's Diff or Blame while git has nothing to show of it, and why.
  import { EmptyState, ErrorState, LoadingState } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { FolderState } from '$lib/git/api';
  import type { GitFileView } from '$lib/workspace/gitFile.svelte';
  import RefusedFolder from '../workspace/RefusedFolder.svelte';

  interface Props {
    view: GitFileView<unknown>;
    /** What is being read. */
    reading: string;
    /** Words for a failure that has its own. */
    failures?: Readonly<Record<string, MessageKey>>;
    onretry: () => void;
  }

  let { view, reading, failures = {}, onretry }: Props = $props();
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
    if (view.kind !== 'reading') return;
    const timer = setTimeout(() => (late = true), WAIT_MS);
    return () => clearTimeout(timer);
  });

  let again = $derived([{ label: t('file.do.retry'), onclick: onretry }]);
</script>

{#if view.kind === 'reading'}
  {#if late}<LoadingState scale="page" text={reading} />{/if}
{:else if view.kind === 'gone'}
  <EmptyState scale="page" text={t('file.state.gone')} />
{:else if view.kind === 'folder'}
  {@const folder = view.folder}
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
{:else if view.kind === 'failed'}
  {@const own = view.code ? failures[view.code] : undefined}
  {#if own}
    <EmptyState scale="page" text={t(own)} />
  {:else}
    <ErrorState scale="page" text={t('file.git.failed')} details={view.message} actions={again} />
  {/if}
{/if}
