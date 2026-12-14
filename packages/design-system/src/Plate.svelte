<script lang="ts">
  // A soft plate of the rail under the composer's card, on a control's ground (under glass a plate
  // raised out of the ground it stands on, theme.css `glass-plate`): a setting that opens its menu
  // ("Opus 5.5 · Extra high · Ultracode", "Ask first"). Words only: no icon, but for
  // one. A setting that never asks (`attention`, Bypass) starts with the shield-off sign in amber,
  // its ground and words as calm as the others': the sign says it, and coloured words would fringe
  // where Windows draws text, a line does not. A running one has its spinner in the chevron's place.
  // Its details give way first, each cut with its ellipsis against its words (CutText) while a few of
  // its letters fit; where they do not, it goes with the dot before it, the later ones first.
  import type { Attachment } from 'svelte/attachments';
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import { ChevronDown, ShieldOff } from './icons';
  import { whenShown } from './keptView';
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
  /** A detail went, with its dot. */
  let detailGone = $state(false);
  $effect(() => {
    cut = nameCut || detailGone || details.some((_, i) => detailCut[i]);
  });
  const watch =
    (set: (value: boolean) => void): Attachment<HTMLElement> =>
    (el) => {
      // In a view kept behind another tab, once it shows: a read there lays out what is skipped.
      let waiting = () => {};
      const look = () => {
        waiting();
        waiting = whenShown(el, () =>
          set(el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight),
        );
      };
      look();
      if (typeof ResizeObserver === 'undefined') return waiting;
      const sizes = new ResizeObserver(look);
      sizes.observe(el);
      return () => {
        sizes.disconnect();
        waiting();
        set(false);
      };
    };
</script>

<Pressable
  bind:ref
  {busy}
  {...rest}
  class={cn(
    'group/plate relative inline-flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-md bg-control pr-2 pl-2.5 text-label leading-font whitespace-nowrap text-fg transition-colors select-none over:veil-hover down:veil-pressed aria-expanded:bg-selected forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-[ButtonBorder] forced-colors:outline-solid glass-plate',
    tone === 'attention' && 'pl-2',
    className,
  )}
>
  {#if tone === 'attention'}
    <ShieldOff size={14} class="shrink-0 text-attention" />
  {/if}
  <span class="min-w-0 truncate leading-font" {@attach watch((v) => (nameCut = v))}>
    {@render children?.()}
  </span>
  {#if details.length > 0}
    <!-- The details on one line, each with its dot, the plate's gap before it its own: one is cut
         down to its first letters and its ellipsis (3em with its dot), and where even those do not
         fit it wraps to a line under, which is not shown. The empty first item (`before`) keeps the
         first detail off the shown line too: a line holds what does not fit only when it is alone. -->
    <span
      class="-ms-1.5 flex h-[1lh] min-w-0 shrink-[999] flex-wrap overflow-hidden before:h-full before:content-['']"
      {@attach watch((v) => (detailGone = v))}
      data-plate-details
    >
      {#each details as part, i (i)}
        <span class="flex max-w-max min-w-0 grow basis-[3em] items-center gap-1.5 ps-1.5" data-plate-detail>
          <span class="-mx-px shrink-0 text-faint" aria-hidden="true">·</span>
          <CutText
            text={part}
            bind:cut={() => detailCut[i] ?? false, (v) => (detailCut[i] = v)}
            class="leading-font text-muted group-aria-expanded/plate:text-fg"
          />
        </span>
      {/each}
    </span>
  {/if}
  {#if later}
    <span class="later -mr-px ml-px size-1.5 shrink-0 rounded-full" aria-hidden="true"></span>
  {/if}
  {#if chevron}
    {#if busy}
      <span class="grid w-3 shrink-0 place-items-center"><Spinner size={9} /></span>
    {:else}
      <ChevronDown size={12} class="shrink-0 text-faint" />
    {/if}
  {/if}
</Pressable>

<style>
  .later {
    background-color: var(--fg-muted);
  }
  @media (forced-colors: active) {
    .later {
      background-color: CanvasText;
    }
  }
</style>
