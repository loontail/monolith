<script lang="ts">
  // The ring of a radio: filled where it is the chosen one. Under glass a well while it is not, a bead
  // of ink with a dot where it is (theme.css `glass-well`, `glass-bead`).
  import { cn } from './base/utils';

  let { checked }: { checked: boolean } = $props();
</script>

<span
  class={cn(
    'block size-4 shrink-0 rounded-full',
    checked ? 'dot border-[5px] border-primary glass-bead' : 'border-[1.5px] border-edge glass-well',
  )}
  data-box
></span>

<style>
  /* Under glass the chosen one is a bead of ink with a dot of the ink's words in its middle; off, the
     ground of what is off with the dot in the words of what is off, as a box's check is. */
  :global(:root[data-glass]) .dot {
    background-color: var(--primary);
    background-image:
      radial-gradient(circle, var(--on-primary) 0 2.75px, transparent 3.25px),
      linear-gradient(to bottom, var(--ink-gloss), transparent 60%);
  }
  :global(:root[data-glass] :is(:disabled, [data-why])) .dot {
    background-color: var(--fill-disabled);
    background-image: radial-gradient(circle, var(--fg-disabled) 0 2.75px, transparent 3.25px);
  }
</style>
