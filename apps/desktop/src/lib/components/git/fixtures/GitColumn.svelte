<script lang="ts">
  // Test-only: the Git tab on screen with the frame row's panel buttons and the right column beside
  // it, as the window has them.
  import { layout } from '$lib/stores';
  import PanelButtons from '../../shell/PanelButtons.svelte';
  import RightPanel from '../../shell/RightPanel.svelte';
  import GitTab from '../GitTab.svelte';

  let tab = $derived(layout.active);
</script>

<header id="frame"><PanelButtons /></header>
<div id="tab"><GitTab {tab} visible /></div>
<div id="outside"></div>
{#if layout.panelShown}<RightPanel floating={layout.floats} />{/if}
