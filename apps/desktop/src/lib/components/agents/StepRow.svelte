<script lang="ts">
  // One step of an agent (docs/design/redesign/agents-inbox.md 2.2): when, since the agent started;
  // the tool, red when it failed; what it acted on. A click opens the call's input and result as
  // the chat shows them; an agent's row opens that agent. The row is the card's own (36 px with its
  // divider); what it opens hangs under it without one of its own.
  import type { AgentStep } from '$lib/agents/model';
  import { formatSpan } from '$lib/chat/format';
  import { fullText, Pressable } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import { cn } from '$lib/utils';
  import VisibleText from '../cards/VisibleText.svelte';
  import StepDetails from '../chat/rows/StepDetails.svelte';

  interface Props {
    step: AgentStep;
    cwd: string | null;
    open: boolean;
    ontoggle: () => void;
    /** Opens an agent's own view. */
    onagent: (key: string) => void;
  }

  let { step, cwd, open, ontoggle, onagent }: Props = $props();
  const t = i18n.t;

  let agent = $derived(step.item.kind === 'subagent' && step.name === 'Agent' ? step.item : null);
  let call = $derived(step.item.kind === 'tool' ? step.item : null);
  let card = $derived(call ? sessions.cardForTool(call.key) : undefined);

  function press(): void {
    if (agent) onagent(agent.taskId ?? agent.key);
    else ontoggle();
  }
</script>

<Pressable
  inset
  class="flex h-9 w-full min-w-0 items-center gap-3 px-[13px] text-left text-row over:bg-hover"
  aria-expanded={agent ? undefined : open}
  onclick={press}
  data-agent-step={step.key}
>
  <span class="w-[34px] shrink-0 text-muted tabular-nums">
    {step.at === null ? '' : formatSpan(step.at)}
  </span>
  <span class={cn('max-w-24 min-w-9 shrink-0 truncate', step.failed && 'text-error')}>
    {step.name}{#if step.failed}<span class="sr-only">, {t('ui.mark.failed')}</span>{/if}
  </span>
  <span class="min-w-0 flex-1 truncate font-mono text-caption text-muted" use:fullText={step.target}>
    <VisibleText text={step.target} />
  </span>
</Pressable>
{#if open && !agent}
  <StepDetails
    step={step.item.kind === 'tool'
      ? { kind: 'call', key: step.key, item: step.item }
      : { kind: 'page', key: step.key, item: step.item }}
    {cwd}
    entry={card}
  />
{/if}
