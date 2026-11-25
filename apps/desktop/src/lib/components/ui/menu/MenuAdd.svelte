<script lang="ts">
  // The last row of a menu that picks: it adds another thing to pick from.
  import { DropdownMenu } from 'bits-ui';
  import { Plus } from '../icons';
  import { fullText } from '../text';
  import type { MenuAddProps } from '../types';
  import { menuRow } from './look';
  import { menuOf } from './state';

  let { onselect, children }: MenuAddProps = $props();

  menuOf('Add');
</script>

<DropdownMenu.Item onSelect={onselect} class={menuRow({ add: true })}>
  <Plus size={16} class="shrink-0" />
  <span class="truncate" use:fullText>{@render children()}</span>
</DropdownMenu.Item>
