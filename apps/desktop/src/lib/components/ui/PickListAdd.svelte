<script lang="ts">
  // The last row, under a line: it makes another thing ("New file"). It stays in view while the rows
  // scroll under it. Several in a row stand under one line (keep them in one sticky block). One that
  // cannot be had now is disabled, with the reason as its tooltip.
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
    'sticky bottom-0 mt-1.5 flex items-center gap-[11px] rounded-b-sm border-t border-line surface-card px-2.5 pt-[11px] pb-2 text-muted outline-none select-none aria-selected:text-fg',
    '[[data-pick-add]+&]:mt-0 [[data-pick-add]+&]:border-t-0 [[data-pick-add]+&]:pt-2 [&:has(+[data-pick-add])]:rounded-b-none',
    control.highlight === 'first' ? 'aria-selected:veil-hover' : 'hover:veil-hover aria-selected:bg-selected',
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
  <Plus size={16} class="shrink-0" />
  <span class="truncate" use:fullText>{label}</span>
</div>
