<script lang="ts">
  // A changed file: Git's letter, its type's icon, its name and folder, the lines it gained and lost,
  // and one action; `extra` ones before it show on the row that is pointed at or that the keys are
  // on, over its counts, which give way to them unseen: nothing in the row moves or is cut again. Its
  // button is named by what it shows. In a list whose rows are selected (`grid`) the row is a grid's
  // `row` that says whether it is selected and carries the full name, and the button and the actions
  // each stand in a `gridcell`: a list box's option cannot hold buttons.
  import { cn } from '$lib/utils';
  import CutText from './CutText.svelte';
  import { FileTypeIcon } from './icons';
  import IconButton from './IconButton.svelte';
  import Pressable from './Pressable.svelte';
  import StatusLetter from './StatusLetter.svelte';
  import type { FileRowProps } from './types';
  import { setFlat } from './around';

  // An icon button in it is flat: a plate with a rim in a row would be an object on an object.
  setFlat();

  let {
    status,
    from,
    name,
    path,
    added,
    removed,
    binary = false,
    selected = false,
    grid = false,
    label,
    tab,
    action,
    extra,
    onclick,
    class: className,
    ...rest
  }: FileRowProps = $props();

  /** The actions shown on the row pointed at. */
  let extras = $derived(extra === undefined ? [] : Array.isArray(extra) ? extra : [extra]);

  /** An action's button, px (`IconButton` `md`). */
  const BUTTON_PX = 30;
  /**
   * The extra actions show only while the pointer is on the row or the keys brought the focus into
   * it, over its end, right before its action (4 px from the row's end where it has none), as they
   * would stand in the line: what is under them, the counts, gives way unseen. Unseen they are there,
   * so Tab reaches them and a screen reader reads them.
   */
  const SHOWN = 'opacity-0 group-hover/row:opacity-100 group-has-focus-visible/row:opacity-100';
  /** The counts, while the extra actions stand over them. */
  const UNDER = 'group-hover/row:opacity-0 group-has-focus-visible/row:opacity-0';
  /**
   * The room the counts keep while there are extra actions, px: the words before them end where the
   * actions start (the counts end 4 px further in than the actions do, after a gap of 10).
   */
  let under = $derived(extras.length * BUTTON_PX - 14);
  /**
   * Its counts end where its words start from the other side: a card's 14, its border's pixel in
   * (none under glass), or the 8 of a card that is no card (a panel's, `--row-x`).
   */
  const END = 'pr-[var(--row-x,13px)] glass:pr-[var(--row-x,14px)]';
  let pad = $derived(action ? { row: 'pr-1', open: 'pr-1' } : { row: '', open: END });
  /** Lines gained or lost to say. */
  let counted = $derived(!binary && !!(added || removed));
</script>

{#snippet open()}
  <Pressable
    inset
    tabindex={tab}
    aria-current={!grid && selected ? 'true' : undefined}
    class={[
      'flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-sm pl-[var(--row-x,13px)] text-left glass:pl-[var(--row-x,14px)]',
      pad.open,
    ]}
    {onclick}
    data-row-open
  >
    <StatusLetter {status} {from} to={name} />
    <FileTypeIcon {name} />
    <span class="flex min-w-0 flex-1 items-baseline gap-[7px]">
      <!-- The folder takes only what the name leaves: it gives way first, by whole names from its
           start, the name once it is gone. Cut, it stands right after the name ("…/chat/dock"). -->
      <CutText text={name} tip class="flex-[0_1_auto]" />
      {#if path}<CutText
          text={path}
          at="start"
          align="start"
          tip
          class="flex-[1_1_0%] text-label text-muted"
        />{/if}
    </span>
    {#if counted || extras.length > 0}
      <!-- With extra actions it keeps their room, at the line's end, so they never stand over words. -->
      <span
        class={cn(
          'shrink-0 text-label whitespace-nowrap tabular-nums',
          extras.length > 0 && ['text-right', UNDER],
        )}
        style:min-width={extras.length > 0 ? `${under}px` : undefined}
        data-row-counts
      >
        {#if counted && added}<span class="text-change-add">+{added}</span>{/if}
        {#if counted && removed}<span class="text-change-del">−{removed}</span>{/if}
      </span>
    {/if}
  </Pressable>
{/snippet}

{#snippet act(a: NonNullable<FileRowProps['action']>, more = false)}
  <!-- In the row's corner, 4 px from its end as from its top and foot: the row's 6 less those 4, never
       under the scale's least (`nested-1`), so 3, as at a card's corner (5 px into its 8). Its keys'
       ring is drawn inside it, as the row's is. -->
  <IconButton
    label={a.label}
    icon={a.icon}
    iconSize={16}
    corner="nested"
    class="focus-inset"
    data-row-action
    tabindex={tab}
    busy={a.busy}
    why={a.why}
    onclick={a.onclick}
    data-row-extra={more || undefined}
  />
{/snippet}

<!-- Chosen, the chosen plate, as a file of the Files tree beside it: its list stands inside the
     pane's sides, so a band would end in the air. Pressed, it is pressed as every row of a list is
     (`row-press`), not while its action or an extra one is: its body (`data-row-open`) is the row's own. -->
<div
  class={cn(
    'group/row relative flex h-[38px] min-w-0 items-center rounded-sm corner-sm nested-1 row-press',
    pad.row,
    selected ? 'row-chosen' : 'row-hover',
    className,
  )}
  {...rest}
  {...grid ? { role: 'row', 'aria-selected': selected, 'aria-label': label } : {}}
>
  {#if grid}
    <div role="gridcell" class="flex h-full min-w-0 flex-1">{@render open()}</div>
    {#if extras.length > 0}
      <div
        role="none"
        class={cn('absolute inset-y-0 flex items-center', action ? 'right-[34px]' : 'right-1', SHOWN)}
        data-row-extras
      >
        {#each extras as one (one.label)}
          <div role="gridcell" class="flex">{@render act(one, true)}</div>
        {/each}
      </div>
    {/if}
    {#if action}<div role="gridcell" class="flex shrink-0">{@render act(action)}</div>{/if}
  {:else}
    {@render open()}
    {#if extras.length > 0}
      <span
        class={cn('absolute inset-y-0 flex items-center', action ? 'right-[34px]' : 'right-1', SHOWN)}
        data-row-extras
      >
        {#each extras as one (one.label)}{@render act(one, true)}{/each}
      </span>
    {/if}
    {#if action}{@render act(action)}{/if}
  {/if}
</div>
