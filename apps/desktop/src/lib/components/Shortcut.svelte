<script lang="ts">
  // Key caps for a shortcut, e.g. Ctrl K, in the views from before the redesign: `Keys`.
  import { Keys } from '$lib/components/ui';

  let { keys, class: className }: { keys: readonly string[]; class?: string } = $props();
</script>

<Keys {keys} class={className} />
