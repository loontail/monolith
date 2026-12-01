<script lang="ts">
  // The foot of a dialog: what stands aside at the left (a control of its own, never words about
  // the action), then Cancel and the action at the right. An action that cannot be used yet says
  // why in its own tooltip and to a screen reader (the `why` of its button); the foot says nothing.
  import type { Snippet } from 'svelte';
  import { setDialogFoot } from './around';

  let {
    ref = $bindable(),
    aside,
    children,
  }: { ref?: HTMLElement; aside?: Snippet; children: Snippet } = $props();

  setDialogFoot();
</script>

<!-- What does not fit goes to the next line, also at the right. -->
<div bind:this={ref} class="flex shrink-0 flex-wrap items-center justify-end gap-2">
  {#if aside}
    <span class="mr-auto flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">{@render aside()}</span>
  {/if}
  {@render children()}
</div>
