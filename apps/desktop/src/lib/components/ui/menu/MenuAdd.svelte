<script lang="ts">
  // The last row of a menu that picks: it adds another thing to pick from. The line over it is its
  // own element, so the row is lit inside the panel's inset with round corners, as every row is.
  import { DropdownMenu } from 'bits-ui';
  import { Plus } from '../icons';
  import { fullText } from '../text';
  import type { MenuAddProps } from '../types';
  import { menuLine, menuRow } from './look';
  import { menuOf } from './state';

  let { onselect, lead, children }: MenuAddProps = $props();

  menuOf('Add');
</script>

<DropdownMenu.Separator class={menuLine} />
<DropdownMenu.Item onSelect={onselect} class={menuRow({ add: true })}>
  {#if lead}
    <span class="grid w-[22px] shrink-0 place-items-center"><Plus size={16} /></span>
  {:else}
    <Plus size={16} class="shrink-0" />
  {/if}
  <span class="truncate" use:fullText>{@render children()}</span>
</DropdownMenu.Item>
