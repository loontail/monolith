<script lang="ts" module>
  // The pane's view loads with the first browser tab shown (its own chunk).
  const view = () => import('./BrowserTabView.svelte');
</script>

<script lang="ts">
  // The `browser` tab kind's entry in CENTER_TAB_VIEWS (W4-08b).
  import type { TabViewProps } from '../layout/tab-kinds';

  let props: TabViewProps = $props();
</script>

{#await view() then m}
  {#key props.tab.id}
    <m.default {...props} />
  {/key}
{/await}
