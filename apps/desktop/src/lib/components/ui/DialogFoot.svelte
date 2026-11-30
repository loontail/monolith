<script lang="ts">
  // The foot of a dialog: what stands aside at the left, then Cancel and the action at the right.
  // An action that cannot be used yet says why at the left too (the `why` of its button), where the
  // eye starts; its button says it to a screen reader, so here it is only seen.
  import type { Snippet } from 'svelte';
  import { setDialogFoot } from './around';

  let {
    ref = $bindable(),
    aside,
    children,
  }: { ref?: HTMLElement; aside?: Snippet; children: Snippet } = $props();

  let why = $state<string | null>(null);
  setDialogFoot({
    wait(text) {
      why = text;
      return () => {
        if (why === text) why = null;
      };
    },
  });
</script>

<!-- What does not fit goes to the next line, also at the right. -->
<div bind:this={ref} class="flex shrink-0 flex-wrap items-center justify-end gap-2">
  {#if aside || why}
    <span class="mr-auto flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      {@render aside?.()}
      {#if why}
        <span class="min-w-0 text-label text-faint" aria-hidden="true" data-dialog-why>{why}</span>
      {/if}
    </span>
  {/if}
  {@render children()}
</div>
