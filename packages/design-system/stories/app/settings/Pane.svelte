<script lang="ts">
  // A page of the Settings window as the window holds it: the island of its page, as large as the
  // window's (`narrow`: the smallest window's), split where the page asks for it (a list beside the
  // thing chosen in it). Stories of a page stand it on the frame (`frame: 'frame'`).
  import type { Snippet } from 'svelte';
  import Island from '../../../src/Island.svelte';

  let { narrow = false, children }: { narrow?: boolean; children: Snippet } = $props();
</script>

<div class={['flex', narrow ? 'h-[500px] w-[620px]' : 'h-[700px] w-[800px]']}>
  <Island split class="flex-1">
    <div class="flex min-h-0 flex-1 flex-col">{@render children()}</div>
  </Island>
</div>
