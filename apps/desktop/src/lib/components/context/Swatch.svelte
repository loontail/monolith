<script lang="ts">
  // The small square of a part of the context's bar (SpaceBar), before a row of the home's list by
  // size: Conversation, Built in, Added by you. Low, the conversation's is amber, as its part of the
  // bar.
  import type { SpaceGroup } from '$lib/context/space';

  let { group, low = false }: { group: SpaceGroup; low?: boolean } = $props();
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
  @media (forced-colors: active) {
    .swatch {
      outline: 1px solid CanvasText;
    }
  }
</style>
