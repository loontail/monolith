<script lang="ts">
  // A name, how much of it is used as a bar, and the number.
  import { cn } from '$lib/utils';
  import ProgressBar from './ProgressBar.svelte';
  import { fullText } from './text';
  import { tipProps } from './tip';
  import type { BarRowProps } from './types';

  let { name, percent, value, tone, title = '', class: className, ...rest }: BarRowProps = $props();
</script>

<div
  class={cn('flex min-h-9 min-w-0 items-center gap-3 px-[13px] text-row', className)}
  {...tipProps({ text: title })}
  {...rest}
>
  <span class="min-w-0 flex-1 truncate" use:fullText>{name}</span>
  {#if percent !== null}<ProgressBar value={percent} {tone} width={110} label={name} />{/if}
  <span class="min-w-11 shrink-0 text-right whitespace-nowrap tabular-nums">{value}</span>
</div>
