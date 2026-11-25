<script lang="ts">
  // The ring of a radio: filled where it is the chosen one.
  import { cn } from '$lib/utils';

  let { checked }: { checked: boolean } = $props();
</script>

<span
  class={cn(
    'block size-4 shrink-0 rounded-full',
    checked ? 'border-[5px] border-primary' : 'border-[1.5px] border-line-strong',
  )}
  data-box
></span>
