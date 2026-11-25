<script lang="ts" module>
  import { tv } from './tv';

  // Every button with words (design-system.md 2.10). The 1 px border is always there, clear where a
  // look has none, so every button has an edge under forced colours.
  const look = tv({
    // A label that can be too long is a `truncate` span: cutting it must not cut its descenders.
    base: 'inline-flex shrink-0 items-center justify-center rounded-md border border-transparent whitespace-nowrap select-none transition-colors [&>.truncate]:leading-normal',
    variants: {
      size: {
        md: 'h-8 gap-[7px] px-[11px] text-base leading-none font-medium',
        sm: 'h-[26px] gap-[7px] px-2 text-label leading-none font-medium',
        strip: 'h-[30px] gap-[7px] px-2 text-label leading-none font-medium',
        chip: 'h-[30px] gap-1.5 px-1.5 text-base leading-none font-normal',
      },
      variant: {
        primary:
          'bg-primary text-on-primary over:bg-primary-hover down:veil-pressed forced-colors:forced-color-adjust-none [--spinner-forced:Canvas] [--spinner-head:var(--on-primary)] [--spinner-track:color-mix(in_srgb,var(--on-primary)_30%,transparent)]',
        quiet:
          'bg-selected text-fg over:veil-hover down:[background-image:linear-gradient(var(--pressed),var(--pressed)),linear-gradient(var(--hover),var(--hover))] aria-expanded:veil-hover',
        ghost:
          'text-muted over:bg-hover over:text-fg down:veil-pressed aria-expanded:bg-hover aria-expanded:text-fg aria-pressed:bg-selected aria-pressed:over:bg-selected aria-pressed:text-fg',
        outline:
          'border-line-strong text-fg over:bg-hover down:veil-pressed aria-expanded:bg-hover aria-pressed:bg-selected aria-pressed:over:bg-selected',
        danger:
          'border-line-strong text-error over:bg-error/10 down:veil-pressed aria-expanded:bg-error/10 [--spinner-head:var(--error-text)]',
        link: 'h-auto border-0 px-0 leading-normal font-normal text-fg underline-offset-3 over:underline',
      },
      full: { true: 'w-full' },
    },
  });

  const ICON = { md: 16, sm: 14, strip: 14, chip: 15 } as const;
</script>

<script lang="ts">
  import { cn } from '$lib/utils';
  import { ChevronDown } from './icons';
  import { ariaKeys } from './press';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import type { ButtonProps } from './types';

  let {
    ref = $bindable(null),
    variant = 'quiet',
    size = 'md',
    icon: Icon,
    leading,
    chevron = false,
    hint,
    full = false,
    busy = false,
    class: className,
    children,
    ...rest
  }: ButtonProps = $props();

  // As drawn, the account's chevron (in a chat's header and in a new chat) is a pixel larger.
  let chevronSize = $derived(
    size === 'md' || variant === 'quiet' || (size === 'chip' && leading !== undefined) ? 13 : 12,
  );
</script>

<Pressable
  bind:ref
  {busy}
  aria-keyshortcuts={ariaKeys(hint?.split(' '))}
  {...rest}
  class={cn(look({ size, variant, full }), className)}
>
  {#if busy}
    <Spinner />
  {:else if Icon}
    <Icon size={ICON[size]} class="shrink-0" />
  {:else}
    {@render leading?.()}
  {/if}
  {@render children?.()}
  {#if hint}
    <span class="text-caption leading-none font-medium opacity-65" aria-hidden="true">{hint}</span>
  {/if}
  {#if chevron}
    <ChevronDown size={chevronSize} class="shrink-0" />
  {/if}
</Pressable>
