<script lang="ts">
  // A soft plate of the row under the composer's field, on the field's own ground: a setting that
  // opens its menu ("Opus 5.5 · Extra high · Ultracode", "Ask first"). Words only: no icon. A
  // running one has its spinner in the chevron's place. `attention` is the calm amber of a setting
  // that never asks, a step stronger while its menu is open.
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
    cut = $bindable(false),
    busy = false,
    class: className,
    children,
    ...rest
  }: PlateProps = $props();

  let details = $derived(detail === undefined ? [] : typeof detail === 'string' ? [detail] : detail);

  // Whether the words show less than they hold: then the caller's tooltip says them.
  let nameCut = $state(false);
  let detailCut = $state<boolean[]>([]);
  $effect(() => {
    cut = nameCut || detailCut.some(Boolean);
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
  {busy}
  {...rest}
  class={cn(
    'group/plate relative inline-flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-md pr-[9px] pl-2.5 text-label leading-none whitespace-nowrap text-nav surface-card transition-colors select-none over:veil-hover over:text-fg down:veil-pressed aria-expanded:bg-selected aria-expanded:text-fg',
    tone === 'attention' && 'plate-attention',
    className,
  )}
>
  <span class="min-w-0 truncate leading-normal" {@attach watch((v) => (nameCut = v))}>
    {@render children?.()}
  </span>
  {#each details as part, i (i)}
    <span class="-mx-px shrink-0 text-faint" aria-hidden="true">·</span>
    <span
      class="min-w-0 shrink-[2] truncate leading-normal text-muted group-aria-expanded/plate:text-fg"
      {@attach watch((v) => (detailCut[i] = v))}
    >
      {part}
    </span>
  {/each}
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
  .later {
    background-color: var(--fg-muted);
  }
  /* Amber over the field's ground, so the plate reads as one of the row. */
  :global(.plate-attention) {
    background-color: color-mix(in srgb, var(--attention-fill) 13%, var(--card));
    color: var(--attention-text);
  }
  /* Its menu is open: a step stronger, still amber. */
  :global(.plate-attention[aria-expanded='true']) {
    background-color: color-mix(in srgb, var(--attention-fill) 22%, var(--card));
    color: var(--attention-text);
  }
  :global(.plate-attention) > :global(.plate-chevron) {
    color: inherit;
    opacity: 0.7;
  }
  @media (forced-colors: active) {
    .later {
      background-color: CanvasText;
    }
  }
</style>
