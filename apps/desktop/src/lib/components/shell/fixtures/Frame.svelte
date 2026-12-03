<script lang="ts">
  // Test-only: the frame row's panel buttons, a tab's head and the right panel beside it, as the
  // window has them.
  import HeaderBar from '../HeaderBar.svelte';
  import PanelButtons from '../PanelButtons.svelte';
  import RightPanel from '../RightPanel.svelte';
  import { layout } from '$lib/stores';

  let { floating = false }: { floating?: boolean } = $props();
</script>

<header id="frame"><PanelButtons /></header>
<div id="tab">
  <HeaderBar>
    <span>Title</span>
    {#snippet end()}<span id="end"></span>{/snippet}
  </HeaderBar>
  <div id="outside"></div>
</div>
{#if layout.panelShown}<RightPanel {floating} />{/if}
