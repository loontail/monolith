<script lang="ts" generics="T">
  // What a view shows of something that comes later (`of`: a `Held` or a `Latest`, hold.svelte.ts).
  // What showed stays, as it was, while the next is on its way, and the next takes its place at once:
  // no blank frame, no spinner between two things. Only where nothing showed yet does a wait show,
  // LoadingState's, after its moment. A switch that takes longer than that moment says so quietly: a
  // thin line glides along the top of what still shows (LateLine; drawn by the view itself where that
  // is a row of islands, `late`), which is busy for a screen reader meanwhile. `children` gets the
  // value that shows.
  import { cn } from '$lib/utils';
  import LateLine from './LateLine.svelte';
  import LoadingState from './LoadingState.svelte';
  import type { SteadyProps } from './types';

  let { of, scale = 'page', late = true, children, class: className, ...rest }: SteadyProps<T> = $props();

  let value = $derived(of.value);
  let pending = $derived(of.pending);
</script>

{#if value !== undefined}
  <div
    {...rest}
    class={cn(
      scale === 'row' ? 'relative min-w-0' : 'relative flex min-h-0 min-w-0 flex-1 flex-col',
      className,
    )}
    aria-busy={pending || undefined}
    data-steady={pending ? 'pending' : 'ready'}
  >
    {@render children(value)}
    {#if pending && late}<LateLine />{/if}
  </div>
{:else if pending}
  <LoadingState {scale} class={className} />
{/if}
