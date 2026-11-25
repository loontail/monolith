<script lang="ts">
  // What opens the popover, drawn by the caller: `{#snippet child({ props })}<Button {...props} …>`.
  import { Popover } from 'bits-ui';
  import type { MenuTriggerProps } from './types';

  const uid = $props.id();

  let { id, child, disabled = false }: MenuTriggerProps = $props();
</script>

<Popover.Trigger id={id ?? uid} {disabled} {child} />
