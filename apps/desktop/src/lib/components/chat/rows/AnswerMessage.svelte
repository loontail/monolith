<script lang="ts">
  // An answer: the text (AnswerText), and under it the exact output of its model reply when it is that
  // reply's last text ("1,104 tokens"), its time, Copy and Fork; at a turn's end, at the right, what
  // the turn took. An agent's answer (the Agents panel) has no count of the CLI's: an estimate of its
  // words, when it came from the agent's start, and Copy alone.
  import { formatSpan, formatStamp } from '$lib/chat/format';
  import { spentWords, textTokens, tokenCount } from '$lib/chat/messages';
  import type { TextItem } from '$lib/chat/timeline.svelte';
  import type { Spent } from '$lib/chat/turns';
  import { i18n } from '$lib/i18n/index.svelte';
  import AnswerText from './AnswerText.svelte';
  import MessageFoot from './MessageFoot.svelte';

  interface Props {
    item: TextItem;
    /** Its reply's exact output, said under the reply's last text; null: none to say. */
    tokens?: number | null;
    /** The chat's last message: its actions stand without the pointer. */
    last?: boolean;
    /** The turn ends with it. */
    spent?: Spent | null;
    onFork?: () => void;
    /** An agent's answer: when the agent started (its time is said from there). */
    agentStart?: number | null;
  }

  let { item, tokens = null, last = false, spent = null, onFork, agentStart }: Props = $props();
  const t = i18n.t;

  let meta = $derived.by(() => {
    if (item.streaming) return '';
    if (agentStart !== undefined) {
      const about = item.report ? null : textTokens(item.text);
      const at = agentStart === null ? '' : formatSpan(Math.max(0, item.startedAt - agentStart));
      return [about === null ? '' : t('work.tokensAbout', { tokens: tokenCount(about) }), at]
        .filter(Boolean)
        .join(' · ');
    }
    return [
      tokens === null ? '' : t('work.tokens', { tokens: tokenCount(tokens) }),
      formatStamp(item.startedAt),
    ]
      .filter(Boolean)
      .join(' · ');
  });
</script>

<div class="group/message min-w-0" data-message-group data-answer-message>
  <AnswerText {item} />
  <MessageFoot
    {meta}
    live={item.streaming}
    copy={item.report ? undefined : () => item.text}
    copyLabel={t('work.copyAnswer')}
    {onFork}
    always={last}
    turn={spent ? spentWords(spent, t) : ''}
  />
</div>
