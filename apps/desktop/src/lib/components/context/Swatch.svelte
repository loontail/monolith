<script lang="ts">
  // The small square of a part of the context's bar (SpaceBar), before its name: Conversation,
  // Built in, Added by you; free space and what is kept for compacting on Everything by size. Low,
  // the conversation's is amber, as its part of the bar.
  import type { SpaceGroup } from '$lib/context/space';

  let { group, low = false }: { group: SpaceGroup | 'free' | 'kept'; low?: boolean } = $props();
</script>

<i class={['swatch', group, low && 'low']} aria-hidden="true"></i>

<style>
  .swatch {
    display: inline-block;
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 2px;
  }
  .conversation {
    background: var(--fg-muted);
  }
  .conversation.low {
    background: var(--attention-fill);
  }
  .builtIn {
    background: var(--edge);
  }
  .added {
    background: var(--info-fill);
  }
  .free {
    background: var(--selected);
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .kept {
    background: repeating-linear-gradient(135deg, var(--fg-faint) 0 1.5px, transparent 1.5px 3.5px);
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  @media (forced-colors: active) {
    .swatch {
      outline: 1px solid CanvasText;
    }
  }
</style>
