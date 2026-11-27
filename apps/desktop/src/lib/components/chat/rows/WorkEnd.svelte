<script lang="ts">
  // The last row of a finished turn's opened work: how long it took, and its tokens.
  import { formatDuration } from '$lib/chat/format';
  import { i18n } from '$lib/i18n/index.svelte';
  import { kTokens } from '$lib/usage/tokens';
  import StepFrame from './StepFrame.svelte';

  interface Props {
    durationMs: number | null;
    tokens: number;
    first: boolean;
    last: boolean;
  }

  let { durationMs, tokens, first, last }: Props = $props();
  let used = $derived(kTokens(tokens));
</script>

<StepFrame {first} {last}>
  <div
    class="flex h-9 items-center justify-between gap-3 px-[13px] text-row text-muted tabular-nums"
    data-work-end
  >
    <span>{formatDuration(durationMs)}</span>
    {#if used}<span>{i18n.t('work.tokens', { tokens: used })}</span>{/if}
  </div>
</StepFrame>
