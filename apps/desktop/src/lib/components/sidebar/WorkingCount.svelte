<script lang="ts">
  // A collapsed project's count of working chats, with a pulsing dot.
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectCountProps } from './slots';

  let { count }: ProjectCountProps = $props();
  const t = i18n.t;
</script>

<span class="flex items-center gap-1 text-muted-foreground" title={t('project.working', { count })}>
  <span class="working size-1.5 rounded-full bg-state-working"></span>{count}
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
