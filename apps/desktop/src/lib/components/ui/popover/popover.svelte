<script lang="ts">
  import { Popover as PopoverPrimitive } from 'bits-ui';
  import { setOldClose } from '../old-close';

  let { open = $bindable(false), ...restProps }: PopoverPrimitive.RootProps = $props();

  // Its content closes from the registry of what floats (a page took the focus).
  setOldClose(() => (open = false));
</script>

<PopoverPrimitive.Root bind:open {...restProps} />
