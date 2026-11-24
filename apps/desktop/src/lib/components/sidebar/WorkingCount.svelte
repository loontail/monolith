<script lang="ts">
  // A collapsed project's count of working chats, with a pulsing dot.
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectCountProps } from './slots';

  let { count }: ProjectCountProps = $props();
  const t = i18n.t;
  let label = $derived(t('project.working', { count }));
</script>

<span class="flex items-center gap-1 text-muted-foreground" title={label}>
  <span class="flex items-center gap-1" aria-hidden="true">
    <span class="working size-1.5 rounded-full bg-state-working"></span>{count}
  </span>
  <span class="sr-only">{label}</span>
</span>

<style>
  .working {
    animation: pulse 1.6s var(--ease) infinite;
  }
  @keyframes pulse {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.45;
    }
  }
</style>
