<script lang="ts">
  // The last row, under a line: it makes another thing ("New file"), a plus or what it makes by. It
  // stays in view while the rows scroll under it. Several in a row stand under one line (keep them in
  // one sticky block). One that
  // cannot be had now is disabled, with the reason as its tooltip. The line and the row are a menu's:
  // the line and the ground that hides the rows are the option's, the light is its inner box's. The
  // space over the line is its own too, so the rows that scroll under it never show there.
  import { cn } from '$lib/utils';
  import CutText from './CutText.svelte';
  import { Plus } from './icons';
  import { pickOf } from './pick.svelte';
  import { rowBox } from './menu/look';
  import { tipProps } from './tip';
  import type { PickAddProps } from './types';

  let {
    value = 'ui.add',
    label,
    disabled = false,
    why,
    icon: Icon = Plus,
    lead,
    onselect,
  }: PickAddProps = $props();

  const { control } = pickOf();
  const id = $props.id();

  let on = $derived(control.active === value);
  let reason = $derived(why ? { ...tipProps({ text: why, side: 'right' }), 'aria-description': why } : {});
</script>

<div
  {id}
  role="option"
  tabindex="-1"
  aria-selected={on}
  aria-disabled={disabled || undefined}
  {...reason}
  data-pick-row
  data-pick-add
  data-value={value}
  class={cn(
    'group sticky bottom-0 rounded-b-sm surface-card pt-[11px] text-muted outline-none select-none aria-selected:text-fg',
    // The line, as a menu's: through the list's padding (PickListList's, which is the panel's) from
    // the panel's one edge to the other, 5 under the row before it.
    'before:absolute before:-inset-x-1.5 before:top-[5px] before:h-px before:bg-line',
    '[[data-pick-add]+&]:pt-0.5 [[data-pick-add]+&]:before:hidden [&:has(+[data-pick-add])]:rounded-b-none',
    disabled && 'disabled-ink',
  )}
  onclick={() => {
    if (!disabled) onselect();
  }}
  onpointermove={() => {
    if (!disabled) control.point(value);
  }}
  onmousedown={(e) => e.preventDefault()}
  {@attach () => control.add(value, id, false)}
>
  <span
    class={cn(
      'flex items-center',
      rowBox,
      control.highlight === 'first'
        ? 'group-aria-selected:bg-hover'
        : 'group-hover:bg-hover group-aria-selected:bg-selected',
    )}
  >
    {#if lead}
      <span class="grid w-5 shrink-0 place-items-center"><Icon size={16} /></span>
    {:else}
      <Icon size={16} class="shrink-0" />
    {/if}
    <CutText text={label} tip />
  </span>
</div>
