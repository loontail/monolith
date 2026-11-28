<script lang="ts">
  // The last row, under a line: it makes another thing ("New file"). It stays in view while the rows
  // scroll under it. Several in a row stand under one line (keep them in one sticky block). One that
  // cannot be had now is disabled, with the reason as its tooltip. The row is lit inside the line,
  // with round corners, as every row is: the line and the ground that hides the rows are the
  // option's, the light is its inner box's.
  import { cn } from '$lib/utils';
  import { Plus } from './icons';
  import { pickOf } from './pick.svelte';
  import { fullText } from './text';
  import { tipProps } from './tip';
  import type { PickAddProps } from './types';

  let { value = 'ui.add', label, disabled = false, why, onselect }: PickAddProps = $props();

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
    'group sticky bottom-0 mt-1.5 rounded-b-sm border-t border-line surface-card pt-[3px] text-muted outline-none select-none aria-selected:text-fg',
    '[[data-pick-add]+&]:mt-0 [[data-pick-add]+&]:border-t-0 [[data-pick-add]+&]:pt-0 [&:has(+[data-pick-add])]:rounded-b-none',
    disabled && 'opacity-45',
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
      'flex min-h-9 items-center gap-[11px] rounded-sm px-2.5 py-2',
      control.highlight === 'first'
        ? 'group-aria-selected:bg-hover'
        : 'group-hover:bg-hover group-aria-selected:bg-selected',
    )}
  >
    <Plus size={16} class="shrink-0" />
    <span class="truncate" use:fullText>{label}</span>
  </span>
</div>
