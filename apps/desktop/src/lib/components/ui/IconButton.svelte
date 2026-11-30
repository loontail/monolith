<script lang="ts" module>
  import { tv } from './tv';

  // A button that is an icon. The 20 px one, a tab's close mark, is pressed
  // within 24 px.
  export const iconButton = tv({
    base: 'inline-grid shrink-0 place-items-center border border-transparent select-none transition-colors disabled:opacity-[0.38] data-why:opacity-[0.38]',
    variants: {
      size: {
        xs: 'relative hit-area size-5 rounded-sm',
        sm: 'size-[26px] rounded-sm',
        md: 'size-[30px] rounded-sm',
        lg: 'size-8 rounded-md',
      },
      variant: {
        ghost: 'text-muted over:bg-hover over:text-fg down:veil-pressed aria-expanded:text-fg',
        outline: 'border-line-strong text-fg over:bg-hover down:veil-pressed aria-expanded:bg-hover',
        /** On a picture's corner (a Git profile's pencil): a ground of its own over the picture. */
        corner:
          'border-line-strong surface-card text-muted over:bg-selected over:text-fg down:veil-pressed aria-expanded:bg-selected aria-expanded:text-fg',
        /** A switch whose on is seen at once: a ground while it is on (a status line's). */
        toggle:
          'text-muted over:bg-hover over:text-fg down:veil-pressed aria-pressed:bg-selected aria-pressed:text-fg aria-pressed:over:bg-selected',
        primary:
          'bg-primary text-on-primary over:bg-primary-hover down:veil-pressed forced-colors:over:text-[HighlightText] forced-colors:forced-color-adjust-none [--spinner-forced:Canvas] [--spinner-head:var(--on-primary)] [--spinner-track:color-mix(in_srgb,var(--on-primary)_30%,transparent)]',
      },
      active: { true: 'text-fg' },
      /** A circle: the composer's Send and Stop. */
      round: { true: 'rounded-full' },
      /** No ground while its menu is open. */
      steady: { true: '', false: '' },
    },
    compoundVariants: [{ variant: 'ghost', steady: false, class: 'aria-expanded:bg-hover' }],
    defaultVariants: { size: 'md', variant: 'ghost', steady: false },
  });

  const ICON = { xs: 14, sm: 16, md: 18, lg: 16 } as const;
</script>

<script lang="ts">
  import { cn } from '$lib/utils';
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
    busy = false,
    why,
    tip = 'bottom',
    class: className,
    ...rest
  }: IconButtonProps = $props();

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
  {...rest}
  class={cn(
    iconButton({ size, variant, active: active === true && variant === 'ghost', steady, round }),
    className,
  )}
>
  {#if busy}
    <Spinner size={size === 'xs' ? 9 : 12} />
  {:else}
    <Icon size={iconSize} />
  {/if}
</Pressable>
