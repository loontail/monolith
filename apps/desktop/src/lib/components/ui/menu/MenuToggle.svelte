<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import { untrack } from 'svelte';
  import type { MenuToggleProps } from '../types';
  import MenuRow from './MenuRow.svelte';
  import MenuRowFrame from './MenuRowFrame.svelte';
  import { menuOf } from './state';

  let {
    checked = $bindable(false),
    disabled = false,
    why,
    tip,
    busy = false,
    keys,
    detail,
    leading,
    look = 'check',
    held = false,
    iconAttention = false,
    stay = false,
    onchange,
    ...content
  }: MenuToggleProps = $props();

  // A switch sets one setting, as a pick does: it may stand in a menu that picks.
  menuOf(untrack(() => look) === 'switch' ? 'Switch' : 'Toggle');

  function set(next: boolean) {
    if (onchange) onchange(next);
    else checked = next;
  }

  function select(e: Event) {
    if (why || busy) e.preventDefault();
  }
</script>

<DropdownMenu.CheckboxItem
  bind:checked={() => checked, set}
  disabled={disabled && !why}
  closeOnSelect={!stay}
  onSelect={select}
>
  {#snippet child({ props })}
    <MenuRowFrame {props} tall={Boolean(detail)} {why} {tip} {busy} {keys}>
      <MenuRow {...content} {detail} {leading} {keys} {busy} {checked} {look} {held} {iconAttention} />
    </MenuRowFrame>
  {/snippet}
</DropdownMenu.CheckboxItem>
