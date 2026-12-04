<script lang="ts">
  // The row of a submenu: its name and the chevron of a next step. The pointer that rests on it, a
  // click, Enter and the arrow away from the menu's edge open it; the arrow back and Esc close it.
  import { DropdownMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { createAttachmentKey, type Attachment } from 'svelte/attachments';
  import type { IconComponent } from '../types';
  import MenuRow from './MenuRow.svelte';
  import MenuRowFrame from './MenuRowFrame.svelte';
  import { SUB_OPEN_DELAY } from './place';
  import { menuOf, subOf } from './state';

  let { icon, children }: { icon?: IconComponent; children: Snippet } = $props();

  menuOf('Sub');
  const sub = subOf();
  // Its menu stands by the panel this row is drawn in.
  const KEY = createAttachmentKey();
  const inPanel: Attachment<HTMLElement> = (row) => {
    sub.panel = row.closest<HTMLElement>('[data-overlay="menu"]');
  };
</script>

<DropdownMenu.SubTrigger openDelay={SUB_OPEN_DELAY}>
  {#snippet child({ props })}
    <MenuRowFrame props={{ ...props, [KEY]: inPanel }}>
      <MenuRow {icon} more>{@render children()}</MenuRow>
    </MenuRowFrame>
  {/snippet}
</DropdownMenu.SubTrigger>
