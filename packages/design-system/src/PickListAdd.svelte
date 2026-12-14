<script lang="ts">
  // The last row, under a line: it makes another thing ("New file"), a plus or what it makes by. It
  // stays in view while the rows scroll: given to the list as its `adds`, it stands under what
  // scrolls, on the panel's ground. Among the rows it sticks to the list's foot on the card's ground,
  // which hides the rows under it, the space over its line too; under glass no ground of its own is
  // the frost's, so there it is the list's last row and scrolls with the rest. Several in a row stand
  // under one line. One that cannot be had now is disabled, with the reason as its tooltip, which a
  // click on it shows at once. The line and the row are a menu's: the line is the option's (under
  // glass the rim's, ending on the panel's ring), the light and the press its inner box's.
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import { Plus } from './icons';
  import { pickOf } from './pick.svelte';
  import { rowBox, rowPressed } from './menu/look';
  import { flashWhy, tipProps } from './tip';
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
  let off = $derived(disabled && Boolean(why));
  let reason = $derived(
    why
      ? {
          ...tipProps({ text: why, side: 'right' }),
          'aria-description': why,
          ...(off ? { 'data-why': '' } : {}),
        }
      : {},
  );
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
    // Under the line's room: 6 over the line, its pixel, 6 under it (`ADD_PX`).
    'group relative pt-[calc(--spacing(3)+1px)] text-muted outline-none select-none aria-selected:text-fg',
    '[:root:not([data-glass])_[data-pick-scroll]_&]:sticky [:root:not([data-glass])_[data-pick-scroll]_&]:bottom-0',
    '[:root:not([data-glass])_[data-pick-scroll]_&]:rounded-b-sm [:root:not([data-glass])_[data-pick-scroll]_&]:surface-card',
    // The line, as a menu's: through the panel's padding to a pixel from its edges (through the
    // list's padding where the list takes the panel's), 6 under the row before it.
    'before:absolute before:-inset-x-[calc(var(--space-inset)-1px)] before:top-1.5 before:h-px before:bg-line glass:before:bg-rim',
    '[[data-pick-add]+&]:pt-rows [[data-pick-add]+&]:before:hidden [&:has(+[data-pick-add])]:rounded-b-none',
    disabled && 'disabled-ink',
  )}
  onclick={(e) => {
    if (!disabled) onselect();
    else if (off && why) flashWhy(e.currentTarget, why);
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
      !disabled && rowPressed.inner,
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
