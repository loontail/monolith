<script lang="ts">
  // A workflow's phases in the Agents list, as a branch of its row (`phaseBranch`): while it works the
  // phases it is past in one row with how many agents they had, each phase at work with its agents at
  // work under it, the phases ahead in one row, "next"; once it ended every phase with its agents and
  // its time. Its rows are rows of the list: Up and Down reach them, and each opens the workflow.
  import type { AgentNode } from '$lib/agents/model';
  import type { BranchRow } from '$lib/agents/phases';
  import { branchValue, phaseCount } from '$lib/agents/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { kTokens } from '$lib/usage/tokens';
  import { PHASE_MARK, RUN_AGENT_MARK } from './marks';
  import PhaseAgent from './PhaseAgent.svelte';
  import PhaseRow from './PhaseRow.svelte';

  interface Props {
    node: AgentNode;
    rows: readonly BranchRow[];
    /** Rows of the agents it started hang under the branch. */
    more: boolean;
    onopen: (key: string) => void;
  }

  let { node, rows, more, onopen }: Props = $props();
  const t = i18n.t;

  /** Each row with where it hangs: a phase off the workflow, an agent off the phase above it. */
  let placed = $derived.by(() => {
    const top = rows.flatMap((r, i) => (r.kind === 'fold' || r.kind === 'phase' ? [i] : []));
    const lastTop = top.at(-1) ?? -1;
    return rows.map((row, i) => {
      if (row.kind === 'fold' || row.kind === 'phase') {
        const kids = rows[i + 1]?.kind === 'agent' || rows[i + 1]?.kind === 'more';
        return { row, level: 1, bars: [] as boolean[], last: i === lastTop && !more, kids };
      }
      const parent = top.findLast((at) => at < i) ?? -1;
      const next = rows[i + 1];
      const end = !next || next.kind === 'fold' || next.kind === 'phase';
      return { row, level: 2, bars: [!(parent === lastTop && !more)], last: end, kids: false };
    });
  });

  const open = () => onopen(node.key);
  const key = (row: BranchRow) => `${node.key}/${row.key}`;
</script>

{#each placed as { row, level, bars, last, kids } (row.key)}
  {#if row.kind === 'fold'}
    <PhaseRow
      mark={row.state === 'done' ? 'done' : 'available'}
      markLabel={row.state === 'pending' ? t('agents.phase.pending') : undefined}
      title={row.titles.join(', ')}
      tone="quiet"
      value={branchValue(row, t)}
      {level}
      {bars}
      {last}
      onclick={open}
      data-agent-row={key(row)}
      data-agent-phase={row.state}
    />
  {:else if row.kind === 'phase'}
    {@const phase = row.phase}
    {@const ended = node.state !== 'working' && node.state !== 'needsYou'}
    <PhaseRow
      mark={PHASE_MARK[phase.state]}
      markLabel={phase.state === 'pending' ? t('agents.phase.pending') : undefined}
      title={phase.title}
      tone={phase.state === 'running' || phase.state === 'failed'
        ? 'now'
        : phase.state === 'pending'
          ? 'quiet'
          : 'plain'}
      count={ended ? phaseCount(phase, t) : undefined}
      value={branchValue(row, t)}
      {level}
      {bars}
      {last}
      hasKids={kids}
      onclick={open}
      data-agent-row={key(row)}
      data-agent-phase={phase.state}
    />
  {:else if row.kind === 'agent'}
    <PhaseAgent
      mark={RUN_AGENT_MARK[row.agent.state]}
      title={row.agent.label || t('agents.untitled')}
      value={kTokens(row.agent.tokens)}
      {level}
      {bars}
      {last}
      onclick={open}
      data-agent-row={key(row)}
    />
  {:else}
    <PhaseAgent
      mark="none"
      title={t('agents.phase.atWork', { count: row.count })}
      tone="quiet"
      {level}
      {bars}
      {last}
      onclick={open}
      data-agent-row={key(row)}
    />
  {/if}
{/each}
