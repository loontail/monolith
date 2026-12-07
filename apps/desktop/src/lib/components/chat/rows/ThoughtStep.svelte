<script lang="ts">
  // A thought on the line of opened work: its text set as an answer's is, quieter, with the sign of a
  // thought beside its first line; under it how long it took and the CLI's estimate of its tokens
  // ("6s · ≈41 tokens"), both growing while it streams, then Copy: they show under the pointer and
  // while the keys are in it, on a line of their own that stays at rest too, unseen (the turn's line
  // says what the turn took), so nothing under it moves as the pointer passes. Its sign
  // stays while it streams (the turn's line has the spinner, the text its pulse at its end). Without
  // words (summaries off, or redacted) it is one quiet row that says so, with the same facts at its
  // right, likewise under the pointer. An agent's
  // thought (its page in the Agents panel) comes whole and untimed: it says when it came, from the
  // agent's start, and an estimate of its words instead.
  import { CutText } from '$lib/components/ui';
  import { Brain } from '$lib/components/ui/icons';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { ticking } from '$lib/agents/clock.svelte';
  import { formatSpan, formatTook } from '$lib/chat/format';
  import { thoughtTokens } from '$lib/chat/messages';
  import type { ThinkingItem } from '$lib/chat/timeline.svelte';
  import { verbKey } from '$lib/chat/tools';
  import { i18n } from '$lib/i18n/index.svelte';
  import { shortTokens } from '$lib/usage/tokens';
  import MessageFoot from './MessageFoot.svelte';
  import StepLine from './StepLine.svelte';

  interface Props {
    item: ThinkingItem;
    first: boolean;
    last: boolean;
    /** An agent's thought: when the agent started (its time is said from there). */
    agentStart?: number | null;
  }

  let { item, first, last, agentStart }: Props = $props();
  const t = i18n.t;

  let streaming = $derived(item.streaming);
  const clock = ticking(() => item.streaming);
  let tokens = $derived(thoughtTokens(item));
  let meta = $derived.by(() => {
    const said = tokens === null ? '' : t('work.tokensAbout', { tokens: shortTokens(tokens) });
    const took = streaming
      ? formatSpan(clock.now - item.startedAt)
      : formatTook(item.endedAt === null ? null : item.endedAt - item.startedAt);
    // An agent's: when it came, from the agent's start.
    const at =
      agentStart === undefined || agentStart === null
        ? ''
        : formatSpan(Math.max(0, item.startedAt - agentStart));
    return [took, said, at].filter(Boolean).join(' · ');
  });
</script>

<StepLine {first} {last}>
  {#if item.readable}
    <div
      class="group/message flex gap-2.5 pt-[5px]"
      data-message-group
      data-thought={streaming ? 'live' : 'done'}
    >
      <span class="mt-0.5 grid size-4 shrink-0 place-items-center text-faint" data-step-sign>
        <Brain size={16} />
      </span>
      <div class="min-w-0 flex-1">
        <!-- Alt+Up and Alt+Down reach it as they reach a message. -->
        <div tabindex="-1" data-message data-thought-text>
          <Markdown blocks={item.blocks} {streaming} class="md-muted" />
        </div>
        <MessageFoot
          {meta}
          live={streaming}
          copy={() => item.text}
          copyLabel={t('work.copyThought')}
          compact
          quiet
        />
      </div>
    </div>
  {:else}
    <div
      class="group/step flex min-h-[30px] min-w-0 items-center gap-2.5 text-row whitespace-nowrap"
      data-thought={streaming ? 'live' : 'done'}
    >
      <span class="grid size-4 shrink-0 place-items-center text-faint" data-step-sign>
        <Brain size={16} />
      </span>
      <span class={['shrink-0 text-faint', streaming && 'shimmer']}>{t(verbKey('think', streaming))}</span>
      {#if !streaming}<CutText text={t('work.thoughtHidden')} class="text-faint" />{/if}
      <span class="min-w-1.5 flex-1"></span>
      {#if meta}
        <span
          class="shrink-0 text-label text-faint tabular-nums opacity-0 group-hover/step:opacity-100 pointer-coarse:opacity-100"
          data-message-meta
        >
          {meta}
        </span>
      {/if}
    </div>
  {/if}
</StepLine>
