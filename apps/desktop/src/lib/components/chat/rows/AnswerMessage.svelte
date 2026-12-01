<script lang="ts">
  // An answer: the text (AnswerText), and under it the exact output of its model reply when it is that
  // reply's last text ("1,104 tokens"), its time, Copy and Fork. What the turn took stands in its line
  // of work above. An agent's answer (the Agents panel) has no count of the CLI's: an estimate of its
  // words, when it came from the agent's start, and Copy alone.
  import { answerMeta } from '$lib/chat/messages';
  import type { TextItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import AnswerText from './AnswerText.svelte';
  import MessageFoot from './MessageFoot.svelte';

  interface Props {
    item: TextItem;
    /** Its reply's exact output, said under the reply's last text; null: none to say. */
    tokens?: number | null;
    /** The chat's last message: its actions stand without the pointer. */
    last?: boolean;
    onFork?: () => void;
    /** An agent's answer: when the agent started (its time is said from there). */
    agentStart?: number | null;
  }

  let { item, tokens = null, last = false, onFork, agentStart }: Props = $props();
  const t = i18n.t;
</script>

<div class="group/message min-w-0" data-message-group data-answer-message>
  <AnswerText {item} />
  <MessageFoot
    meta={answerMeta(item, tokens, agentStart, t)}
    live={item.streaming}
    copy={item.report ? undefined : () => item.text}
    copyLabel={t('work.copyAnswer')}
    {onFork}
    always={last}
  />
</div>
