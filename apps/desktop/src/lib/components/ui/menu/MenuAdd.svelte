<script lang="ts">
  // The last row of a menu that picks: it adds another thing to pick from. The line over it is its
  // own element, so the row is lit inside the panel's inset with round corners, as every row is.
  import { DropdownMenu } from 'bits-ui';
  import { Plus } from '../icons';
  import { fullText } from '../text';
  import type { MenuAddProps } from '../types';
  import { menuRow } from './look';
  import { menuOf } from './state';

  let { onselect, children }: MenuAddProps = $props();

  menuOf('Add');
</script>

<DropdownMenu.Separator class="mt-1.5 mb-1 h-px bg-line" />
<DropdownMenu.Item onSelect={onselect} class={menuRow({ add: true })}>
  <Plus size={16} class="shrink-0" />
  <span class="truncate" use:fullText>{@render children()}</span>
</DropdownMenu.Item>
