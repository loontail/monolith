<script lang="ts">
  // "Stop all" in the Agents panel's header (docs/design/redesign/agents-inbox.md 2.1): only while the
  // chat's process runs and something in the list can be stopped (a row that reads "Stopping…" is
  // stopped already). It asks first with the list of what stops, in the panel's order; on the click
  // every running row of Working and Background gets its own Stop, children before parents, and
  // reads "Stopping…" until its end. The chat's own turn and its schedules stay. The view of one
  // agent, command or schedule has no "Stop all" (2.2): it has its own Stop.
  import {
    agentsView,
    firstLine,
    stopOrder,
    stoppables,
    type AgentNode,
    type CommandNode,
  } from '$lib/agents/model';
  import { agentTitle } from '$lib/agents/words';
  import { Button } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions, ui } from '$lib/stores';
  import { focusPanelButton } from '../shell/panel';
  import type { PanelContext } from '../shell/registry';
  import StopAllDialog, { type StopRow } from './StopAllDialog.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let session = $derived(context.session);
  let view = $derived(session?.running ? agentsView(session) : null);
  /** The panel shows one item's view: what the body opens, a key of this chat that is still there. */
  let viewing = $derived.by(() => {
    const key = ui.agentKey;
    return !!view && !!key && key.chatId === session?.id && view.find(key.key) !== undefined;
  });
  let stoppable = $derived(view && !viewing ? stoppables(view) : []);
  let open = $state(false);
  /** What the dialog lists, and the order their Stops go in: as they were when it opened. */
  let asked = $state.raw<{ rows: StopRow[]; ids: string[] }>({ rows: [], ids: [] });

  const row = (node: AgentNode | CommandNode): StopRow => ({
    key: node.key,
    mark: 'working',
    title: node.type === 'agent' ? agentTitle(node, t) : firstLine(node.command),
  });

  function ask(): void {
    if (!view) return;
    asked = { rows: stoppable.map(row), ids: stopOrder(view, stoppable) };
    open = true;
  }

  /** "Stop all" is gone once all it asked about stops: the focus goes to the list's first row. */
  function focusBack(): boolean {
    if (document.querySelector('[data-agents-stop-all]')) return true;
    const first = document.querySelector<HTMLElement>('[data-agent-row]');
    if (first) first.focus({ preventScroll: true });
    else void focusPanelButton('agents');
    return false;
  }

  function stop() {
    const live = session;
    if (!live) return Promise.resolve({ sent: 0, failed: 0, error: null });
    return sessions.activity.stopMany(live, asked.ids);
  }
</script>

{#if stoppable.length > 0}
  <Button variant="ghost" size="sm" onclick={ask} data-agents-stop-all>{t('agents.stopAll')}</Button>
{/if}
<StopAllDialog
  {open}
  title={t('agents.stopAll.title')}
  rows={asked.rows}
  onstop={stop}
  onclose={() => (open = false)}
  {focusBack}
/>
