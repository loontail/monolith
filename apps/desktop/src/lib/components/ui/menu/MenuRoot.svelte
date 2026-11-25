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
    close: () => (open = false),
    label: undefined,
  });
</script>

<DropdownMenu.Root bind:open>
  {@render children()}
</DropdownMenu.Root>
