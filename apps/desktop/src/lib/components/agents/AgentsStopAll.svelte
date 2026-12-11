<script lang="ts">
  // "Stop all" in the Agents panel's header: only while the
  // chat's process runs and something in the list can be stopped (a row that reads "Stopping…" is
  // stopped already). It asks first with the list of what stops, in the panel's order; on the click
  // every running row of Working and Commands gets its own Stop, children before parents, and
  // reads "Stopping…" until its end. The chat's own turn and its schedules stay. The view of one
  // agent, command or schedule has no "Stop all": it has its own Stop. It is of the chat whose list
  // the panel shows: while another chat's events are read, that of the one that stays (ShownChat).
  import {
    agentsView,
    commandTitle,
    stopOrder,
    stoppables,
    type AgentNode,
    type CommandNode,
  } from '$lib/agents/model';
  import { agentTitle } from '$lib/agents/words';
  import { Button } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions, ui } from '$lib/stores';
  import { ShownChat } from '../chat/shown.svelte';
  import { focusPanelButton } from '../shell/panel';
  import type { PanelContext } from '../shell/registry';
  import StopAllDialog, { type StopRow } from './StopAllDialog.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  const shown = new ShownChat(() => context.chat);
  let session = $derived.by(() => {
    const id = shown.value.chat?.session.id;
    if (id === undefined) return null;
    return id === context.chat?.session.id ? context.session : (sessions.get(id) ?? null);
  });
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
    title: node.type === 'agent' ? agentTitle(node, t) : commandTitle(node),
    mono: node.type === 'command' && node.command !== null,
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
  <!-- In the head's corner (`data-bar-end`): its plate 6 from the end and the top, 32 high and 8 round,
       its words 16 from the end, on the head's line. -->
  <Button variant="ghost" size="head" corner="nested" onclick={ask} data-agents-stop-all data-bar-end>
    {t('agents.stopAll')}
  </Button>
{/if}
<StopAllDialog
  {open}
  title={t('agents.stopAll.title')}
  rows={asked.rows}
  onstop={stop}
  onclose={() => (open = false)}
  {focusBack}
/>
