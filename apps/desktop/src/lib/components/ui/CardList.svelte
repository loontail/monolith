<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    slots: {
      root: 'min-w-0',
      head: 'flex items-center',
      name: 'min-w-0 truncate',
      action: 'flex shrink-0 items-center',
      fold: 'flex min-h-control-sm min-w-0 items-center gap-2.5 rounded-sm text-left',
      card: '',
    },
    variants: {
      density: {
        // A ghost button's words end on the panel's line, its padding out.
        panel: { root: 'gap-2', head: 'min-h-control-sm gap-2', action: 'has-[>.glass-ghost]:-mr-2.5' },
        // The label starts at the card's edge; a ghost button's words end there, its border and
        // padding out.
        page: { root: 'gap-2', head: 'min-h-control gap-[9px]', action: '-mr-2.5' },
        // Its label's line 20 px, so the card under it stands on whole pixels.
        settings: { root: 'gap-2', head: 'min-h-5 gap-2 leading-name', action: '-mr-2.5' },
      },
      tone: { strong: { name: 'font-semibold' }, plain: { name: 'font-normal' } },
      folds: { true: { head: 'pl-0' } },
      // What stands beside the label gives way to it: the label stays whole.
      beside: { true: { name: 'shrink-0' } },
      // A section (`group-section`): its head the section's first row, 30 high inside its 2 px, the
      // label on the panel's 16 px line; a ghost with words at its end fills that row's height, a
      // plate as its rows are, its words ending on the same line from the other side (`-mr-2` here,
      // 8 px of its own); a control that is a well (the list or tree of a commit's files) makes it 34,
      // 6 px from the section's top and end. Its rows stand 2 px under it; folded, its label alone.
      section: {
        true: {
          root: 'group-section gap-0',
          head: 'h-row gap-2 px-2 leading-name has-[[role=radiogroup]]:h-[34px]',
          fold: 'h-row min-h-0 pl-2',
          action: 'has-[>.glass-ghost]:-mr-2 has-[>.glass-ghost]:self-stretch has-[[role=radiogroup]]:-mr-1',
          card: 'mt-0.5',
        },
        false: {
          root: 'grid grid-cols-[minmax(0,1fr)] content-start',
          card: 'overflow-hidden rounded-md border border-line surface-card has-[textarea[data-bare]:not(:focus)]:border-edge has-[textarea[data-bare]:focus]:border-edge-focus keys:has-[textarea[data-bare]:focus]:border-focus [&>*+*]:border-t [&>*+[data-attached]]:border-t-0',
        },
      },
      fills: {
        true: {
          root: 'flex min-h-0 flex-col [&>:not([data-card])]:shrink-0',
          // Its rows scrolled away from their top (`data-rows-scrolled`) end on a line at its top,
          // from one side of the pane to the other (the card stands 8 px in), as under a pane's head.
          card: "relative isolate flex min-h-0 flex-col [&>:not([data-fill])]:shrink-0 data-rows-scrolled:before:pointer-events-none data-rows-scrolled:before:absolute data-rows-scrolled:before:-inset-x-2 data-rows-scrolled:before:top-0 data-rows-scrolled:before:z-sticky data-rows-scrolled:before:border-t data-rows-scrolled:before:border-line data-rows-scrolled:before:content-['']",
        },
      },
    },
    compoundVariants: [
      // A section's fold is its head's first 2 px in: the button, a plate as its rows are, starts
      // where they do, its chevron in a 16 px slot on the 16 px line and the label where the rows'
      // words are.
      { section: true, folds: true, class: { head: 'pl-0 pr-2' } },
    ],
  });
</script>

