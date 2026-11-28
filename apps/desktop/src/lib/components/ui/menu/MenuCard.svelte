<script lang="ts">
  // The head of a menu that is about one thing (a chat's account): its picture and lines on a ground
  // of their own, above the rows. For the keys and the pointer it is one row: choosing it goes where
  // that thing is set up, as its icon in the corner shows and `label` says.
  import { DropdownMenu } from 'bits-ui';
  import type { MenuCardProps } from '../types';
  import { menuOf } from './state';

  let { label, icon: Icon, onselect, head, children, ...rest }: MenuCardProps = $props();

  menuOf('Card');
</script>

<DropdownMenu.Item onSelect={onselect}>
  {#snippet child({ props })}
    <div
      {...props}
      {...rest}
      {...{ 'aria-description': label }}
      class="mb-1.5 grid min-w-0 gap-2.5 rounded-md bg-selected py-3 pr-2.5 pl-3 text-left focus-inset [&[data-highlighted]:is(:hover,:focus-visible)]:veil-hover forced-colors:data-highlighted:outline forced-colors:data-highlighted:outline-[Highlight]"
    >
      <div class="flex min-w-0 items-center gap-3">
        {@render head()}
        <Icon size={16} class="shrink-0 text-muted" />
      </div>
      {@render children?.()}
    </div>
  {/snippet}
</DropdownMenu.Item>
