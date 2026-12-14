<script lang="ts" module>
  import { tv } from './tv';

  // Its sides (`--row-side`): a card's 14 to the words, or the 8 of a card that is no card (a
  // panel's, `--row-x`), whose rows reach 8 px from its edges.
  const SIDES = '[--row-side:var(--row-x,var(--space-card))] px-(--row-side)';

  const look = tv({
    slots: {
      root: 'relative flex min-w-0 items-center',
      text: 'grid min-w-0 flex-1',
      value: 'max-w-[50%] shrink-0 truncate text-right text-muted tabular-nums',
      icon: 'grid w-4 shrink-0 place-items-center text-muted',
    },
    variants: {
      size: {
        // 56: its name's line of 20 over a second of 18, in its middle.
        two: {
          root: `min-h-row-card-2 gap-icon py-card-y ${SIDES}`,
          text: 'leading-name',
          value: 'text-row',
        },
        one: { root: `min-h-row-card gap-icon py-card-y ${SIDES}`, text: 'leading-name', value: 'text-row' },
        compact: { root: `min-h-row-card gap-icon ${SIDES}`, value: 'text-label' },
        /** A row of a list in a popover (webi, webn): a menu's row, its words as the popover's. */
        popover: { root: 'min-h-row gap-icon ps-row-x pe-row-end text-base', value: 'text-label' },
      },
    },
  });
</script>

<script lang="ts">
  // A thing in a card: a mark or an icon, its name over a second line, and at the right a value, a
  // status or a chevron. A line of words that does not fit is cut with its ellipsis against them
  // (CutText), whole in its tooltip while it is, unless the row has a tooltip of its own (`why`).
  import { cn } from './base/utils';
  import CutParts from './CutParts.svelte';
  import CutText from './CutText.svelte';
  import { ChevronDown, ChevronRight, FileTypeIcon } from './icons';
  import RadioItem from './RadioItem.svelte';
  import RadioMark from './RadioMark.svelte';
  import RowFrame from './RowFrame.svelte';
  import Spinner from './Spinner.svelte';
  import StateMark from './StateMark.svelte';
  import { fullText } from './text';
  import { toneText } from './tone';
  import type { ItemRowProps } from './types';
  import { setFlat } from './around';

  // An icon button in it is flat: a plate with a rim in a row would be an object on an object.
  setFlat();

  let {
    size,
    mark,
    icon: Icon,
    iconSize = 16,
    file,
    leading,
    title,
    mono = false,
    source,
    detail,
    detailTone = 'muted',
    value,
    valueNote,
    status,
    trailing,
    detailLines = 1,
    chevron,
    hasKids = false,
    option,
    busy = false,
    class: className,
    ...rest
  }: ItemRowProps = $props();

  let s = $derived(look({ size: size ?? (detail ? 'two' : 'one') }));
  /** The note stands under the value where the row has two lines. */
  let stacked = $derived((size ?? (detail ? 'two' : 'one')) === 'two');
  let Chevron = $derived(chevron === 'down' ? ChevronDown : ChevronRight);
  /** Where the second line is cut: at its end, or at the end of its second line. */
  let cut = $derived(detailLines === 2 ? 'line-clamp-2' : 'truncate');
  /** Its cut words name themselves in a tooltip, unless the row's own says why it is off. */
  let tip = $derived(!rest.why);
  /** A running row turns where its mark or its icon is, else at the right. */
  let turns = $derived(busy && !leading && (mark !== undefined || Icon !== undefined));
</script>

{#if option === undefined}
  <RowFrame {...rest} {busy} class={cn(s.root(), className)}>{@render content(null)}</RowFrame>
{:else}
  <RadioItem
    {...rest}
    {busy}
    value={option}
    class={cn('focus-inset w-full text-left over:bg-hover', s.root(), className)}
  >
    {#snippet children({ checked })}{@render content(checked)}{/snippet}
  </RadioItem>
{/if}

{#snippet content(checked: boolean | null)}
  {#if checked !== null}<RadioMark {checked} />{/if}
  {#if leading}
    <span class="flex shrink-0">{@render leading()}</span>
  {:else if turns}
    <span class="grid size-4 shrink-0 place-items-center"><Spinner /></span>
  {:else if mark}
    <StateMark state={mark} />
  {:else if file}
    <span class={s.icon()}><FileTypeIcon name={file.name} folder={file.folder} /></span>
  {:else if Icon}
    <span class={s.icon()}><Icon size={iconSize} /></span>
  {/if}
  <!-- Its words: what a row shows over its end under the pointer fades them there (`fade-under`). -->
  <span class={s.text()} data-item-text>
    {#if typeof title !== 'string'}
      <span class={cn('truncate', mono && 'mono')} use:fullText>
        {@render title()}{#if source}<span class="ms-source font-sans text-label text-muted">
            {source}
          </span>{/if}
      </span>
    {:else if source}
      <!-- Where it comes from gives way before its name. -->
      <span class="flex min-w-0 items-baseline gap-source">
        <CutText text={title} {tip} class={mono ? 'mono' : undefined} />
        <CutText text={source} {tip} class="shrink-[999] font-sans text-label text-muted" />
      </span>
    {:else}
      <CutText text={title} {tip} class={mono ? 'mono' : undefined} />
    {/if}
    {#if typeof detail === 'string' && detailLines === 1}
      <CutText text={detail} {tip} class={cn('text-row leading-line', toneText[detailTone])} />
    {:else if typeof detail === 'string'}
      <span class={cn(cut, 'text-row leading-line', toneText[detailTone])} use:fullText>{detail}</span>
    {:else if detail}
      <span class={cn(cut, 'text-row leading-line', toneText[detailTone])} use:fullText>
        {@render detail()}
      </span>
    {/if}
  </span>
  {#if value !== undefined}
    {#if valueNote && stacked}
      <span class={cn(s.value(), 'grid justify-items-end leading-name')} data-value>
        <CutText text={value} {tip} class="max-w-full" />
        <CutText
          text={valueNote}
          {tip}
          class="max-w-full text-label leading-line text-faint"
          data-value-note
        />
      </span>
    {:else if valueNote}
      <CutParts
        parts={[{ text: value }, { text: ` · ${valueNote}`, class: 'text-faint' }]}
        {tip}
        class={s.value()}
        data-value
      />
    {:else}
      <CutText text={value} {tip} class={s.value()} data-value />
    {/if}
  {/if}
  {#if status}
    <CutText text={status.text} {tip} class={cn('max-w-[50%] shrink-0 text-label', toneText[status.tone])} />
  {/if}
  {@render trailing?.()}
  {#if busy && !turns}<Spinner />{/if}
  {#if chevron}<Chevron size={14} class="shrink-0 text-faint" />{/if}
  {#if hasKids}
    <!-- Where the line to its children starts: 3 px under what its mark draws (a spinner's ring), under
         the middle of its mark. -->
    <span
      class="absolute top-[calc(50%+var(--space-kid-drop))] bottom-0 left-[calc(var(--row-side)+var(--space-kid-x))] w-0.5 bg-line-strong"
      aria-hidden="true"
    ></span>
  {/if}
{/snippet}
