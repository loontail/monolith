<script lang="ts">
  // A changed file: Git's letter, its type's icon, its name and folder, the lines it gained and lost,
  // and one action; `extra` ones before it show on the row that is pointed at or that the keys are
  // on, over its end, where its counts give way to them unseen and its words fade out before them
  // where they reach that far: nothing in the row moves or is cut again. At rest they take no room
  // and are clipped away. Its button is named by what it shows. In a list whose rows are selected
  // (`grid`) the row is a grid's `row` that says whether it is selected and carries the full name,
  // and the button and the actions each stand in a `gridcell`: a list box's option cannot hold
  // buttons.
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import { FADE_PX, fadeUnder } from './fadeUnder';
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
    compact = false,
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
   * would stand in the line: the counts under them give way unseen, the words fade out before them
   * where they reach that far. At rest they are clipped away whole (never only made clear, which
   * would draw them in a layer of their own over one under them); they are there, so Tab reaches
   * them and a screen reader reads them.
   */
  const SHOWN =
    '[clip-path:inset(50%)] group-hover/row:[clip-path:none] group-has-focus-visible/row:[clip-path:none]';
  /** The counts, while the extra actions stand over them. */
  const UNDER = 'group-hover/row:opacity-0 group-has-focus-visible/row:opacity-0';
  /**
   * Its words and counts while the extra actions stand over their end: they fade out before them,
   * unless the words end before the fade starts (`data-over-clear`): then they stay as sharp as at
   * rest.
   */
  const FADE =
    'not-data-over-clear:group-hover/row:fade-under not-data-over-clear:group-has-focus-visible/row:fade-under';
  /** Whether its words end before that fade, as the pointer or the keys come to the row (`fadeUnder`). */
  const fades = fadeUnder((row) => {
    const words = row.querySelector('[data-row-words]');
    const over = row.querySelector('[data-row-extras]');
    const mark = words?.parentElement;
    if (!words || !over || !mark) return null;
    return { mark, words, limit: over.getBoundingClientRect().left - FADE_PX, over };
  });
  /**
   * Its counts end where its words start from the other side (`--end`): a card's 14, or the 8 of a
   * card that is no card (a panel's, `--row-x`).
   */
  const END = '[--end:var(--row-x,var(--space-card))] pr-(--end)';
  let pad = $derived(action ? { row: 'pr-act-in', open: 'pr-1' } : { row: '', open: END });
  /**
   * How far the extra actions reach over the end of its words and counts, which ends 4 px before its
   * action (`pr-1`), or `--end` before the row's end, from where they stand 4 px in.
   */
  let over = $derived(
    action ? `${extras.length * BUTTON_PX - 4}px` : `calc(${extras.length * BUTTON_PX + 4}px - var(--end))`,
  );
  /** Lines gained or lost to say. */
  let counted = $derived(!binary && !!(added || removed));
</script>

{#snippet open()}
  <Pressable
    inset
    tabindex={tab}
    aria-current={!grid && selected ? 'true' : undefined}
    class={[
      'flex h-full min-w-0 flex-1 items-center gap-icon rounded-sm pl-[var(--row-x,var(--space-card))] text-left',
      pad.open,
    ]}
    {onclick}
    data-row-open
  >
    <StatusLetter {status} {from} to={name} />
    <FileTypeIcon {name} />
    <!-- Its words and counts, to the end of its room: the extra actions stand over that end. -->
    <span
      class={cn('flex min-w-0 flex-1 items-center gap-2.5', extras.length > 0 && FADE)}
      style:--over={extras.length > 0 ? over : undefined}
    >
      <span class="flex min-w-0 flex-1 items-baseline gap-source" data-row-words>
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
      {#if counted}
        <span
          class={cn('shrink-0 text-label whitespace-nowrap tabular-nums', extras.length > 0 && UNDER)}
          data-row-counts
        >
          {#if added}<span class="text-change-add">+{added}</span>{/if}
          {#if removed}<span class="text-change-del">−{removed}</span>{/if}
        </span>
      {/if}
    </span>
  </Pressable>
{/snippet}

{#snippet act(a: NonNullable<FileRowProps['action']>, more = false)}
  <!-- In the row's corner, as far from its end as from its top and foot (`act-in`, 3: a 30 px button
       in a row of 36): the row's 6 less those 3 (`nested-act-in`), one curve with the row's. Its keys'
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
    'group/row relative flex min-w-0 items-center rounded-sm corner-sm nested-act-in row-press',
    compact ? 'h-7' : 'h-row-card',
    pad.row,
    selected ? 'row-chosen' : 'row-hover',
    className,
  )}
  {...rest}
  {...grid ? { role: 'row', 'aria-selected': selected, 'aria-label': label } : {}}
  {@attach extras.length > 0 && fades}
>
  {#if grid}
    <div role="gridcell" class="flex h-full min-w-0 flex-1">{@render open()}</div>
    {#if extras.length > 0}
      <div
        role="none"
        class={cn(
          'absolute inset-y-0 flex items-center',
          action ? 'right-[calc(var(--space-control)+var(--space-act-in))]' : 'right-1',
          SHOWN,
        )}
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
        class={cn(
          'absolute inset-y-0 flex items-center',
          action ? 'right-[calc(var(--space-control)+var(--space-act-in))]' : 'right-1',
          SHOWN,
        )}
        data-row-extras
      >
        {#each extras as one (one.label)}{@render act(one, true)}{/each}
      </span>
    {/if}
    {#if action}{@render act(action)}{/if}
  {/if}
</div>
