<script lang="ts">
  // The menu of a right click (design-system.md 2.10): always actions, one size for every area.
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
