<script lang="ts">
  // Why a folder shows nothing (a refused or missing root), where the Files, Git and Search
  // views and a repository's tab would otherwise be empty. With `repository` (its name) it is
  // about one repository the Git view does not list.
  import FolderX from '@lucide/svelte/icons/folder-x';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { RootRefusal } from '$lib/ipc/bindings';

  let { reason, repository }: { reason: RootRefusal | null; repository?: string } = $props();
  const t = i18n.t;
  const FOLDER: Readonly<Record<RootRefusal, MessageKey>> = {
    dataRoot: 'layout.files.refused.dataRoot',
    denied: 'layout.files.refused.denied',
    unavailable: 'layout.files.refused.unavailable',
  };
  const REPOSITORY: Readonly<Record<RootRefusal, MessageKey>> = {
    dataRoot: 'git.refused.dataRoot',
    denied: 'git.refused.denied',
    unavailable: 'git.refused.unavailable',
  };
</script>

{#if reason}
  <p
    class="flex shrink-0 gap-2 px-3 py-2 text-[12.5px] text-muted-foreground select-text"
    role="status"
    data-refused-folder={reason}
  >
    <FolderX class="mt-0.5 size-3.5 shrink-0 text-faint" aria-hidden="true" />
    <span class="min-w-0">
      {#if repository}<span class="block truncate text-foreground" title={repository}>{repository}</span>{/if}
      {t((repository === undefined ? FOLDER : REPOSITORY)[reason])}
    </span>
  </p>
{/if}
