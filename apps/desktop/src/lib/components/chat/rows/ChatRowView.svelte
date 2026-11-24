<script lang="ts">
  // One row of the conversation, with the space above it (part of the row, so the windowed
  // list measures it). Subagent blocks render their own rows with this component.
  import type { ChatRow } from '$lib/chat/timeline.svelte';
  import { spacePx } from '$lib/chat/view';
  import CardRow from './CardRow.svelte';
  import AssistantText from './AssistantText.svelte';
  import DenialRow from './DenialRow.svelte';
  import FetchRow from './FetchRow.svelte';
  import NoteRow from './NoteRow.svelte';
  import SubagentBlock from './SubagentBlock.svelte';
  import ThinkingRow from './ThinkingRow.svelte';
  import ToolGroup from './ToolGroup.svelte';
  import ToolRow from './ToolRow.svelte';
  import TurnFooter from './TurnFooter.svelte';
  import UserBubble from './UserBubble.svelte';

  let { row, cwd, nested = false }: { row: ChatRow; cwd: string | null; nested?: boolean } = $props();
  let pad = $derived(nested ? Math.min(spacePx(row.space), 10) : spacePx(row.space));
</script>

<div style:padding-top="{pad}px">
  {#if row.kind === 'group'}
    <ToolGroup tools={row.tools} {cwd} group={row.group} />
  {:else if row.item.kind === 'user'}
    <UserBubble item={row.item} />
  {:else if row.item.kind === 'text'}
    <AssistantText item={row.item} muted={nested} />
  {:else if row.item.kind === 'thinking'}
    <ThinkingRow item={row.item} />
  {:else if row.item.kind === 'tool'}
    <ToolRow tool={row.item} {cwd} />
  {:else if row.item.kind === 'subagent' && row.item.agentType === 'web-fetch'}
    <!-- A page fetch runs as the web-fetch subagent: a compact row, not a block (G18). -->
    <FetchRow item={row.item} {cwd} />
  {:else if row.item.kind === 'subagent'}
    <SubagentBlock item={row.item} {cwd} />
  {:else if row.item.kind === 'card'}
    <CardRow requestId={row.item.requestId} />
  {:else if row.item.kind === 'turn'}
    <TurnFooter item={row.item} />
  {:else if row.item.kind === 'denial'}
    <DenialRow item={row.item} />
  {:else}
    <NoteRow item={row.item} />
  {/if}
</div>
