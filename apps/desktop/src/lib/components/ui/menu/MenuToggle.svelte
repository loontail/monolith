<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import type { MenuToggleProps } from '../types';
  import MenuRow from './MenuRow.svelte';
  import MenuRowFrame from './MenuRowFrame.svelte';
  import { menuOf } from './state';

  let {
    checked = $bindable(false),
    disabled = false,
    why,
    busy = false,
    keys,
    detail,
    leading,
    onchange,
    ...content
  }: MenuToggleProps = $props();

  const menu = menuOf('Toggle');

  function set(next: boolean) {
    if (onchange) onchange(next);
    else checked = next;
  }

  function select(e: Event) {
    if (why || busy) e.preventDefault();
  }
</script>

<DropdownMenu.CheckboxItem bind:checked={() => checked, set} disabled={disabled && !why} onSelect={select}>
  {#snippet child({ props })}
    <MenuRowFrame {props} look={menu.look} tall={Boolean(detail || leading)} {why} {busy} {keys}>
      <MenuRow {...content} {detail} {leading} {keys} {busy} {checked} />
    </MenuRowFrame>
  {/snippet}
</DropdownMenu.CheckboxItem>
