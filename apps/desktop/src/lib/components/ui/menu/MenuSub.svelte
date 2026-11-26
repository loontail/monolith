<script lang="ts">
  // A row that opens a menu of its own beside it (design-system.md 2.10, the chevron of a next step):
  // `Menu.SubTrigger` is its row, `Menu.SubContent` the menu. Only menus of actions have them.
  import { DropdownMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { menuOf } from './state';

  let { open = $bindable(false), children }: { open?: boolean; children: Snippet } = $props();

  menuOf('Sub');
</script>

<DropdownMenu.Sub bind:open>
  {@render children()}
</DropdownMenu.Sub>
