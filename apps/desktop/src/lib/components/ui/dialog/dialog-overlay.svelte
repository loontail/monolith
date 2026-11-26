<script lang="ts">
  import { Dialog as DialogPrimitive } from 'bits-ui';
  import { overlay } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils.js';

  let { ref = $bindable(null), class: className, ...restProps }: DialogPrimitive.OverlayProps = $props();
</script>

<DialogPrimitive.Overlay
  bind:ref
  data-slot="dialog-overlay"
  data-overlay="dialog"
  {@attach overlay('dialog', 0)}
  class={cn(
    'fixed inset-0 isolate z-dialog bg-scrim data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
    className,
  )}
  {...restProps}
/>
