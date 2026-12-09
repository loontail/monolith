<script lang="ts">
  import { Popover } from 'bits-ui';
  import { openers } from './focus';
  import { setPopover } from './popover-state';
  import type { PopoverRootProps } from './types';

  let { open = $bindable(false), children }: PopoverRootProps = $props();

  let back: readonly HTMLElement[] = [];
  let trigger = $state<HTMLElement | null>(null);

  // Before its content is there: a field in it takes the focus as soon as it is.
  $effect.pre(() => {
    if (open) back = openers();
  });

  setPopover({
    get open() {
      return open;
    },
    show: () => (open = true),
    close: () => (open = false),
    get back() {
      return back;
    },
    get trigger() {
      return trigger;
    },
    set trigger(el) {
      trigger = el;
    },
  });
</script>

<Popover.Root bind:open>
  {@render children()}
</Popover.Root>
