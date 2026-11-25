<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'flex w-full min-w-0 items-center rounded-sm px-2.5 text-left',
    variants: {
      size: { nav: 'h-[30px] gap-[9px]', master: 'h-12 gap-[11px]', add: 'h-10 gap-[11px]' },
      tone: { nav: 'text-nav', muted: 'text-muted', faint: 'text-faint', error: 'text-error' },
      selected: {
        true: 'bg-selected text-fg',
        false: 'over:bg-hover over:text-fg',
      },
      strong: { true: 'font-semibold text-fg' },
    },
    compoundVariants: [{ tone: 'error', class: 'over:text-error' }],
  });
</script>

<script lang="ts">
  // A place to go to: the rows of the side bar and of the settings menu.
  import { cn } from '$lib/utils';
  import CountBadge from './CountBadge.svelte';
  import { ChevronDown, ChevronRight } from './icons';
  import { ariaKeys } from './press';
  import Pressable from './Pressable.svelte';
  import StateMark from './StateMark.svelte';
  import { fullText } from './text';
  import type { NavRowProps } from './types';

  let {
    icon: Icon,
    iconSize = 16,
    mark,
    leading,
    label,
    trailing,
    keys,
    count,
    selected = false,
    indent,
    strong = false,
    disclosure,
    tone = 'nav',
    class: className,
    ...rest
  }: NavRowProps = $props();

  let Chevron = $derived(disclosure === 'open' ? ChevronDown : ChevronRight);
</script>

<Pressable
  inset
  aria-current={selected ? 'page' : undefined}
  aria-expanded={disclosure ? disclosure === 'open' : undefined}
  aria-keyshortcuts={ariaKeys(keys?.split(' '))}
  class={cn(look({ size: 'nav', tone, selected, strong }), className)}
  style={indent === undefined ? undefined : `padding-left: ${indent}px`}
  {...rest}
>
  {#if disclosure}<Chevron size={13} class="shrink-0 text-muted" />{/if}
  {#if leading}
    <span class="flex shrink-0">{@render leading()}</span>
  {:else if mark}
    <StateMark state={mark} class="w-3" />
  {:else if Icon}
    <Icon size={iconSize} class="shrink-0 text-muted" />
  {/if}
  <span class="min-w-0 flex-1 truncate" use:fullText>{label}</span>
  {@render trailing?.()}
  {#if keys}
    <span class="shrink-0 text-caption font-normal text-faint" aria-hidden="true">{keys}</span>
  {/if}
  {#if count}<CountBadge value={count} label={String(count)} />{/if}
</Pressable>
