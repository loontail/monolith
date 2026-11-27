<script lang="ts">
  // "Started agents": the agents themselves are in their panel.
  import { Pressable } from '$lib/components/ui';
  import { ChevronRight, PanelAgents } from '$lib/components/ui/icons';
  import type { SubagentItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { chatPaths } from '../paths';
  import MoveToBackground from './MoveToBackground.svelte';

  interface Props {
    agents: readonly SubagentItem[];
    session: LiveSession | undefined;
  }

  let { agents, session }: Props = $props();
  const t = i18n.t;
  const chatId = chatPaths()?.chatId ?? null;

  /** One of them holds the turn up. */
  let waiting = $derived(agents.find((a) => a.phase === 'running' && !a.background) ?? null);

  function open(): void {
    if (chatId === null) return;
    ui.openAgents(
      chatId,
      agents.map((a) => a.taskId ?? a.key),
    );
  }
</script>

<div class="flex min-h-[26px] items-center gap-3">
  <Pressable
    class="flex min-h-[26px] min-w-0 flex-1 items-center gap-[9px] rounded-sm text-left text-muted over:text-fg"
    onclick={open}
    data-agents-line
    data-measure="work-line"
  >
    <PanelAgents size={16} class="shrink-0" />
    <span class="min-w-0 truncate">{t('work.agents')}</span>
    <ChevronRight size={14} class="shrink-0" />
  </Pressable>
  {#if session && waiting}<MoveToBackground {session} call={waiting} />{/if}
</div>
