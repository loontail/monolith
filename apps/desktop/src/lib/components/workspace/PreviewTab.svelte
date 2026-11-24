<script lang="ts" module>
  // The preview tab's view loads with the first preview tab shown (its own chunk; the
  // viewers are chunks of their own again).
  const view = () => import('./PreviewTabView.svelte');
</script>

<script lang="ts">
  // The `preview` tab kind's entry in CENTER_TAB_VIEWS (W3-06b): a stand-in that loads the
  // real view, so the window's first load carries none of it.
  import type { TabViewProps } from '../layout/tab-kinds';

  let props: TabViewProps = $props();
</script>

{#await view() then m}
  <m.default {...props} />
{/await}
