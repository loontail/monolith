<script lang="ts">
  // Test-only: the centre as the window has it, its tabs following the lists as AppShell does; with
  // `keys`, the keys following the tab that comes on screen as AppShell has them (`followTab`).
  import { untrack } from 'svelte';
  import { layout } from '$lib/stores';
  import CenterArea from '../CenterArea.svelte';
  import { followTab } from '../focus';
  import { followLists, ready } from '../start';

  let { keys = false }: { keys?: boolean } = $props();

  $effect.pre(followLists);

  let activeId = $derived(layout.active.id);
  $effect(() => {
    const id = activeId;
    return untrack(() => (keys && ready() ? followTab(id) : undefined));
  });
</script>

<CenterArea />
