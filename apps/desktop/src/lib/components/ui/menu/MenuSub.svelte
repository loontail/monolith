<script lang="ts">
  // A row that opens a menu of its own beside it (the chevron of a next step):
  // `Menu.SubTrigger` is its row, `Menu.SubContent` the menu. Only menus of actions have them.
  import { DropdownMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { menuOf, setSub, type SubState } from './state';

  let { open = $bindable(false), children }: { open?: boolean; children: Snippet } = $props();

  menuOf('Sub');
  const sub = $state<SubState>({ panel: null });
  setSub(sub);
</script>

<DropdownMenu.Sub bind:open>
  {@render children()}
</DropdownMenu.Sub>
