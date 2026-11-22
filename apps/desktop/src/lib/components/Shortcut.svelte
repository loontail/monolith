<script lang="ts">
  // Key caps for a shortcut, e.g. Ctrl K.
  import { Kbd } from '$lib/components/ui/kbd/index.js';
  import { cn } from '$lib/utils';

  let { keys, class: className }: { keys: readonly string[]; class?: string } = $props();
</script>

<span class={cn('inline-flex items-center gap-0.5', className)} aria-label={keys.join('+')}>
  {#each keys as key, index (index)}
    <Kbd>{key}</Kbd>
  {/each}
</span>
