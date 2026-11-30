<script lang="ts">
  // A tab's close mark: the 20 px icon button's look in the tab's own colour, pressed within 24 px,
  // for the pointer only. With unsaved edits a 7 px dot of the tab's colour stands in the cross's
  // place until the pointer is over the tab (`group/tab`). A tab is one control to the keyboard and
  // to a screen reader, which close it with Delete (`aria-keyshortcuts` on the tab): a button inside
  // it would be a control in a control (axe `nested-interactive`), so the mark is no button and no
  // part of the accessibility tree. It never takes the focus, and its press does not reach the tab.
  import { X } from './icons';
  import { cn } from '$lib/utils';
  import type { TabCloseProps } from './types';

  let { onclose, dirty = false, class: className, ...rest }: TabCloseProps = $props();
</script>

<span
  {...rest}
  aria-hidden="true"
  class={cn(
    'relative inline-grid size-5 shrink-0 place-items-center rounded-sm text-current transition-colors select-none hit-area hover:bg-hover hover:text-fg active:veil-pressed',
    className,
  )}
  onpointerdown={(e) => e.stopPropagation()}
  onclick={(e) => {
    e.stopPropagation();
    onclose(e);
  }}
  data-tab-dirty-mark={dirty || undefined}
  data-press
>
  {#if dirty}
    <span class="size-[7px] rounded-full bg-current group-hover/tab:hidden"></span>
    <X size={14} class="hidden group-hover/tab:block" />
  {:else}
    <X size={14} />
  {/if}
</span>
