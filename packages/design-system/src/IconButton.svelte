<script lang="ts" module>
  import { tv } from './tv';

  // A button that is an icon. The 20 px one, a tab's close mark, is pressed
  // within 24 px. Under glass a ghost is a plate under the pointer only and the chosen plate while
  // it is on, an outlined one a plate, the main one lit ink (theme.css `glass-*`); its border goes
  // there. One inside a field or a row (`flat`) stays flat: a plate with a rim in a 30 px field
  // would be an object on an object.
  export const iconButton = tv({
    base: 'inline-grid shrink-0 place-items-center border border-transparent select-none transition-colors glass:border-0',
    variants: {
      size: {
        xs: 'relative hit-area size-control-xs rounded-sm',
        row: 'size-6 rounded-sm',
        sm: 'size-control-sm rounded-sm',
        md: 'size-control rounded-md',
        lg: 'size-control-md rounded-md',
        /** Beside a field in a popover's list, as high as the field and its rows. */
        pop: 'size-control rounded-sm',
      },
      variant: {
        ghost: 'text-muted over:bg-hover over:text-fg down:veil-pressed aria-expanded:text-fg',
        outline:
          'border-line-strong text-fg over:bg-hover down:veil-pressed aria-expanded:bg-hover glass-plate',
        /** A switch whose on is seen at once: a ground while it is on (a status line's). */
        toggle:
          'text-muted over:bg-hover over:text-fg down:veil-pressed aria-pressed:bg-selected aria-pressed:text-fg aria-pressed:over:bg-selected',
        /** A switch among ghosts whose plate is the pointer's: on, the chip's tint and ring under glass. */
        switch:
          'text-muted over:bg-hover over:text-fg down:veil-pressed aria-expanded:bg-hover aria-expanded:text-fg aria-pressed:bg-selected aria-pressed:text-fg aria-pressed:over:bg-selected',
        primary:
          'bg-primary text-on-primary over:bg-primary-hover down:veil-pressed-primary disabled:disabled-fill data-why:disabled-fill forced-colors:over:text-[HighlightText] forced-colors:forced-color-adjust-none [--spinner-forced:Canvas] [--spinner-head:var(--on-primary)] [--spinner-track:var(--on-primary-track)] glass-ink',
        /** A ghost that loses something (a stash's Drop): red under the pointer, quiet at rest. */
        danger:
          'text-muted over:bg-error-soft over:text-error down:veil-pressed aria-expanded:bg-error-soft aria-expanded:text-error [--spinner-head:var(--error-text)] glass-ghost-danger',
      },
      /**
       * Over what is not its ground (a picture, the transcript's words): the card's tone under its
       * veils, so nothing shows through it (under glass its plate on that tone, `glass-solid`).
       */
      solid: { true: 'surface-card over:surface-card over:veil-hover glass-solid' },
      /** Inside a field or a row: only the veils, never a plate. */
      flat: { true: '', false: '' },
      active: { true: 'text-fg' },
      /** A circle: the chat's "to the end". */
      round: { true: 'rounded-full' },
      /** No ground while its menu is open. */
      steady: { true: '', false: '' },
      /**
       * Inset in a box's corner: the box's radius less the inset; `nested` takes it from where it stands
       * (theme.css `nested-*`: a pane's head, the composer's row, a tab).
       */
      corner: {
        '2xs': 'rounded-2xs',
        xs: 'rounded-xs',
        sm: 'rounded-sm',
        md: 'rounded-md',
        nested: 'rounded-nested',
      },
    },
    compoundVariants: [
      { variant: 'ghost', steady: false, class: 'aria-expanded:bg-hover' },
      { variant: ['ghost', 'toggle', 'switch'], flat: false, class: 'glass-ghost' },
      { variant: 'ghost', steady: false, flat: false, class: 'glass-open' },
      { variant: 'switch', flat: false, class: 'glass-open glass-toggled' },
    ],
    defaultVariants: { size: 'md', variant: 'ghost', steady: false, flat: false },
  });

  const ICON = { xs: 14, row: 16, sm: 16, md: 16, lg: 16, pop: 16 } as const;
</script>

<script lang="ts">
  import { cn } from './base/utils';
  import { flatHere, inSettingRow } from './around';
  import { ariaKeys } from './press';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import { tipProps } from './tip';
  import type { IconButtonProps } from './types';

  let {
    ref = $bindable(null),
    label,
    keys,
    icon: Icon,
    size = 'md',
    iconSize = ICON[size],
    variant = 'ghost',
    active,
    steady = false,
    round = false,
    solid = false,
    corner,
    flat = false,
    busy = false,
    why,
    tip = 'bottom',
    class: className,
    ...rest
  }: IconButtonProps = $props();

  const inFlat = flatHere();
  // In a settings row it is 24 square and 6 round: the last stands in the card's corner (`SettingRow`).
  const row = inSettingRow();
  let inRow = $derived(row && size !== 'xs');

  // With a reason the tooltip is the reason (Pressable), without keys.
  let tooltip = $derived(tip === false ? {} : tipProps({ text: label, keys: why ? [] : keys, side: tip }));
</script>

<Pressable
  bind:ref
  {why}
  {busy}
  pressed={active}
  aria-label={label}
  aria-keyshortcuts={ariaKeys(keys)}
  {...tooltip}
  data-row-control={inRow ? '' : undefined}
  {...rest}
  class={cn(
    iconButton({
      size,
      variant,
      active: active === true && variant === 'ghost',
      steady,
      round,
      solid,
      corner,
      flat: flat || inFlat || size === 'xs',
    }),
    inRow && (round ? 'size-6' : 'size-6 rounded-sm'),
    className,
  )}
  data-icon-button={variant}
>
  {#if busy}
    <Spinner size={size === 'xs' ? 9 : 12} />
  {:else}
    <Icon size={iconSize} />
  {/if}
</Pressable>
