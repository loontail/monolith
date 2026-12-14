<script lang="ts">
  // Who started an agent, a command or a schedule, when that is another agent: a link that opens
  // it. Nothing when the chat did (the panel is the chat's). A row of a card, or a line under a
  // view's facts, in line with the words of how it stands where its view says that (`indent`).
  import type { AgentNode } from '$lib/agents/model';
  import { agentTitle } from '$lib/agents/words';
  import { Button, CutText, KeyValueRow } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';

  interface Props {
    parent: AgentNode | null;
    as: 'row' | 'line';
    indent?: boolean;
    onopen: (key: string) => void;
  }

  let { parent, as, indent = true, onopen }: Props = $props();
  const t = i18n.t;
</script>

{#if parent}
  {#if as === 'row'}
    <KeyValueRow name={t('agents.row.startedBy')} data-agent-parent>
      {@render link(parent)}
    </KeyValueRow>
  {:else}
    <p
      class={cn('mt-px flex min-w-0 items-center gap-1.5 text-label text-faint', indent && 'pl-5')}
      data-agent-parent
    >
      <span class="shrink-0">{t('agents.row.startedBy')}</span>
      {@render link(parent)}
    </p>
  {/if}
{/if}

{#snippet link(node: AgentNode)}
  <Button variant="link" size="sm" class="min-w-0" onclick={() => onopen(node.key)}>
    <CutText text={agentTitle(node, t)} />
  </Button>
{/snippet}
