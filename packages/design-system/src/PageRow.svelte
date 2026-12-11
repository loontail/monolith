<script lang="ts">
  // A row of a card that opens a page of its own (the Context panel's home): its icon in a tile, its
  // name over a muted line of what the page holds, a meter under them where the page is about how
  // full something is, and at its end a figure or a mark, then a chevron.
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import { ChevronRight } from './icons';
  import Pressable from './Pressable.svelte';
  import ProgressBar from './ProgressBar.svelte';
  import StateMark from './StateMark.svelte';
  import { toneText } from './tone';
  import type { PageRowProps } from './types';

  let {
    icon: Icon,
    label,
    detail,
    meter,
    value,
    valueTone = 'muted',
    mark,
    class: className,
    ...rest
  }: PageRowProps = $props();
</script>

<Pressable
  inset
  class={cn(
    'flex min-h-row-card-2 w-full min-w-0 items-center gap-3 py-2.5 ps-3 pe-card-in text-left over:bg-hover',
    className,
  )}
  {...rest}
>
  <span class="grid size-8 shrink-0 place-items-center rounded-md bg-selected text-fg">
    <Icon size={16} />
  </span>
  <span class="grid min-w-0 flex-1 gap-px">
    <CutText text={label} tip class="text-row leading-note font-medium" />
    {#if detail}
      <CutText text={detail} tip class="text-label leading-note text-muted" data-page-row-detail />
    {/if}
    {#if meter}
      <ProgressBar value={meter.value} width="full" tone={meter.tone} {label} class="mt-1.5" />
    {/if}
  </span>
  {#if value}
    <span class={cn('shrink-0 text-row whitespace-nowrap tabular-nums', toneText[valueTone])} data-value>
      {value}
    </span>
  {/if}
  {#if mark && mark !== 'none'}<StateMark state={mark} />{/if}
  <ChevronRight size={14} class="-mx-1 shrink-0 text-faint" />
</Pressable>
