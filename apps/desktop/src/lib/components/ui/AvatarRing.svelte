<script lang="ts">
  // An avatar of 16 px in the ring of what goes on with it (a chat's account, at the head of its
  // tab strip): a spinner turns around it while it works, amber is news for the user (it needs them,
  // or has a result they have not read), red failed; at rest it stands alone. The avatar is cut to a
  // circle. Both are drawn about one centre, so the ring sits even at any zoom: the box is 24 px, the
  // avatar its middle 16, the ring's 1.5 px line at a radius of 10.75 (2 px off the avatar). Its
  // class is not `ring`: Tailwind's utility of that name, a box shadow, would draw its square around
  // the drawing. The box is the same in every state: what follows it does not move.
  import { cn } from '$lib/utils';
  import { turnPhase } from './Spinner.svelte';
  import { named } from './tip';
  import type { AvatarRingProps } from './types';

  let { state = 'none', label, children, class: className, ...rest }: AvatarRingProps = $props();
  /** It turns as the spinners do (Spinner.svelte), in step with them. */
  const phase = turnPhase();
</script>

<span
  {...named(label)}
  {...rest}
  class={cn('relative inline-grid size-6 shrink-0 place-items-center', className)}
  data-ring={state}
>
  <span class="grid size-4 place-items-center overflow-hidden rounded-full">
    {@render children()}
  </span>
  {#if state !== 'none'}
    <svg
      class="halo {state}"
      viewBox="0 0 24 24"
      style:animation-delay={state === 'working' ? `-${phase}ms` : undefined}
      aria-hidden="true"
    >
      {#if state === 'working'}
        <circle class="track" cx="12" cy="12" r="10.75" />
        <!-- A third of the way round, from the top. -->
        <circle
          class="head"
          cx="12"
          cy="12"
          r="10.75"
          pathLength="100"
          stroke-dasharray="30 70"
          transform="rotate(-90 12 12)"
        />
      {:else}
        <circle cx="12" cy="12" r="10.75" />
      {/if}
    </svg>
  {/if}
</span>

<style>
  .halo {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
    fill: none;
    stroke-width: 1.5;
  }
  .working {
    animation: turn 1.1s linear infinite;
    will-change: transform;
  }
  .track {
    stroke: var(--spinner-track, var(--line-strong));
  }
  .head {
    stroke: var(--spinner-head, var(--primary));
    stroke-linecap: round;
  }
  .needsYou {
    stroke: var(--attention-fill);
  }
  .failed {
    stroke: var(--error-fill);
  }
  /* Amber is under 3:1 on Fog's surfaces: there the ring takes its edge. */
  :global([data-theme='light']) .needsYou {
    stroke: var(--edge-attention);
  }
  @keyframes turn {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .working {
      animation: none;
      will-change: auto;
    }
  }
  @media (forced-colors: active) {
    /* Over the theme's own colours too. */
    .halo.halo {
      forced-color-adjust: none;
      stroke: CanvasText;
    }
    .track {
      stroke: GrayText;
    }
    .head {
      stroke: CanvasText;
    }
  }
</style>
