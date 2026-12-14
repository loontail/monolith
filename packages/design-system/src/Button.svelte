<script lang="ts" module>
  import { tv } from './tv';

  // Every button with words. The 1 px border is always there, clear where a
  // look has none, so every button has an edge under forced colours; under glass it goes (the ring is
  // inside the box, theme.css `glass-*`). One padding holds in both looks: its words stand that far
  // from the edge under glass, a pixel further under forced colours. A running one keeps its width:
  // its spinner stands where the icon is, or the chevron, or over the words.
  const look = tv({
    // A label that can be too long is a `truncate` span on the font's own box: cut, its descenders stay
    // whole, and its capitals stand centred as the words of a button with no span do.
    base: 'inline-flex shrink-0 items-center justify-center rounded-md border border-transparent whitespace-nowrap select-none transition-colors [&>.truncate]:leading-font',
    variants: {
      size: {
        /** The one action a dialog is about, across its width ("Sign in with GitHub"). */
        lg: 'h-control-lg gap-2 px-4 text-base leading-font font-medium',
        md: 'h-control-md gap-1.5 px-3 text-base leading-font font-medium',
        sm: 'h-control-sm gap-1.5 px-2.5 text-label leading-font font-medium',
        strip: 'h-control gap-1.5 px-2.5 text-label leading-font font-medium',
        /** In an island's head of 44, in its corner: 6 from its top and foot (`Bar`). */
        head: 'h-control-md gap-1.5 px-2.5 text-label leading-font font-medium',
        chip: 'h-control gap-1.5 px-2 text-base leading-font font-normal',
      },
      variant: {
        // Off, a filled look is a ground a step off the card's, its words dim: seen as a button, not
        // taken for one that acts. Under glass: the main action is lit ink (`glass-ink`), the others
        // plates (`glass-plate`) raised out of whatever they stand on, a ghost one only under the
        // pointer (`glass-ghost`), latched on the chosen plate.
        primary:
          'bg-primary text-on-primary over:bg-primary-hover down:veil-pressed-primary disabled:disabled-fill data-why:disabled-fill forced-colors:over:text-[HighlightText] forced-colors:forced-color-adjust-none [--spinner-forced:Canvas] [--spinner-head:var(--on-primary)] [--spinner-track:var(--on-primary-track)] glass-ink',
        quiet:
          'bg-control text-fg over:veil-hover down:veil-pressed down:[--veil-under:var(--hover)] aria-expanded:veil-hover disabled:disabled-fill data-why:disabled-fill glass-plate',
        ghost:
          'text-muted over:bg-hover over:text-fg down:veil-pressed aria-pressed:bg-selected aria-pressed:over:bg-selected aria-pressed:text-fg glass-ghost',
        outline:
          'border-line-strong text-fg over:bg-hover down:veil-pressed aria-expanded:bg-hover aria-pressed:bg-selected aria-pressed:over:bg-selected glass-plate',
        // The button of a select: a field among fields, so it has a field's edge, and its
        // choice is written in 400; red, as a field's, where it says what is wrong (`aria-invalid`).
        select:
          'border-edge font-normal text-fg over:bg-hover down:veil-pressed aria-expanded:bg-hover aria-invalid:border-error glass-select',
        danger:
          'border-line-strong text-error over:bg-error-soft down:veil-pressed aria-expanded:bg-error-soft [--spinner-head:var(--error-text)] glass-danger',
        /** The answer of a dialog that loses something: red words on a soft red ground. */
        softDanger:
          'bg-error-soft text-error over:veil-hover down:veil-pressed disabled:disabled-fill data-why:disabled-fill [--spinner-head:var(--error-text)] glass-soft-danger',
        /** A ghost in red: a quiet Stop beside a view's title (the Agents panel). */
        ghostDanger:
          'text-error over:bg-hover down:veil-pressed [--spinner-head:var(--error-text)] glass-ghost-danger',
        /** What was just done, for a moment (SplitButton's Commit): green words on a soft green ground. */
        ok: 'bg-ok-soft text-ok disabled:text-ok glass-ok',
        /**
         * A control that reads as words (a chat's account): the text's colour with no plate at rest,
         * the plate under the pointer and while its menu is open.
         */
        words: 'text-fg over:bg-hover down:veil-pressed aria-expanded:bg-hover glass-ghost glass-open',
        /** Words that open something: the `link` look, flush with the text beside it. */
        link: 'link h-auto rounded-xs border-0 px-0 leading-normal font-normal',
      },
      full: { true: 'w-full' },
      /** A pill that starts with a round mark (a chat's account): the mark sits 4 px from its edge. */
      pill: { true: 'rounded-full pr-2.5 pl-1' },
      /** A ghost one keeps its look at rest while its menu is open. */
      steady: { true: '', false: '' },
      /**
       * Inset in a box's corner: the box's radius less the inset; `nested` takes it from where it stands
       * (theme.css `nested-*`: a pane's head).
       */
      corner: { '2xs': 'rounded-2xs', xs: 'rounded-xs', sm: 'rounded-sm', nested: 'rounded-nested' },
      /** Its words end 8 px before its end, not its size's 10. */
      tight: { true: 'pr-2' },
    },
    compoundVariants: [
      { variant: 'ghost', steady: false, class: 'aria-expanded:bg-hover aria-expanded:text-fg glass-open' },
    ],
    defaultVariants: { steady: false },
  });

  const ICON = { lg: 16, md: 16, sm: 14, strip: 14, head: 14, chip: 16 } as const;
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cn } from './base/utils';
  import { dialogFoot, inSettingRow } from './around';
  import { ChevronDown } from './icons';
  import Keys from './Keys.svelte';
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
    pill = false,
    steady = false,
    corner,
    tight = false,
    busy = false,
    why,
    disabled,
    class: className,
    children,
    ...rest
  }: ButtonProps = $props();

  // Every button's chevron is of one size, the smallest icon beside words.
  const chevronSize = 12;

  // The action of a dialog shows its keys once it can be used; until then its tooltip says why.
  const foot = dialogFoot();
  let waits = $derived(why !== undefined && why !== '');
  let keys = $derived(foot && (waits || disabled === true) ? undefined : hint);
  // In a settings row it is 24 high and 6 round: the last stands in the card's corner (`SettingRow`).
  const row = inSettingRow();
  let inRow = $derived(row && size !== 'lg' && variant !== 'link');
