<script lang="ts">
  // A turn's line of work, over its answer: "✓ Worked 1m 34s · 6k tokens ›", what the turn took and
  // what the model wrote in it, as the CLI counts it, and in red what failed ("· 1 failed"); opened,
  // the work stands under it on its line (chat/turns.ts). While the turn runs: "Working 0:58 · 2.1k
  // tokens", the turn's clock and what the model wrote so far, and nothing of the step that runs
  // (the opened work shows it); only a start, a retry or a compaction says itself. The clock only
  // redraws the seconds; it writes nothing anywhere.
  import { Pressable, Spinner } from '$lib/components/ui';
  import { Check, ChevronRight } from '$lib/components/ui/icons';
  import { ticking } from '$lib/agents/clock.svelte';
  import { formatSpan } from '$lib/chat/format';
  import { liveWords } from '$lib/chat/live';
  import { spentWords } from '$lib/chat/messages';
  import type { WorkData } from '$lib/chat/turns';
  import { i18n } from '$lib/i18n/index.svelte';
  import { shortTokens } from '$lib/usage/tokens';
  import VisibleCut from '../../cards/VisibleCut.svelte';

  interface Props {
    work: WorkData;
    /** What the model wrote in the running turn so far (`ChatTimeline.output`). */
    tokens?: number;
    onToggle: () => void;
  }

  let { work, tokens = 0, onToggle }: Props = $props();
  const t = i18n.t;

  let live = $derived(work.live);
  let state = $derived(live?.state ?? null);
  const clock = ticking(() => live !== null && (live.since !== null || state?.kind === 'retrying'));

  /** What it says: the work done, or Working; a start, a retry or a compaction in its own word. */
  let word = $derived.by(() => {
    if (!live) return t('work.worked');
    if (state && ['starting', 'retrying', 'compacting'].includes(state.kind))
      return liveWords(state, clock.now, t, null).word;
    return t('live.working');
  });
  let facts = $derived.by(() => {
    if (!live) return work.spent ? spentWords(work.spent, t) : '';
    if (state?.kind === 'retrying') return '';
    return [
      live.since === null ? '' : formatSpan(clock.now - live.since),
      tokens > 0 ? t('work.tokens', { tokens: shortTokens(tokens) }) : '',
    ]
      .filter(Boolean)
      .join(' · ');
  });
  /** What failed and what was denied, each in red. */
  let bad = $derived(
    [
      work.failed > 0 ? t('work.failedCount', { count: work.failed }) : '',
      work.denied > 0 ? t('work.deniedCount', { count: work.denied }) : '',
    ].filter(Boolean),
  );
</script>

{#snippet words()}
  <span class="grid size-4 shrink-0 place-items-center">
    {#if live}<Spinner />{:else}<Check size={16} />{/if}
  </span>
  <VisibleCut text={word} class={live ? 'shimmer' : undefined} data-work-word />
  <!-- One run of text: every part apart by the same " · ", the dots quiet, only what failed red. -->
  {#if facts || bad.length > 0}
    <span class="shrink-0 text-faint tabular-nums" data-work-facts>
      {facts}{#each bad as part, i (part)}{facts || i > 0 ? ' · ' : ''}<span
          class="text-error"
          data-work-failed
        >
          {part}
        </span>{/each}
    </span>
  {/if}
{/snippet}

<div class="flex min-h-control-sm min-w-0 items-center gap-3" data-work={live ? 'live' : 'done'}>
  {#if work.opens}
    <Pressable
      class="flex min-h-control-sm min-w-0 items-center gap-icon rounded-sm text-left whitespace-nowrap text-muted over:text-fg"
      aria-expanded={work.open}
      onclick={onToggle}
      data-work-line
    >
      {@render words()}
      <!-- While the turn runs the line is its words alone; it still opens the work. -->
      {#if !live}
        <ChevronRight size={14} class="shrink-0 chevron-turn" data-open={work.open || undefined} />
      {/if}
    </Pressable>
  {:else}
    <p
      class="flex min-h-control-sm min-w-0 items-center gap-icon whitespace-nowrap text-muted"
      data-work-line
    >
      {@render words()}
    </p>
  {/if}
</div>
