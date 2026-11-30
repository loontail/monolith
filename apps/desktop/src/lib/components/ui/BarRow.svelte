<script lang="ts">
  // A name, how much of it is used as a bar, and the number. One that opens a page of what it names
  // is pressed as a whole, with a chevron at its end; one that opens its detail under it is lit
  // while the detail shows.
  import { cn } from '$lib/utils';
  import { ChevronRight } from './icons';
  import Pressable from './Pressable.svelte';
  import ProgressBar from './ProgressBar.svelte';
  import { fullText } from './text';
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
  <span class="min-w-0 flex-1 truncate" use:fullText>
    {name}{#if source}<span class="ml-[7px] text-label text-muted">{source}</span>{/if}
  </span>
  {#if percent !== null}<ProgressBar value={percent} {tone} width={110} label={name} />{/if}
  <span class="min-w-11 shrink-0 text-right whitespace-nowrap tabular-nums">{value}</span>
{/snippet}

{#if onclick}
  <Pressable
    inset
    class={cn(
      'flex min-h-9 w-full min-w-0 items-center gap-3 px-[13px] text-left text-row',
      expanded ? 'bg-selected' : 'over:bg-hover',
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
    class={cn('flex min-h-9 min-w-0 items-center gap-3 px-[13px] text-row', className)}
    {...tipProps({ text: title })}
    {...rest}
  >
    {@render content()}
  </div>
{/if}
