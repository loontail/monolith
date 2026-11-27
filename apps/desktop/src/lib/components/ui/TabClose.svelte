<script lang="ts">
  // A tab's close mark (design-system.md 2.1 rule 10, 2.6): the 20 px icon button's look, pressed
  // within 24 px, for the pointer only. A tab is one control to the keyboard and to a screen reader,
  // which close it with Delete (`aria-keyshortcuts` on the tab): a button inside it would be a
  // control in a control (axe `nested-interactive`), so the mark is no button and no part of the
  // accessibility tree. It never takes the focus, and its press does not reach the tab.
  import { X } from './icons';
  import { cn } from '$lib/utils';
  import type { TabCloseProps } from './types';

  let { onclose, class: className, ...rest }: TabCloseProps = $props();
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<span
  {...rest}
  aria-hidden="true"
  class={cn(
    'relative inline-grid size-5 shrink-0 place-items-center rounded-sm text-muted transition-colors select-none hit-area hover:bg-hover hover:text-fg active:veil-pressed',
    className,
  )}
  onpointerdown={(e) => e.stopPropagation()}
  onclick={(e) => {
    e.stopPropagation();
    onclose(e);
  }}
>
  <X size={13} />
</span>
