<script lang="ts">
  // A name, how much of it is used as a bar, and the number. One that opens a page of what it names
  // is pressed as a whole, with a chevron at its end; one that opens its detail under it is lit
  // while the detail shows.
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import { ChevronRight } from './icons';
  import Pressable from './Pressable.svelte';
  import ProgressBar from './ProgressBar.svelte';
  import { tipProps } from './tip';
  import type { BarRowProps } from './types';

  let {
    name,
    source = null,
    percent,
    value,
    tone,
    title = '',
    onclick,
    expanded,
    class: className,
    ...rest
  }: BarRowProps = $props();
</script>

{#snippet content()}
  <!-- Where it comes from gives way before its name; the row's own tooltip, where it has one, is the
       only one. -->
  <span class="flex min-w-0 flex-1 items-baseline gap-source">
    <CutText text={name} tip={!title} />
    {#if source}<CutText text={source} tip={!title} class="shrink-[999] text-label text-muted" />{/if}
  </span>
  {#if percent !== null}<ProgressBar value={percent} {tone} width={110} label={name} />{/if}
  <span class="min-w-11 shrink-0 text-right whitespace-nowrap tabular-nums">{value}</span>
{/snippet}

{#if onclick}
  <Pressable
    inset
    class={cn(
      'flex min-h-row-card w-full min-w-0 items-center gap-3 px-card-in text-left text-row row-press',
      expanded ? 'band-chosen' : 'row-hover',
      className,
    )}
    aria-expanded={expanded}
    {...tipProps({ text: title })}
    {...rest}
    {onclick}
  >
    {@render content()}
    {#if expanded === undefined}<ChevronRight size={14} class="-mr-1 -ml-1.5 shrink-0 text-faint" />{/if}
  </Pressable>
{:else}
  <div
    class={cn('flex min-h-row-card min-w-0 items-center gap-3 px-card-in text-row', className)}
    {...tipProps({ text: title })}
    {...rest}
  >
    {@render content()}
  </div>
{/if}
