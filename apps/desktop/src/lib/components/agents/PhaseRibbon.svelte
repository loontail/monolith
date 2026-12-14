<script lang="ts">
  // A workflow's phases in its view, on one line from the first to the last: each a node with its
  // mark, its name, how long it ran (or runs), what it does and its facts. A phase that runs, and
  // the one where the run failed, are open: their agents at work, waiting or failed hang off the
  // line under them with their tokens (why one failed under it), those that finished folded into
  // one row ("5 finished") a click opens. A click on a phase opens or folds its agents; a phase
  // whose agents all finished shows them at once. The line is lighter as far as the run is past:
  // under every phase that is done. Rows and lines are the list's branch's.
  import type { AgentNode } from '$lib/agents/model';
  import { opensAtFirst, phaseAgents, type PhaseRow as Phase } from '$lib/agents/phases';
  import { phaseFacts } from '$lib/agents/words';
  import type { WorkflowAgentRow } from '$lib/chat/events';
  import { formatSpan } from '$lib/chat/format';
  import { CardList } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { kTokens } from '$lib/usage/tokens';
  import { PHASE_MARK, RUN_AGENT_MARK } from './marks';
  import PhaseAgent from './PhaseAgent.svelte';
  import PhaseRow from './PhaseRow.svelte';

  interface Props {
    node: AgentNode;
    /** The time now: a running phase's time counts on. */
    now: number;
  }

  let { node, now }: Props = $props();
  const t = i18n.t;

  let ended = $derived(node.state !== 'working' && node.state !== 'needsYou');
  /** Marks only once a progress or the run's end said how the phases stand. */
  let marked = $derived(node.phases.some((p) => p.state !== 'unknown'));
  /** What the user opened or folded; the rest stand as they open at first. */
  let opened = $state<Readonly<Record<string, boolean>>>({});
  let finishedOpen = $state<Readonly<Record<string, boolean>>>({});

  type Row =
    | { kind: 'agent'; key: string; agent: WorkflowAgentRow }
    | { kind: 'finished'; key: string; count: number; open: boolean }
    | { kind: 'unnamed'; key: string; count: number };

  const canOpen = (phase: Phase) => phase.listed.length > 0;
  const isOpen = (phase: Phase) => canOpen(phase) && (opened[phase.key] ?? opensAtFirst(phase));

  /** What an open phase shows under it. */
  function rowsOf(phase: Phase): Row[] {
    if (!isOpen(phase)) return [];
    const a = phaseAgents(phase);
    const agent = (x: WorkflowAgentRow): Row => ({ kind: 'agent', key: `${phase.key}:${x.index}`, agent: x });
    const out: Row[] = a.open.map(agent);
    const fold = a.open.length > 0 && a.finishedCount > 0;
    const shows = !fold || finishedOpen[phase.key] === true;
    if (fold)
      out.push({ kind: 'finished', key: `${phase.key}:finished`, count: a.finishedCount, open: shows });
    if (shows) {
      out.push(...a.finished.map(agent));
      if (a.unnamed > 0) out.push({ kind: 'unnamed', key: `${phase.key}:unnamed`, count: a.unnamed });
    }
    return out;
  }

  let rows = $derived(node.phases.map((phase) => ({ phase, rows: rowsOf(phase) })));

  function time(phase: Phase): string {
    if (phase.state === 'running')
      return phase.startedAt === null ? '' : formatSpan(Math.max(0, now - phase.startedAt));
    return phase.durationMs === null ? '' : formatSpan(phase.durationMs);
  }

  const tone = (phase: Phase) =>
    phase.state === 'running' || phase.state === 'failed'
      ? 'now'
      : phase.state === 'pending' || phase.state === 'unknown'
        ? 'quiet'
        : 'plain';
</script>

<CardList label={t('agents.card.phases')} data-agent-phases>
  <div class="pt-1.5 pb-1">
    {#each rows as { phase, rows: under }, i (phase.key)}
      {@const last = i === rows.length - 1 && node.morePhases === 0}
      {@const past = phase.state === 'done'}
      <PhaseRow
        mark={marked ? PHASE_MARK[phase.state] : 'none'}
        markLabel={phase.state === 'pending' ? t('agents.phase.pending') : undefined}
        title={phase.title}
        tone={tone(phase)}
        value={time(phase)}
        detail={phase.detail}
        facts={phaseFacts(phase, ended ? 'ended' : 'working', t)}
        above={i > 0}
        below={!last || under.length > 0}
        abovePast={rows[i - 1]?.phase.state === 'done'}
        belowPast={past}
        expanded={canOpen(phase) ? isOpen(phase) : undefined}
        onclick={canOpen(phase) ? () => (opened = { ...opened, [phase.key]: !isOpen(phase) }) : undefined}
        data-agent-phase={phase.state}
      />
      {#each under as row, j (row.key)}
        {@const end = last && j === under.length - 1}
        {#if row.kind === 'agent'}
          <PhaseAgent
            mark={RUN_AGENT_MARK[row.agent.state]}
            markLabel={row.agent.state === 'queued' ? t('agents.phase.waits') : undefined}
            title={row.agent.label || t('agents.untitled')}
            value={kTokens(row.agent.tokens)}
            detail={row.agent.state === 'failed' ? row.agent.error : null}
            level={1}
            last={end}
            {past}
            data-agent-run={row.agent.state}
          />
        {:else if row.kind === 'finished'}
          <PhaseAgent
            mark="done"
            title={t('agents.phase.finished', { count: row.count })}
            tone="quiet"
            level={1}
            last={end}
            {past}
            expanded={row.open}
            onclick={() => (finishedOpen = { ...finishedOpen, [phase.key]: !row.open })}
            data-agent-finished={phase.key}
          />
        {:else}
          <PhaseAgent
            mark="none"
            title={t('agents.phase.unnamed', { count: row.count })}
            tone="quiet"
            level={1}
            last={end}
            {past}
          />
        {/if}
      {/each}
    {/each}
    {#if node.morePhases > 0}
      <!-- On the phases' words. -->
      <p
        class="flex min-h-row-card items-center pl-[calc(var(--row-x,var(--space-card))+--spacing(4)+var(--space-icon))] text-row text-muted"
      >
        {t('agents.phases.more', { count: node.morePhases })}
      </p>
    {/if}
  </div>
</CardList>
