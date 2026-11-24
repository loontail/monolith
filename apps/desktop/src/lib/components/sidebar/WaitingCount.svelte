<script lang="ts">
  // A collapsed project's count of chats that need the user.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectCountProps } from './slots';

  let { count }: ProjectCountProps = $props();
  const t = i18n.t;
  let label = $derived(t('project.waiting', { count }));
</script>

<span class="flex items-center gap-1 text-state-attention" title={label}>
  <span class="flex items-center gap-1" aria-hidden="true">
    <CircleAlert class="size-3" strokeWidth={2.5} />{count}
  </span>
  <span class="sr-only">{label}</span>
</span>
