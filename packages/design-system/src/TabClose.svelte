<script lang="ts">
  // A tab's close mark: a 20 px square with a 12 px cross, pressed within 24 px, for the pointer only.
  // It stands in its tab's corner, as far from its end as from its top and foot: 6 in a strip tab of
  // 32, 3 in a terminal tab of 26; its corners the tab's 8 less that (`rounded-nested`, which the tab
  // places), never under the scale's least: one curve with the tab's.
  // Quiet at rest (the faint colour at 60 %), muted on the tab under the pointer or on screen
  // (`group/tab` and its `aria-selected`), on its own fill under the pointer. With unsaved edits a
  // 7 px dot stands in the cross's place until the pointer is over the tab. A tab is one control to
  // the keyboard and to a screen reader, which close it with Delete (`aria-keyshortcuts` on the
  // tab): a button inside it would be a control in a control (axe `nested-interactive`), so the mark
  // is no button and no part of the accessibility tree. It never takes the focus, and its press does
  // not reach the tab.
  import { X } from './icons';
  import { cn } from './base/utils';
  import type { TabCloseProps } from './types';

  let { onclose, dirty = false, class: className, ...rest }: TabCloseProps = $props();
</script>

<span
  {...rest}
  aria-hidden="true"
  class={cn(
    'relative inline-grid size-control-xs shrink-0 place-items-center rounded-nested text-faint opacity-60 transition-[color,background-color,opacity,--veil] select-none hit-area group-hover/tab:text-muted group-hover/tab:opacity-100 group-aria-selected/tab:text-muted group-aria-selected/tab:opacity-100 hover:bg-hover hover:text-fg active:veil-pressed',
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
    <span class="size-dot rounded-full bg-muted group-hover/tab:hidden"></span>
    <X size={12} class="hidden group-hover/tab:block" />
  {:else}
    <X size={12} />
  {/if}
</span>
