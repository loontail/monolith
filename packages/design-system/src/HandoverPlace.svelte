<script lang="ts">
  // What one view of a `Handover` holds, told where it stands (handover.ts): on screen, going or
  // coming. No element of its own.
  import type { Snippet } from 'svelte';
  import { setHandoverPlace, type HandoverState } from './handover';

  let { state, children }: { state: HandoverState; children: Snippet } = $props();

  setHandoverPlace(() => state);
</script>

{@render children()}
