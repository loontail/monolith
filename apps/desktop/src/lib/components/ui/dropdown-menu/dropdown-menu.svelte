<script lang="ts">
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import { setOldClose } from '../old-close';

  let { open = $bindable(false), ...restProps }: DropdownMenuPrimitive.RootProps = $props();

  // Its content closes from the registry of what floats (a page took the focus).
  setOldClose(() => (open = false));
</script>

<DropdownMenuPrimitive.Root bind:open {...restProps} />
