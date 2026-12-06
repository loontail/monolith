<script lang="ts">
  // A switch inside a `SearchField`: match case (Aa), whole words (ab), regular expression (.*). The
  // sign is drawn, not text: it is no word a speech user would say, and the switch is named by its
  // label (WCAG 2.5.3, axe label-content-name-mismatch). Flat in its field: a veil under the
  // pointer, on a small ground (under glass a small chosen plate, `glass-latched`).
  import { mergeProps } from 'bits-ui';
  import { cn } from '$lib/utils';
  import { ariaKeys } from './press';
  import Pressable from './Pressable.svelte';
  import { tipProps } from './tip';
  import type { FieldToggleProps } from './types';

  let {
    pressed = $bindable(false),
    label,
    text,
    keys,
    onchange,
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
    'relative hit-area inline-grid h-[22px] w-6 shrink-0 place-items-center rounded-xs border border-transparent font-mono text-code leading-none transition-colors select-none before:content-[attr(data-sign)]',
    pressed
      ? 'bg-selected text-fg forced-colors:border-[Highlight] glass-latched'
      : 'text-muted over:bg-hover over:text-fg down:veil-pressed',
    className,
  )}
  data-sign={text}
  data-field-toggle
></Pressable>
