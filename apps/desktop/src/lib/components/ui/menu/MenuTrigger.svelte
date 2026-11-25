<script lang="ts">
  // What opens the menu, drawn by the caller: `{#snippet child({ props })}<Button {...props} …>`.
  import { DropdownMenu } from 'bits-ui';
  import type { MenuTriggerProps } from '../types';
  import { menuAround } from './state';

  const uid = $props.id();

  let { id, child, disabled = false }: MenuTriggerProps = $props();

  const menu = menuAround('Trigger');
</script>

<DropdownMenu.Trigger
  bind:ref={() => menu.trigger, (el) => (menu.trigger = el)}
  id={id ?? uid}
  {disabled}
  {child}
/>
