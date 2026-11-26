<script lang="ts">
  // The row of a submenu: its name and the chevron of a next step. The pointer and the arrow away from
  // the menu's edge open it; the arrow back and Esc close it.
  import { DropdownMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import type { IconComponent } from '../types';
  import MenuRow from './MenuRow.svelte';
  import MenuRowFrame from './MenuRowFrame.svelte';
  import { menuOf } from './state';

  let { icon, children }: { icon?: IconComponent; children: Snippet } = $props();

  const menu = menuOf('Sub');
</script>

<DropdownMenu.SubTrigger>
  {#snippet child({ props })}
    <MenuRowFrame {props} look={menu.look}>
      <MenuRow {icon} more>{@render children()}</MenuRow>
    </MenuRowFrame>
  {/snippet}
</DropdownMenu.SubTrigger>
