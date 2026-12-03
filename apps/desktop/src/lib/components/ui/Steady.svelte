<script lang="ts" generics="T">
  // What a view shows of something that comes later (`of`: a `Held` or a `Latest`, hold.svelte.ts).
  // What showed stays, as it was, while the next is on its way, and the next takes its place at once:
  // no blank frame, no spinner between two things. Only where nothing showed yet does a wait show,
  // LoadingState's, after its moment. A switch that takes longer than that moment says so quietly: a
  // thin line glides along the top of what still shows, which is busy for a screen reader meanwhile.
  // `children` gets the value that shows.
  import { cn } from '$lib/utils';
  import LoadingState, { LATE_MS } from './LoadingState.svelte';
  import type { SteadyProps } from './types';

  let { of, scale = 'page', children, class: className, ...rest }: SteadyProps<T> = $props();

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
    style:--late="{LATE_MS}ms"
  >
    {@render children(value)}
    {#if pending}
      <span
        class="line pointer-events-none absolute inset-x-0 top-0 z-sticky h-0.5 overflow-hidden"
        aria-hidden="true"
        data-steady-late
      ></span>
    {/if}
  </div>
{:else if pending}
  <LoadingState {scale} class={className} />
{/if}

<style>
  .line {
    animation: come 150ms ease-out var(--late) both;
  }
  .line::before {
    content: '';
    position: absolute;
    inset-block: 0;
    left: 0;
    width: 30%;
    border-radius: 1px;
    background: var(--spinner);
    animation: glide 1.1s ease-in-out infinite;
  }
  @keyframes come {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  @keyframes glide {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(334%);
    }
  }
  /* A wait is no motion: the line stands, whole and quieter, once the moment passed. */
  @media (prefers-reduced-motion: reduce) {
    .line {
      animation-duration: 1ms !important;
      animation-delay: var(--late) !important;
    }
    .line::before {
      width: 100%;
      opacity: 0.6;
      animation: none !important;
    }
  }
  @media (forced-colors: active) {
    .line::before {
      background: Highlight;
    }
  }
</style>
