<script lang="ts">
  // A collapsed project's count of chats whose last run failed (ux-audit P0-6). It names no
  // other account and offers nothing (C5): the chat itself says what failed.
  import CircleX from '@lucide/svelte/icons/circle-x';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectCountProps } from './slots';

  let { count }: ProjectCountProps = $props();
  const t = i18n.t;
  let label = $derived(t('project.failed', { count }));
</script>

<span class="flex items-center gap-1 text-state-error" title={label}>
  <span class="flex items-center gap-1" aria-hidden="true">
    <CircleX class="size-3" strokeWidth={2.5} />{count}
  </span>
  <span class="sr-only">{label}</span>
</span>
