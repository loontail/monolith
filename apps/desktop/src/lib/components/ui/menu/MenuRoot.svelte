<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import type { MenuRootProps } from '../types';
  import { setMenu } from './state';

  let { open = $bindable(false), kind, children }: MenuRootProps = $props();

  setMenu({
    get kind() {
      return kind;
    },
    look: 'menu',
    get open() {
      return open;
    },
    close: () => (open = false),
    trigger: null,
    byPointer: false,
    label: undefined,
  });
</script>

<DropdownMenu.Root bind:open>
  {@render children()}
</DropdownMenu.Root>
