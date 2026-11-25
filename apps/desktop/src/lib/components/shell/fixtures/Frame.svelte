<script lang="ts">
  // Test-only: a tab's header beside the right panel, as the window has them.
  import HeaderBar from '../HeaderBar.svelte';
  import RightPanel from '../RightPanel.svelte';
  import { layout } from '$lib/stores';

  let { floating = false, panels = true }: { floating?: boolean; panels?: boolean } = $props();
</script>

<div id="tab">
  <HeaderBar {panels}>
    <span>Title</span>
    {#snippet end()}<span id="end"></span>{/snippet}
  </HeaderBar>
  <div id="outside"></div>
</div>
{#if layout.panelShown}<RightPanel {floating} />{/if}
