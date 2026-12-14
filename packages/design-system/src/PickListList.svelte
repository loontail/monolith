<script lang="ts">
  import { untrack } from 'svelte';
  import { cn } from './base/utils';
  import { listPx } from './menu/look';
  import { pickOf } from './pick.svelte';
  import type { PickListBodyProps } from './types';

  let {
    max = listPx({ rows: 9 }),
    inset = false,
    class: className,
    children,
    adds,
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
<!-- Its rows' places are its own (`relative`): it scrolls to them. The rows that add stand under
     what scrolls (`adds`), not in it: nothing passes under them, and they need no ground of their own
     to hide it, so on frost they stand on the frost. -->
{#if adds}
  <div
    {...rest}
    id={control.listId}
    role={control.hasRows ? 'listbox' : undefined}
    aria-label={pick.label}
    aria-activedescendant={control.hasField ? undefined : control.activeId}
    data-row-ring
    tabindex={control.hasField ? undefined : 0}
    data-pick-inset={inset ? '' : undefined}
    class={cn('flex min-h-0 flex-1 flex-col outline-none', inset && 'px-inset pb-inset', className)}
    style={max === null ? undefined : `max-height: ${max}px`}
    {@attach control.mount}
    {@attach focus}
  >
    <!-- Not a stop of the Tab key: the field or the list itself has the keys. A box that can take the
         focus cannot be none (its role would be dropped, and a list box holds no such box): it is a
         group of the list box's rows, which has no name, so nothing reads it. -->
    <div class="relative min-h-0 flex-1 overflow-y-auto" role="group" tabindex="-1" data-pick-scroll>
      {@render children()}
    </div>
    {@render adds()}
  </div>
{:else}
  <!-- A row that adds among the rows stays in view as they scroll (sticky, on the card's ground; under
       glass it scrolls with them); the list takes the panel's padding into its box then, so the line
       over that row meets the panel's edges and does not widen what scrolls. -->
  <div
    {...rest}
    id={control.listId}
    role={control.hasRows ? 'listbox' : undefined}
    aria-label={pick.label}
    aria-activedescendant={control.hasField ? undefined : control.activeId}
    data-row-ring
    data-pick-scroll
    data-pick-inset={inset ? '' : undefined}
    tabindex={control.hasField ? undefined : 0}
    class={cn(
      'relative min-h-0 flex-1 overflow-y-auto outline-none has-data-pick-add:scroll-pb-12',
      inset ? 'px-inset pb-inset' : 'has-data-pick-add:-mx-inset has-data-pick-add:px-inset',
      className,
    )}
    style={max === null ? undefined : `max-height: ${max}px`}
    {@attach control.mount}
    {@attach focus}
  >
    {@render children()}
  </div>
{/if}
