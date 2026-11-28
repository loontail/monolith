<script lang="ts">
  // A tab's close mark: the 20 px icon button's look in the
  // tab's own colour, pressed within 24 px, for the pointer only; on an underlined tab 18 px with a
  // 12 px cross. With unsaved edits a 7 px dot of the tab's colour stands in the cross's place until the
  // pointer is over the tab (`group/tab`). A tab is one control to the keyboard and to a screen reader,
  // which close it with Delete (`aria-keyshortcuts` on the tab): a button inside it would be a
  // control in a control (axe `nested-interactive`), so the mark is no button and no part of the
  // accessibility tree. It never takes the focus, and its press does not reach the tab.
  import { X } from './icons';
  import { cn } from '$lib/utils';
  import type { TabCloseProps } from './types';

  let { onclose, size = 'md', dirty = false, class: className, ...rest }: TabCloseProps = $props();

  let cross = $derived(size === 'sm' ? 12 : 14);
</script>

<span
  {...rest}
  aria-hidden="true"
  class={cn(
    'relative inline-grid shrink-0 place-items-center text-current transition-colors select-none hit-area hover:bg-hover hover:text-fg active:veil-pressed',
    size === 'sm' ? 'size-[18px] rounded-xs' : 'size-5 rounded-sm',
    className,
  )}
  onpointerdown={(e) => e.stopPropagation()}
  onclick={(e) => {
    e.stopPropagation();
    onclose(e);
  }}
  data-tab-dirty-mark={dirty || undefined}
>
  {#if dirty}
    <span class="size-[7px] rounded-full bg-current group-hover/tab:hidden"></span>
    <X size={cross} class="hidden group-hover/tab:block" />
  {:else}
    <X size={cross} />
  {/if}
</span>
