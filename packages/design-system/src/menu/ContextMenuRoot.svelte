<script lang="ts">
  // The menu of a right click: always actions, as wide in every area, its rows those of every menu.
  // Items that do not apply are left out, dangerous ones stand last after a divider.
  import { ContextMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { setMenu } from './state';

  let { open = $bindable(false), children }: { open?: boolean; children: Snippet } = $props();

  setMenu({
    kind: 'action',
    look: 'context',
    get open() {
      return open;
    },
    close: () => (open = false),
    trigger: null,
    byPointer: true,
    label: undefined,
  });
</script>

<ContextMenu.Root bind:open>
  {@render children()}
</ContextMenu.Root>
