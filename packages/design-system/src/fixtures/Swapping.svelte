<script lang="ts">
  // A notice that changes its place when a dialog comes, as the shell's do (overlays.dom.test.ts).
  import { overlay, overlays } from '../base/overlays.svelte';

  let over = $derived(overlays.list.some((o) => o.kind === 'dialog'));
</script>

{#if over}
  <p id="over" {@attach overlay('notice', 8)}>Over the dialog</p>
{:else}
  <p id="side" {@attach overlay('notice', 8)}>In the side bar</p>
{/if}
