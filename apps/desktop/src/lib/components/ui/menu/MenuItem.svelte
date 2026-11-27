<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import type { MenuItemProps } from '../types';
  import MenuRow from './MenuRow.svelte';
  import MenuRowFrame from './MenuRowFrame.svelte';
  import { menuOf } from './state';

  let {
    danger = false,
    disabled = false,
    why,
    tip,
    dim = false,
    busy = false,
    keys,
    detail,
    leading,
    onselect,
    ...content
  }: MenuItemProps = $props();

  const menu = menuOf('Item');

  function select(e: Event) {
    // Off or at work: the menu stays, nothing runs.
    if (why || busy) e.preventDefault();
    else onselect(e);
  }
</script>

<DropdownMenu.Item disabled={disabled && !why} onSelect={select}>
  {#snippet child({ props })}
    <MenuRowFrame
      {props}
      look={menu.look}
      tall={Boolean(detail || leading)}
      {danger}
      {why}
      {tip}
      {dim}
      {busy}
      {keys}
    >
      <MenuRow {...content} {detail} {leading} {keys} {busy} />
    </MenuRowFrame>
  {/snippet}
</DropdownMenu.Item>
