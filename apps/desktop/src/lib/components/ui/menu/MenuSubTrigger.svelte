<script lang="ts">
  // The row of a submenu: its name and the chevron of a next step. The pointer that rests on it, a
  // click, Enter and the arrow away from the menu's edge open it; the arrow back and Esc close it.
  import { DropdownMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import type { IconComponent } from '../types';
  import MenuRow from './MenuRow.svelte';
  import MenuRowFrame from './MenuRowFrame.svelte';
  import { SUB_OPEN_DELAY } from './place';
  import { menuOf } from './state';

  let { icon, children }: { icon?: IconComponent; children: Snippet } = $props();

  menuOf('Sub');
</script>

<DropdownMenu.SubTrigger openDelay={SUB_OPEN_DELAY}>
  {#snippet child({ props })}
    <MenuRowFrame {props}>
      <MenuRow {icon} more>{@render children()}</MenuRow>
    </MenuRowFrame>
  {/snippet}
</DropdownMenu.SubTrigger>
