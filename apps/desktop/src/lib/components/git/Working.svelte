<script lang="ts">
  // What runs, where a strip has its icon.
  import { Spinner } from '@monolith/design-system';

  let { size = 17, class: className }: { size?: number; class?: string } = $props();
</script>

<Spinner size={size < 16 ? 12 : 16} class={className} />
