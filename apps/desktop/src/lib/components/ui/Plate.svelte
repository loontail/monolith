<script lang="ts">
  // A soft plate of the row under the composer's field, on the field's own ground: a setting that
  // opens its menu ("Opus 5.5 · Medium", "Ask first") or, with `pressed`, a switch with a ring that
  // fills when it is on ("Ultracode"); one picked on that cannot be on here holds a dot in its ring.
  // Words only: no icon. A running one has its spinner in the
  // chevron's place (a switch: in its ring's). `attention` is the calm amber of a setting that never
  // asks.
  import type { Attachment } from 'svelte/attachments';
  import { cn } from '$lib/utils';
  import { ChevronDown } from './icons';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import type { PlateProps } from './types';

  let {
    ref = $bindable(null),
    detail,
    later = false,
    tone,
    chevron = false,
    compact = false,
    held = false,
    cut = $bindable(false),
    pressed,
    busy = false,
    class: className,
    children,
    ...rest
  }: PlateProps = $props();

  let toggle = $derived(pressed !== undefined);

  // Whether the words show less than they hold: then the caller's tooltip says them.
  let nameCut = $state(false);
  let detailCut = $state(false);
  $effect(() => {
    cut = nameCut || detailCut;
  });
  const watch =
    (set: (value: boolean) => void): Attachment<HTMLElement> =>
    (el) => {
      const look = () => set(el.scrollWidth > el.clientWidth);
      look();
      if (typeof ResizeObserver === 'undefined') return;
      const sizes = new ResizeObserver(look);
      sizes.observe(el);
      return () => {
        sizes.disconnect();
        set(false);
      };
    };
</script>

<Pressable
  bind:ref
  {pressed}
  {busy}
  {...rest}
  class={cn(
    'group/plate relative inline-flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-md text-label leading-none whitespace-nowrap surface-card transition-colors select-none over:veil-hover over:text-fg down:veil-pressed aria-expanded:bg-selected aria-expanded:text-fg',
    toggle ? 'text-muted aria-pressed:bg-selected aria-pressed:text-fg' : 'text-nav',
    toggle && compact ? 'px-2.5' : toggle ? 'pr-[11px] pl-2.5' : 'pr-[9px] pl-2.5',
    tone === 'attention' && 'plate-attention',
    className,
  )}
>
  {#if toggle}
    {#if busy}
      <span class="grid size-2 shrink-0 place-items-center"><Spinner size={9} /></span>
    {:else}
      <span class={cn('ring size-2 shrink-0 rounded-full', held && 'held')} aria-hidden="true"></span>
    {/if}
  {/if}
  <span
    class={cn('min-w-0 truncate leading-normal', toggle && compact && 'sr-only')}
    {@attach watch((v) => (nameCut = v))}
  >
    {@render children?.()}
  </span>
  {#if detail}
    <span class="-mx-px shrink-0 text-faint" aria-hidden="true">·</span>
    <span
      class="min-w-0 shrink-[2] truncate leading-normal text-muted group-aria-expanded/plate:text-fg"
      {@attach watch((v) => (detailCut = v))}
    >
      {detail}
    </span>
  {/if}
  {#if later}
    <span class="later -mr-px ml-px size-1.5 shrink-0 rounded-full" aria-hidden="true"></span>
  {/if}
  {#if chevron}
    {#if busy}
      <span class="grid w-3 shrink-0 place-items-center"><Spinner size={9} /></span>
    {:else}
      <ChevronDown size={12} class="plate-chevron shrink-0 text-faint" />
    {/if}
  {/if}
</Pressable>

<style>
  /* The ring of a switch: hollow while it is off, filled while it is on. */
  .ring {
    box-shadow: inset 0 0 0 1.5px var(--fg-faint);
  }
  :global([aria-pressed='true']) > .ring {
    background-color: var(--fg);
    box-shadow: none;
  }
  .held {
    background-image: radial-gradient(circle, var(--fg-muted) 0 1.5px, transparent 2px);
  }
  .later {
    background-color: var(--fg-muted);
  }
  /* Amber over the field's ground, so the plate reads as one of the row. */
  :global(.plate-attention) {
    background-color: color-mix(in srgb, var(--attention-fill) 13%, var(--card));
    color: var(--attention-text);
  }
  :global(.plate-attention) > :global(.plate-chevron) {
    color: inherit;
    opacity: 0.7;
  }
  @media (forced-colors: active) {
    .ring {
      box-shadow: inset 0 0 0 1.5px CanvasText;
    }
    :global([aria-pressed='true']) > .ring {
      background-color: CanvasText;
    }
    .held {
      background-image: radial-gradient(circle, CanvasText 0 1.5px, transparent 2px);
    }
    .later {
      background-color: CanvasText;
    }
  }
</style>
