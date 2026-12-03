<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import { toKey } from '../choice';
  import type { MenuPickProps } from '../types';
  import MenuRow from './MenuRow.svelte';
  import MenuRowFrame from './MenuRowFrame.svelte';
  import { menuOf } from './state';

  let {
    value,
    disabled = false,
    why,
    dim = false,
    busy = false,
    stay = false,
    beside = false,
    iconAttention = false,
    detail,
    leading,
    tip,
    onselect,
    ...content
  }: MenuPickProps = $props();

  menuOf('Pick');

  function select(e: Event) {
    if (why || busy) e.preventDefault();
    else onselect?.();
  }
</script>

<DropdownMenu.RadioItem
  value={toKey(value)}
  disabled={disabled && !why}
  closeOnSelect={!stay}
  onSelect={select}
>
  {#snippet child({ props, checked })}
    <MenuRowFrame {props} tall={Boolean(detail) && !beside} {why} {tip} {dim} {busy}>
      <MenuRow {...content} {detail} {beside} {iconAttention} {leading} {busy} {checked} />
    </MenuRowFrame>
  {/snippet}
</DropdownMenu.RadioItem>
