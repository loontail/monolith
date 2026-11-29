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
    attention = false,
    detail,
    leading,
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
    <MenuRowFrame {props} tall={Boolean(detail) && !beside} {attention} {why} {dim} {busy}>
      <MenuRow {...content} {detail} {beside} {attention} {leading} {busy} {checked} />
    </MenuRowFrame>
  {/snippet}
</DropdownMenu.RadioItem>
