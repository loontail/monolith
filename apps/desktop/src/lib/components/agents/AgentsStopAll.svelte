<script lang="ts">
  // "Stop all" in the Agents panel's header (docs/design/redesign/agents-inbox.md 2.1): only while the
  // chat's process runs and something in the list can be stopped. It asks first with the list of what
  // stops; on the click every running row of Working and Background gets its own Stop, children
  // before parents, and reads "Stopping…" until its end. The chat's own turn and its schedules stay.
  import { agentsView, firstLine, stoppables, type AgentNode, type CommandNode } from '$lib/agents/model';
  import { agentTitle } from '$lib/agents/words';
  import { Button } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { PanelContext } from '../shell/registry';
  import StopAllDialog, { type StopRow } from './StopAllDialog.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let session = $derived(context.session);
  let stoppable = $derived(session?.running ? stoppables(agentsView(session)) : []);
  let open = $state(false);
  /** What the dialog lists: the rows as they were when it opened. */
  let asked = $state.raw<(AgentNode | CommandNode)[]>([]);

  const row = (node: AgentNode | CommandNode): StopRow => ({
    key: node.key,
    mark: 'working',
    title: node.type === 'agent' ? agentTitle(node, t) : firstLine(node.command),
  });

  function ask(): void {
    asked = stoppable;
    open = true;
  }

  function stop() {
    const live = session;
    if (!live) return Promise.resolve({ sent: 0, failed: 0, error: null });
    return sessions.activity.stopMany(
      live,
      asked.flatMap((n) => (n.taskId ? [n.taskId] : [])),
    );
  }
</script>

{#if stoppable.length > 0}
  <Button variant="ghost" size="sm" onclick={ask} data-agents-stop-all>{t('agents.stopAll')}</Button>
{/if}
<StopAllDialog
  {open}
  title={t('agents.stopAll.title')}
  rows={asked.map(row)}
  onstop={stop}
  onclose={() => (open = false)}
/>
