<script lang="ts">
  // What opens the menu, drawn by the caller: `{#snippet child({ props })}<Button {...props} …>`.
  import { DropdownMenu } from 'bits-ui';
  import type { MenuTriggerProps } from '../types';

  let { child, disabled = false }: MenuTriggerProps = $props();
</script>

<DropdownMenu.Trigger {disabled} {child} />
