<script lang="ts">
  // A turn's line of work, over its answer: "✓ Worked 1m 34s · 6k tokens ›", what the turn took and
  // what the model wrote in it, as the CLI counts it, and in red what failed ("· 1 failed"); opened,
  // the work stands under it on its line (chat/turns.ts). While the turn runs: "Working 0:58 · 2.1k
  // tokens", the turn's clock and what the model wrote so far; a start, a retry or a compaction says
  // itself, and folded (until the user opens it) it says what runs, with Run in background. The
  // clock only redraws the seconds; it writes nothing anywhere.
  import { Pressable, Spinner } from '$lib/components/ui';
  import { Check, ChevronDown, ChevronRight } from '$lib/components/ui/icons';
  import { ticking } from '$lib/agents/clock.svelte';
  import { formatSpan } from '$lib/chat/format';
  import { liveWords } from '$lib/chat/live';
  import { spentWords } from '$lib/chat/messages';
  import type { SubagentItem, ToolItem } from '$lib/chat/timeline.svelte';
  import type { WorkData } from '$lib/chat/turns';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { shortTokens } from '$lib/usage/tokens';
  import VisibleText from '../../cards/VisibleText.svelte';
  import MoveToBackground from './MoveToBackground.svelte';

  interface Props {
    work: WorkData;
    cwd: string | null;
    /** What the model wrote in the running turn so far (`ChatTimeline.output`). */
    tokens?: number;
    /** The chat that runs it, and its command or agent that can go to the background. */
    session?: LiveSession | undefined;
    movable?: ToolItem | SubagentItem | null;
    onToggle: () => void;
  }

  let { work, cwd, tokens = 0, session, movable = null, onToggle }: Props = $props();
  const t = i18n.t;

  let live = $derived(work.live);
  let state = $derived(live?.state ?? null);
  const clock = ticking(() => live !== null && (live.since !== null || state?.kind === 'retrying'));

  /** What it says: the work, or what runs; and what runs, where the open work does not show it. */
  let says = $derived.by(() => {
    if (!live) return { word: t('work.worked'), target: '' };
    const own = state && ['starting', 'retrying', 'compacting'].includes(state.kind);
    if (state && (own || !work.open)) {
      const words = liveWords(state, clock.now, t, cwd, (id) => session?.timeline.taskSubject(id) ?? null);
      return { word: words.word, target: words.target };
    }
    return { word: t('live.working'), target: '' };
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
  <span class={['min-w-0 truncate', live && 'shimmer']} data-work-word>
    {says.word}
    {#if says.target}<VisibleText text={says.target} />{/if}
  </span>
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

<div class="flex min-h-[26px] min-w-0 items-center gap-3" data-work={live ? 'live' : 'done'}>
  {#if work.opens}
    <Pressable
      class="flex min-h-[26px] min-w-0 items-center gap-[9px] rounded-sm text-left whitespace-nowrap text-muted over:text-fg"
      aria-expanded={work.open}
      onclick={onToggle}
      data-work-line
    >
      {@render words()}
      {#if work.open}<ChevronDown size={14} class="shrink-0" />{:else}<ChevronRight
          size={14}
          class="shrink-0"
        />{/if}
    </Pressable>
  {:else}
    <p class="flex min-h-[26px] min-w-0 items-center gap-[9px] whitespace-nowrap text-muted" data-work-line>
      {@render words()}
    </p>
  {/if}
  {#if live && !work.open && session && movable}
    <span class="ml-auto shrink-0"><MoveToBackground {session} call={movable} /></span>
  {/if}
</div>
