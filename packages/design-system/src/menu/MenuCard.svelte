<script lang="ts">
  // The head of a menu that is about one thing (a chat's account): its picture and lines on a ground
  // of their own, above the rows. For the keys and the pointer it is one row: choosing it goes where
  // that thing is set up, as its icon in the corner shows and `label` says. Without `onselect` it
  // only shows (that thing has no place to go): no sign in the corner, and the keys pass it by.
  import { DropdownMenu } from 'bits-ui';
  import type { MenuCardProps } from '../types';
  import { menuOf } from './state';

  let { label, icon: Icon, onselect, head, children, ...rest }: MenuCardProps = $props();

  menuOf('Card');

  // As far into the panel as a row, and as round: 8 px into its 14, 6 round.
  const LOOK = 'mb-1.5 grid min-w-0 gap-2.5 rounded-sm bg-selected py-3 pr-2.5 pl-3 text-left';
</script>

{#snippet body()}
  <div class="flex min-w-0 items-center gap-3">
    {@render head()}
    {#if Icon && onselect}<Icon size={16} class="shrink-0 text-muted" />{/if}
  </div>
  {@render children?.()}
{/snippet}

{#if onselect}
  <DropdownMenu.Item onSelect={onselect}>
    {#snippet child({ props })}
      <div
        {...props}
        {...rest}
        {...{ 'aria-description': label }}
        data-menu-card
        class="{LOOK} focus-inset [&[data-highlighted]:is(:hover,:focus-visible)]:veil-hover forced-colors:data-highlighted:outline forced-colors:data-highlighted:outline-[Highlight]"
      >
        {@render body()}
      </div>
    {/snippet}
  </DropdownMenu.Item>
{:else}
  <!-- As Menu.Loading: read out as a row that cannot be chosen, never focused. -->
  <div {...rest} role="menuitem" aria-disabled="true" data-disabled data-menu-card class={LOOK}>
    {@render body()}
  </div>
{/if}
