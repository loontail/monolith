<script lang="ts">
  // The quiet sign that what shows is about to give way (`Steady`, `Handover`): past LoadingState's
  // moment a thin line glides along the top of the box it stands in (which is `relative`). It stands
  // still for a user who prefers less motion, and takes Highlight in forced colours.
  import { LATE_MS } from './LoadingState.svelte';
</script>

<span
  class="line pointer-events-none absolute inset-x-0 top-0 z-sticky h-0.5 overflow-hidden"
  style:--late="{LATE_MS}ms"
  aria-hidden="true"
  data-steady-late
></span>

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
