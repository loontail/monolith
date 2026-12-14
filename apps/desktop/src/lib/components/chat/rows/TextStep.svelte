<script lang="ts">
  // A text the model said between the steps of its work, on their line: the sign of a message beside
  // its first line, its words set quieter than the answer's, and under them the line every message
  // has (its reply's tokens and time, Copy, and Fork where the chat can go on from it).
  import { MessageSquareText } from '@monolith/design-system/icons';
  import { answerMeta } from '$lib/chat/messages';
  import type { TextItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import AnswerText from './AnswerText.svelte';
  import MessageFoot from './MessageFoot.svelte';
  import StepLine from './StepLine.svelte';

  interface Props {
    item: TextItem;
    first: boolean;
    last: boolean;
    /** Its reply's exact output, said under the reply's last text; null: none to say. */
    tokens?: number | null;
    onFork?: () => void;
    /** An agent's text: when the agent started (its time is said from there). */
    agentStart?: number | null;
  }

  let { item, first, last, tokens = null, onFork, agentStart }: Props = $props();
  const t = i18n.t;
</script>

<StepLine {first} {last}>
  <div
    class="group/message flex gap-icon pt-[calc((var(--space-row)-1lh)/2)]"
    data-message-group
    data-text-step
  >
    <span class="mt-0.5 grid size-4 shrink-0 place-items-center text-faint" data-step-sign>
      <MessageSquareText size={16} />
    </span>
    <div class="min-w-0 flex-1">
      <AnswerText {item} muted />
      <MessageFoot
        meta={answerMeta(item, tokens, agentStart, t)}
        live={item.streaming}
        copy={item.report ? undefined : () => item.text}
        copyLabel={t('work.copyAnswer')}
        {onFork}
        compact
      />
    </div>
  </div>
</StepLine>
