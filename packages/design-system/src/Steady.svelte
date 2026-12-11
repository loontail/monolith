<script lang="ts" generics="T">
  // What a view shows of something that comes later (`of`: a `Held` or a `Latest`, hold.svelte.ts).
  // What showed stays, as it was, for a moment while the next is on its way (`GRACE_MS`), so what
  // comes at once takes its place with no flash. Past that moment it gives way: seen while
  // LoadingState's spinner fades in over the middle of its box, then unseen, still laid out
  // (`give-way`; `row`: a line of spinner in its place), until the next is ready and the spinner
  // stood alone its time (`ALONE_MS`); then the next takes its place. Where nothing showed yet the wait
  // is LoadingState's, after its own moment. The box is busy for a screen reader meanwhile.
  // `children` gets the value that shows; `hides={false}` leaves the giving way to the view (`late`).
  import { cn } from './base/utils';
  import { Overdue } from './hold.svelte';
  import LoadingState from './LoadingState.svelte';
  import type { SteadyProps } from './types';

  let {
    of,
    scale = 'page',
    hides = true,
    late = $bindable(false),
    children,
    class: className,
    ...rest
  }: SteadyProps<T> = $props();

  let value = $derived(of.value);
  let pending = $derived(of.pending);
  const overdue = new Overdue(() => pending && value !== undefined);
  $effect.pre(() => {
    late = overdue.late;
  });
  /** What showed gave way here. */
  let away = $derived(hides && overdue.late);
  let row = $derived(scale === 'row');
</script>

{#if value !== undefined}
  <div
    {...rest}
    class={cn(
      row ? 'relative min-w-0' : 'relative flex min-h-0 min-w-0 flex-1 flex-col',
      className,
      away && !row && 'give-way',
    )}
    aria-busy={pending || undefined}
    data-steady={pending ? 'pending' : 'ready'}
  >
    {#if away && row}
      <LoadingState scale="row" after={0} data-steady-late />
    {:else}
      {@render children(value)}
      {#if away}
        <!-- Seen over its box, which is not. -->
        <LoadingState {scale} after={0} class="visible absolute inset-0" data-steady-late />
      {/if}
    {/if}
  </div>
{:else if pending}
  <LoadingState {scale} class={className} />
{/if}
