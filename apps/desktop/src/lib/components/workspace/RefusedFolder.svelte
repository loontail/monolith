<script lang="ts">
  // Why a folder shows nothing (a refused or missing root), where the Files and Search views would
  // otherwise be empty.
  import FolderX from '@lucide/svelte/icons/folder-x';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { RootRefusal } from '$lib/ipc/bindings';

  let { reason }: { reason: RootRefusal | null } = $props();
  const t = i18n.t;
  const FOLDER: Readonly<Record<RootRefusal, MessageKey>> = {
    dataRoot: 'layout.files.refused.dataRoot',
    denied: 'layout.files.refused.denied',
    unavailable: 'layout.files.refused.unavailable',
  };
</script>

{#if reason}
  <p
    class="flex shrink-0 gap-2 px-3 py-2 text-label text-muted select-text"
    role="status"
    data-refused-folder={reason}
  >
    <FolderX class="mt-0.5 size-3.5 shrink-0 text-faint" aria-hidden="true" />
    <span class="min-w-0">
      {t(FOLDER[reason])}
    </span>
  </p>
{/if}
