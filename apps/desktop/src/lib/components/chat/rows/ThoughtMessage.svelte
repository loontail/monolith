<script lang="ts">
  // A thought: a message of its own, its text set as an answer's is, a quiet "Thinking" over it.
  // Under it how long it took and the CLI's estimate of its tokens ("9s · ≈640 tokens"), both growing
  // while it streams, then Copy. Without words (summaries off, or redacted) it says so in its label.
  // An agent's thought (the Agents panel) comes whole and untimed: it says when it came, from the
  // agent's start, and an estimate of its words instead.
  import { Spinner } from '$lib/components/ui';
  import { Brain } from '$lib/components/ui/icons';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { ticking } from '$lib/agents/clock.svelte';
  import { formatSpan, formatTook } from '$lib/chat/format';
  import { thoughtTokens, tokenCount } from '$lib/chat/messages';
  import type { ThinkingItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import MessageFoot from './MessageFoot.svelte';

  interface Props {
    item: ThinkingItem;
    /** The chat's last message: Copy stands without the pointer. */
    last?: boolean;
    /** An agent's thought: when the agent started (its time is said from there). */
    agentStart?: number | null;
  }

  let { item, last = false, agentStart }: Props = $props();
  const t = i18n.t;

  let streaming = $derived(item.streaming);
  const clock = ticking(() => item.streaming);
  let tokens = $derived(thoughtTokens(item));
  let meta = $derived.by(() => {
    const said = tokens === null ? '' : t('work.tokensAbout', { tokens: tokenCount(tokens) });
    const took = streaming
      ? formatSpan(clock.now - item.startedAt)
      : formatTook(item.endedAt === null ? null : item.endedAt - item.startedAt);
    // An agent's: when it came, from the agent's start (its own time, where the CLI gave one).
    const at =
      agentStart === undefined || agentStart === null
        ? ''
        : formatSpan(Math.max(0, item.startedAt - agentStart));
    return [took, said, at].filter(Boolean).join(' · ');
  });
</script>

<div class="group/message min-w-0" data-message-group data-thought={streaming ? 'live' : 'done'}>
  <div class="mb-0.5 flex h-5 items-center gap-1.5 text-label text-faint" data-thought-label>
    {#if streaming}
      <span class="grid size-3.5 place-items-center"><Spinner size={9} /></span>
      <span class="shimmer">{t('live.thinking')}</span>
    {:else}
      <Brain size={14} />
      <span>{t('live.thinking')}</span>
    {/if}
    {#if !item.readable && !streaming}<span aria-hidden="true">·</span><span>
        {t('work.thoughtHidden')}
      </span>{/if}
  </div>
  {#if item.readable}
    <!-- Alt+Up and Alt+Down reach it as they reach a message. -->
    <div tabindex="-1" data-message data-thought-text>
      <Markdown blocks={item.blocks} {streaming} />
    </div>
  {/if}
  <MessageFoot
    {meta}
    live={streaming}
    copy={item.readable ? () => item.text : undefined}
    copyLabel={t('work.copyThought')}
    always={last}
  />
</div>
