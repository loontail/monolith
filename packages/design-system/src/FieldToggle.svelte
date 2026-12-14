<script lang="ts">
  // A switch inside a `SearchField`: match case (Aa), whole words (ab), regular expression (.*). The
  // sign is drawn, not text: it is no word a speech user would say, and the switch is named by its
  // label (WCAG 2.5.3, axe label-content-name-mismatch); `icon` draws it as an icon of 16 instead of
  // the code font's letters, in the line of the buttons beside the field. Flat in its field: a veil
  // under the pointer and a deeper one pressed, on a small ground while it is on too (under glass a
  // small chosen plate, `glass-latched`; `tint`, beside ghosts whose plate is the pointer's, the tint
  // of the ink and its ring, `glass-toggled`).
  // 22 high, 2 px into a field of 26; `sm` 20, 2 px into one of 24.
  import { mergeProps } from 'bits-ui';
  import { cn } from './base/utils';
  import { ariaKeys } from './press';
  import Pressable from './Pressable.svelte';
  import { tipProps } from './tip';
  import type { FieldToggleProps } from './types';

  let {
    pressed = $bindable(false),
    label,
    text,
    icon: Icon,
    keys,
    onchange,
    size = 'md',
    tint = false,
    class: className,
    ...rest
  }: FieldToggleProps = $props();

  function toggle(): void {
    if (onchange) onchange(!pressed);
    else pressed = !pressed;
  }
</script>

<Pressable
  {pressed}
  aria-label={label}
  aria-keyshortcuts={ariaKeys(keys)}
  {...tipProps({ text: label, keys })}
  {...mergeProps(rest, { onclick: toggle })}
  class={cn(
    'relative hit-area inline-grid shrink-0 place-items-center rounded-xs border border-transparent font-mono text-code leading-none transition-colors select-none before:content-[attr(data-sign)]',
    size === 'sm' ? 'h-control-xs w-chip' : 'h-chip w-6',
    pressed
      ? 'bg-selected text-fg over:veil-hover down:veil-pressed forced-colors:border-[Highlight]'
      : 'text-muted over:bg-hover over:text-fg down:veil-pressed',
    pressed && (tint ? 'glass-toggled' : 'glass-latched'),
    Icon && 'before:content-none',
    className,
  )}
  data-sign={Icon ? undefined : text}
  data-field-toggle
>
  {#if Icon}<Icon size={16} />{/if}
</Pressable>
