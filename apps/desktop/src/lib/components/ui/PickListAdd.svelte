<script lang="ts">
  // The last row, under a line: it makes another thing ("New file"). It stays in view while the rows
  // scroll under it.
  import { cn } from '$lib/utils';
  import { Plus } from './icons';
  import { pickOf } from './pick.svelte';
  import { fullText } from './text';
  import type { PickAddProps } from './types';

  let { value = 'ui.add', label, onselect }: PickAddProps = $props();

  const { control } = pickOf();
  const id = $props.id();

  let on = $derived(control.active === value);
</script>

<!-- svelte-ignore a11y_click_events_have_key_events (the field has the keys) -->
<div
  {id}
  role="option"
  tabindex="-1"
  aria-selected={on}
  data-pick-row
  data-pick-add
  data-value={value}
  class={cn(
    'sticky bottom-0 mt-1.5 flex items-center gap-[11px] rounded-b-sm border-t border-line surface-card px-2.5 pt-[11px] pb-2 text-muted outline-none select-none aria-selected:text-fg',
    control.highlight === 'first' ? 'aria-selected:veil-hover' : 'hover:veil-hover aria-selected:bg-selected',
  )}
  onclick={onselect}
  onpointermove={() => control.point(value)}
  onmousedown={(e) => e.preventDefault()}
  {@attach () => control.add(value, id, false)}
>
  <Plus size={16} class="shrink-0" />
  <span class="truncate" use:fullText>{label}</span>
</div>
