<script lang="ts" module>
  // The pane's view loads with the first browser tab shown (its own chunk).
  const view = () => import('./BrowserTabView.svelte');
</script>

<script lang="ts">
  // The `browser` tab kind's view (W4-08b, one line in shell/registry.ts).
  import type { TabViewProps } from '../shell/registry';

  let props: TabViewProps = $props();
</script>

{#await view() then m}
  {#key props.tab.id}
    <m.default {...props} />
  {/key}
{/await}