<script lang="ts">
  // A label and a bordered list under it: what panels, pages and settings
  // are made of. The rows are split by a line; what belongs to the row above it is not. A card that
  // holds a bare text area is that field: its border is a field's edge and shows the focus. On a
  // page and in Settings the action at the head's end is a ghost button, whose words end at the
  // card's edge as the label starts at it.
  //
  // One that fills is as high as it is given: its card shrinks to that and its rows scroll in their
  // scroller (the card's child `data-fill`). It does not shrink past its head and `fill` px of its
  // rows, or all of them where they take less: there the panel it stands in scrolls instead. What
  // scrolled out of it at its top ends on a line there, as what passes under a pane's head does.
  //
  // In a panel's body with sections (`PanelBody` `sections`) it is a section on the island's ground:
  // its label, its figures and its action over its rows, which have no card of their own, a line
  // between it and a section before it; one that fills scrolls under its head and fades out where it
  // has more (`scrollFade`), no line. A card that is a field (a commit message) is no section
  // (`section={false}`).
  import { cn } from '$lib/utils';
  import { sectioned, setSections } from './around';
  import CutText from './CutText.svelte';
  import { ChevronRight } from './icons';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import { scrollFade } from './scrollFade';
  import StateMark from './StateMark.svelte';
  import type { CardListProps } from './types';

  let {
    label,
    labelTone,
    action,
    hint,
    beside,
    note,
    fold = false,
    open = $bindable(true),
    onfold,
    mark,
    busy = false,
    fill,
    section = sectioned(),
    density = 'panel',
    class: className,
    children,
    ...rest
  }: CardListProps = $props();

  const id = $props.id();
  // Nothing in a group of rows is a section again.
  setSections(false);

  let s = $derived(
    look({
      density,
      tone: labelTone ?? (density === 'settings' ? 'plain' : 'strong'),
      folds: fold,
      beside: Boolean(beside),
      fills: fill !== undefined,
      section,
    }),
  );

  function turn() {
    if (onfold) onfold(!open);
    else open = !open;
  }

  let root = $state<HTMLElement>();
  /** Of one that fills: the height it does not shrink past, px. */
  let least = $state<number | null>(null);
  /** Of one that fills: its rows are scrolled away from their top. */
  let scrolled = $state(false);
  // Of one that fills: its scroller, and the least it does not shrink past, read only once a layout
  // is done (a size observer's report), never right after its rows change: a long list that draws
  // the rows that are seen changes them at every few px of a scroll, and reading a layout then makes
  // the browser do it at once, for each change. What it is made of is watched for a change of size:
  // what stands over the scroller (its head, a note), what is in it (its rows, whose box keeps its
  // size while the rows drawn in it change) and what stands under it. Whether its rows are scrolled
  // is read once a frame.
  $effect(() => {
    const box = root;
    const rows = fill;
    if (!box || rows === undefined) return;
    const fades = section;
    let scroller: HTMLElement | null = null;
    /** The end of the fade of a section's scroller. */
    let unfade: (() => void) | undefined;
    /** What over, in and under the scroller is watched for its size. */
    let watched = new Set<Element>();
    let frame = 0;
    const measure = () => {
      frame = 0;
      scrolled = (scroller?.scrollTop ?? 0) > 0;
      least = scroller ? leastOf(box, scroller, rows) : null;
    };
    const sizes = new ResizeObserver(() => {
      least = scroller ? leastOf(box, scroller, rows) : null;
    });
    const turned = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        scrolled = (scroller?.scrollTop ?? 0) > 0;
      });
    };
    const watch = () => {
      const found = box.querySelector<HTMLElement>(':scope > [data-card] > [data-fill]');
      if (found !== scroller) {
        scroller?.removeEventListener('scroll', turned);
        unfade?.();
        scroller = found;
        scroller?.addEventListener('scroll', turned, { passive: true });
        // In a section what it has past its ends fades out under the head and at the foot.
        const stop = fades && found ? scrollFade(found) : undefined;
        unfade = typeof stop === 'function' ? stop : undefined;
      }
      const card = scroller?.parentElement ?? null;
      const parts = scroller ? [...box.children, ...(card?.children ?? []), ...scroller.children] : [];
      const now = new Set(parts.filter((part) => part !== card && part !== scroller));
      for (const part of watched) if (!now.has(part)) sizes.unobserve(part);
      for (const part of now) if (!watched.has(part)) sizes.observe(part);
      watched = now;
      // With nothing to watch it is read once, at the next frame.
      if (watched.size === 0) {
        if (frame) cancelAnimationFrame(frame);
        frame = requestAnimationFrame(measure);
      } else turned();
    };
    // Only a change of what it is made of finds it again: the card, the scroller, their neighbours
    // or the scroller's own children, not the rows deeper in it.
    const kids = new MutationObserver((records) => {
      if (records.some((r) => r.target === box || r.target === scroller || r.target.parentNode === box))
        watch();
    });
    kids.observe(box, { childList: true, subtree: true });
    watch();
    return () => {
      sizes.disconnect();
      kids.disconnect();
      if (frame) cancelAnimationFrame(frame);
      scroller?.removeEventListener('scroll', turned);
      unfade?.();
    };
  });

  /**
   * What stands over the scroller, `rows` px of what it holds (all where that is less), what is under
   * it: a section's foot too.
   */
  function leastOf(box: HTMLElement, scroller: HTMLElement, rows: number): number {
    const card = scroller.parentElement;
    const style = getComputedStyle(box);
    let under =
      (card?.clientTop ?? 0) +
      (parseFloat(style.paddingBottom) || 0) +
      (parseFloat(style.borderBottomWidth) || 0);
    for (let at = scroller.nextElementSibling; at instanceof HTMLElement; at = at.nextElementSibling)
      under += at.offsetHeight;
    const over = scroller.getBoundingClientRect().top - box.getBoundingClientRect().top;
    return Math.ceil(over + Math.min(scroller.scrollHeight, rows) + under);
  }
</script>

<section
  bind:this={root}
  class={cn(s.root(), className)}
  style:min-height={least === null ? undefined : `${least}px`}
  aria-labelledby={label ? id : undefined}
  data-group-section={section || undefined}
  {...rest}
>
  {#if label}
    <div class={s.head()}>
      {#if fold}
        <Pressable
          class={s.fold()}
          aria-expanded={open}
          aria-controls={open ? `${id}-card` : undefined}
          onclick={turn}
        >
          <!-- In a 16 px slot, as a row's icon: the label stands where the rows' words do. -->
          <span class="grid size-4 shrink-0 place-items-center">
            <ChevronRight size={14} class="chevron-turn" data-open={open || undefined} />
          </span>
          <CutText {id} text={label} tip class={s.name()} />
          {#if mark && mark !== 'none'}<StateMark state={mark} class="-ml-0.5" />{/if}
        </Pressable>
      {:else}
        <CutText {id} text={label} tip class={s.name()} />
        {#if mark && mark !== 'none'}<StateMark state={mark} class="-ml-0.5" />{/if}
      {/if}
      {#if beside}<span
          class="flex min-w-0 items-center gap-1 overflow-hidden text-label whitespace-nowrap text-muted"
        >
          {@render beside()}
        </span>{/if}
      {#if busy}<Spinner />{/if}
      {#if hint || action}
        <span class="min-w-2 flex-1"></span>
        {#if hint}<span class="shrink-0 pe-card-in text-label text-muted">{hint}</span>{/if}
        {#if action}<span class={s.action()}>{@render action()}</span>{/if}
      {/if}
    </div>
  {/if}
  {@render note?.()}
  {#if !fold || open}
    <div
      id="{id}-card"
      data-card
      data-rows-scrolled={(fill !== undefined && scrolled && !section) || undefined}
      class={s.card()}
    >
      {@render children()}
    </div>
  {/if}
</section>
