<script lang="ts">
  // The Agents panel's list. Every agent's row says at its right how long it runs or ran, its tokens
  // faint under that ("0:48" over "48k"; after it, "0:31 · 33k", in a row of one line); an agent it
  // started says its time alone. Working: a tree by parent on one unbroken line, what a root does
  // now under its title with the verb shimmering as the chat's ("Reading lifecycle.rs"), a workflow
  // with its phases as a branch of its row (the one it is in with its agents at work). Commands:
  // background commands and watchers that run, each with how long it runs. Scheduled. Finished:
  // what ended, agents, workflows and commands alike, the newest first, so nothing that runs stands
  // among them; one that failed says so in red under its title (its reason, where known), one that
  // was stopped says so too; a workflow is folded with its phases a click on its chevron away (kept
  // while the panel lives). Finished shows the last 50, then "Show all". A group without rows is not
  // shown.
  // Rows are buttons: Up and Down move between them, Enter opens one, Right and Left unfold and fold
  // a finished workflow's phases. A row that stops says so where its number stands, so it keeps its
  // height.
  import { ticking } from '$lib/agents/clock.svelte';
  import {
    agentTime,
    commandTime,
    type CommandNode,
    commandTitle,
    FINISHED_MAX,
    firstLine,
    nowLine,
    treeRows,
    type AgentNode,
    type AgentsView,
  } from '$lib/agents/model';
  import { phaseBranch } from '$lib/agents/phases';
  import { agentTitle, agentValue, nowWords, scheduleTitle, workflowEnded } from '$lib/agents/words';
  import { formatMoment, formatSpan } from '$lib/chat/format';
  import {
    CardList,
    ItemRow,
    KidList,
    KidRow,
    PanelBody,
    Pressable,
    scrollEdge,
  } from '@monolith/design-system';
  import { ChevronRight, Clock } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { focusShown } from './focus.svelte';
  import { AGENT_MARK } from './marks';
  import WorkflowBranch from './WorkflowBranch.svelte';

  interface Props {
    view: AgentsView;
    /** Rows "Started agents" points out. */
    marked: ReadonlySet<string>;
    /** Finished workflows whose phases show. */
    unfolded: ReadonlySet<string>;
    onfold: (key: string, open: boolean) => void;
    onopen: (key: string) => void;
  }

  let { view, marked, unfolded, onfold, onopen }: Props = $props();
  const t = i18n.t;

  /** Deeper than three, an agent keeps the third indent. */
  const DEEPEST = 3;

  // Ticks while anything listed runs: its time goes on.
  const clock = ticking(() => view.working.length > 0 || view.commands.some((c) => c.startedAt !== null));

  let allFinished = $state(false);
  let finished = $derived(allFinished ? view.finished : view.finished.slice(0, FINISHED_MAX));
  let empty = $derived(
    view.working.length + view.commands.length + view.scheduled.length + view.finished.length === 0,
  );

  /** An agent another one started says its time alone: its tokens are in its view. */
  function kidTime(node: AgentNode): string | undefined {
    if (node.stopping) return t('agents.now.stopping');
    const time = agentTime(node, clock.now);
    return time === null ? undefined : formatSpan(time);
  }

  function onkeydown(event: KeyboardEvent): void {
    const at = document.activeElement;
    const fold = at instanceof HTMLElement ? at.dataset.agentFold : undefined;
    if (fold && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      onfold(fold, event.key === 'ArrowRight');
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[data-agent-row]')];
    const from = rows.findIndex((r) => r === at);
    if (from < 0) return;
    const next =
      rows[event.key === 'ArrowDown' ? Math.min(rows.length - 1, from + 1) : Math.max(0, from - 1)];
    event.preventDefault();
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  }

  /**
   * How a row of Finished ended, under its title: why it failed, where known (its red mark says that
   * it did), or that it was stopped.
   */
  function endedLine(node: AgentNode | CommandNode): { text: string; tone: 'error' | 'muted' } | null {
    if (node.state === 'failed') {
      const reason = node.type === 'agent' && node.error ? firstLine(node.error) : '';
      return reason ? { text: reason, tone: 'error' } : null;
    }
    if (node.state === 'stopped') return { text: t('agents.state.stopped'), tone: 'muted' };
    return null;
  }

  /** "Show all" of a group: the rest shows, and the focus goes to the first of it. */
  function showAll(event: MouseEvent, all: () => void, shown: number): void {
    const group = (event.currentTarget as HTMLElement).closest('[data-agents-group]');
    all();
    void focusShown(group, '[data-agent-row]', shown);
  }
</script>

{#if empty}
  <div class="p-2 pt-[calc(var(--head-room,0px)+--spacing(1))]" data-agents-state="empty">
    <p class="px-2 py-2 text-muted">{t('agents.empty')}</p>
  </div>
{:else}
  <PanelBody sections {onkeydown} {@attach scrollEdge} data-agents-list>
    {#if view.working.length > 0}
      <CardList label={t('agents.working')} data-agents-group="working">
        {#each view.working as root (root.key)}
          {@const rows = treeRows([root]).slice(1)}
          {@const branch = root.kind === 'workflow' ? phaseBranch(root.phases, root.state) : []}
          {@const now = nowWords(nowLine(root, view), t)}
          {@const value = agentValue(root, agentTime(root, clock.now))}
          <ItemRow
            mark={AGENT_MARK[root.state]}
            title={agentTitle(root, t)}
            value={value.value}
            valueNote={value.note}
            hasKids={rows.length + branch.length > 0}
            selected={marked.has(root.key)}
            onclick={() => onopen(root.key)}
            data-agent-row={root.key}
          >
            {#snippet detail()}<span class={now.live ? 'shimmer' : undefined} data-agent-now>
                {now.word}
              </span>{now.target ? ` ${now.target}` : ''}{/snippet}
          </ItemRow>
          {#if rows.length + branch.length > 0}
            <KidList>
              {#if branch.length > 0}
                <WorkflowBranch node={root} rows={branch} more={rows.length > 0} {onopen} />
              {/if}
              {#each rows as row (row.node.key)}
                <KidRow
                  mark={AGENT_MARK[row.node.state]}
                  title={agentTitle(row.node, t)}
                  value={kidTime(row.node)}
                  level={Math.min(row.level, DEEPEST)}
                  bars={row.bars.slice(0, DEEPEST - 1)}
                  last={row.last}
                  hasKids={row.node.children.length > 0 && row.level < DEEPEST}
                  selected={marked.has(row.node.key)}
                  onclick={() => onopen(row.node.key)}
                  data-agent-row={row.node.key}
                />
              {/each}
            </KidList>
          {/if}
        {/each}
      </CardList>
    {/if}

    {#if view.commands.length > 0}
      <CardList label={t('agents.commands')} data-agents-group="commands">
        {#each view.commands as node (node.key)}
          {@render command(node)}
        {/each}
      </CardList>
    {/if}

    {#if view.scheduled.length > 0}
      <CardList label={t('agents.scheduled')} data-agents-group="scheduled">
        {#each view.scheduled as node (node.key)}
          <ItemRow
            icon={Clock}
            title={scheduleTitle(node, t)}
            value={node.job.nextFireAt === null ? undefined : formatMoment(node.job.nextFireAt)}
            onclick={() => onopen(node.key)}
            data-agent-row={node.key}
          />
        {/each}
      </CardList>
    {/if}

    {#if view.finished.length > 0}
      <CardList label={t('agents.finished')} data-agents-group="finished">
        {#each finished as node (node.key)}
          {#if node.type === 'command'}
            {@render command(node)}
          {:else if node.kind === 'workflow' && node.phases.length > 0}
            {@render workflow(node)}
          {:else}
            {@const value = agentValue(node, agentTime(node, clock.now))}
            {@const ended = endedLine(node)}
            <ItemRow
              mark={AGENT_MARK[node.state]}
              title={agentTitle(node, t)}
              detail={ended?.text}
              detailTone={ended?.tone}
              value={value.value}
              valueNote={value.note}
              selected={marked.has(node.key)}
              onclick={() => onopen(node.key)}
              data-agent-row={node.key}
            />
          {/if}
        {/each}
        {#if !allFinished && view.finished.length > FINISHED_MAX}
          {@render more((event) => showAll(event, () => (allFinished = true), FINISHED_MAX))}
        {/if}
      </CardList>
    {/if}
  </PanelBody>
{/if}

<!-- A command, as it runs or once it ended: how long it runs or ran, and how it ended. -->
{#snippet command(node: CommandNode)}
  {@const time = commandTime(node, clock.now)}
  {@const ended = endedLine(node)}
  <ItemRow
    mark={AGENT_MARK[node.state]}
    title={commandTitle(node)}
    mono={node.command !== null}
    detail={ended?.text}
    detailTone={ended?.tone}
    value={node.stopping ? t('agents.now.stopping') : time === null ? undefined : formatSpan(time)}
    selected={marked.has(node.key)}
    onclick={() => onopen(node.key)}
    data-agent-row={node.key}
  />
{/snippet}

{#snippet workflow(node: AgentNode)}
  {@const open = unfolded.has(node.key)}
  {@const line = workflowEnded(node, t)}
  {@const value = agentValue(node, agentTime(node, clock.now))}
  <div class="flex min-w-0">
    <ItemRow
      class="min-w-0 flex-1"
      mark={AGENT_MARK[node.state]}
      title={agentTitle(node, t)}
      detail={line || undefined}
      detailTone={node.state === 'failed' ? 'error' : 'muted'}
      value={value.value}
      valueNote={value.note}
      hasKids={open}
      selected={marked.has(node.key)}
      onclick={() => onopen(node.key)}
      data-agent-row={node.key}
      data-agent-fold={node.key}
    />
    <span class="grid w-8 shrink-0 place-items-center">
      <Pressable
        inset
        class="grid size-6 place-items-center rounded-sm text-faint over:bg-hover over:text-fg"
        aria-expanded={open}
        aria-label={t('agents.workflow.showPhases')}
        onclick={() => onfold(node.key, !open)}
        data-agent-unfold={node.key}
      >
        <ChevronRight size={14} class="chevron-turn" data-open={open || undefined} />
      </Pressable>
    </span>
  </div>
  {#if open}
    <KidList>
      <WorkflowBranch {node} rows={phaseBranch(node.phases, node.state)} more={false} {onopen} />
    </KidList>
  {/if}
{/snippet}

{#snippet more(onclick: (event: MouseEvent) => void)}
  <Pressable
    inset
    class="flex min-h-row-card w-full items-center px-[var(--row-x,var(--space-card))] text-left text-muted over:bg-hover over:text-fg"
    {onclick}
    data-agents-all
  >
    {t('ui.showAll')}
  </Pressable>
{/snippet}