</script>

<Pressable
  bind:ref
  {busy}
  {why}
  {disabled}
  aria-keyshortcuts={ariaKeys(keys?.split(' '))}
  data-row-control={inRow ? '' : undefined}
  {...rest}
  class={cn(
    look({ size, variant, full, pill, steady, corner, tight }),
    inRow && (pill ? 'h-6' : 'h-6 rounded-sm'),
    className,
  )}
>
  {#if Icon}
    {#if busy}{@render spinner(ICON[size])}{:else}<Icon size={ICON[size]} class="shrink-0" />{/if}
  {:else if leading}
    {#if busy}{@render over(leading)}{:else}{@render leading()}{/if}
  {/if}
  {#if busy && !Icon && !leading && !chevron && children}
    {@render over(children)}
  {:else}
    {@render children?.()}
  {/if}
  {#if keys}<Keys keys={keys.split(' ')} size="sm" tone="inherit" aria-hidden="true" />{/if}
  {#if chevron}
    {#if busy && !Icon && !leading}
      {@render spinner(chevronSize)}
    {:else}
      <ChevronDown size={chevronSize} class="shrink-0" />
    {/if}
  {/if}
</Pressable>

{#snippet spinner(width: number)}
  <span class="grid shrink-0 place-items-center" style:width="{width}px"><Spinner /></span>
{/snippet}

<!-- Not seen, but still there: its width, and its part of the name. -->
{#snippet over(what: Snippet)}
  <span
    class="grid min-w-0 grid-cols-[minmax(0,auto)] items-center justify-items-center [gap:inherit] *:[grid-area:1/1]"
  >
    <span class="flex max-w-full min-w-0 items-center [gap:inherit] opacity-0">{@render what()}</span>
    <Spinner />
  </span>
{/snippet}
