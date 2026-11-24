<script lang="ts">
  // Why the project's folder shows no files (a refused or missing root), where the Files, Git
  // and Search views would otherwise show nothing. The views ask for the reason themselves
  // (`refusals.check`), so that it is there when their first list is.
  import FolderX from '@lucide/svelte/icons/folder-x';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { RootRefusal } from '$lib/ipc/bindings';
  import { refusals } from '$lib/workspace/refused.svelte';

  let { projectId }: { projectId: string } = $props();
  const t = i18n.t;
  const TEXT: Readonly<Record<RootRefusal, MessageKey>> = {
    dataRoot: 'layout.files.refused.dataRoot',
    denied: 'layout.files.refused.denied',
    unavailable: 'layout.files.refused.unavailable',
  };

  let reason = $derived(refusals.of(projectId));
</script>

{#if reason}
  <p
    class="flex shrink-0 gap-2 px-3 py-2 text-[12.5px] text-muted-foreground select-text"
    role="status"
    data-refused-folder={reason}
  >
    <FolderX class="mt-0.5 size-3.5 shrink-0 text-faint" aria-hidden="true" />
    <span>{t(TEXT[reason])}</span>
  </p>
{/if}
