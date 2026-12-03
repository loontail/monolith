<script lang="ts">
  import { untrack } from 'svelte';
  import { cn } from '$lib/utils';
  import { listPx } from './menu/look';
  import { pickOf } from './pick.svelte';
  import type { PickListBodyProps } from './types';

  let {
    max = listPx({ rows: 9 }),
    inset = false,
    class: className,
    children,
    ...rest
  }: PickListBodyProps = $props();

  const pick = pickOf();
  const control = pick.control;

  /**
   * Without a field the list has the focus itself, once it is on the page: a popover puts what it
   * holds there after drawing it, and would give the focus to its first button (a step's way back).
   */
  function focus(el: HTMLElement) {
    $effect(() => {
      untrack(() => {
        if (!control.hasField) el.focus({ preventScroll: true });
      });
    });
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (a list box without a field has the keys itself) -->
<!-- Its rows' places are its own (`relative`): it scrolls to them. With a row that adds, it takes the
     panel's padding into its box (as a menu's own scroller does, `data-menu-scroll`), so the line over
     that row meets the panel's edges and does not widen what scrolls. -->
<div
  {...rest}
  id={control.listId}
  role={control.hasRows ? 'listbox' : undefined}
  aria-label={pick.label}
  aria-activedescendant={control.hasField ? undefined : control.activeId}
  data-row-ring
  tabindex={control.hasField ? undefined : 0}
  class={cn(
    'relative min-h-0 flex-1 overflow-y-auto outline-none has-data-pick-add:scroll-pb-12',
    inset ? 'px-1.5 pb-1.5' : 'has-data-pick-add:-mx-1.5 has-data-pick-add:px-1.5',
    className,
  )}
  style={max === null ? undefined : `max-height: ${max}px`}
  {@attach control.mount}
  {@attach focus}
>
  {@render children()}
</div>
