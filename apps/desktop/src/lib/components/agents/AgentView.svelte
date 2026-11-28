<script lang="ts">
  // One agent, or one workflow: how it stands; its card
  // (tokens, time, model, who started it); what it was asked; a workflow's phases, each with its mark
  // (waits, runs, done, failed, stopped; none while no progress said) and what it holds; its steps,
  // newest first ("No steps yet" only while an agent works, before its first call); its report once
  // it ended; and Stop while the CLI knows it running. Esc goes back to the list and never reaches
  // the chat.
  import { ticking } from '$lib/agents/clock.svelte';
  import {
    agentTime,
    nowLine,
    STEPS_MAX,
    stepsOf,
    subtree,
    type AgentNode,
    type AgentsView,
  } from '$lib/agents/model';
  import type { PhaseState } from '$lib/agents/phases';
  import { agentTitle, endedText, nowText, phaseFacts } from '$lib/agents/words';
  import { workflowPlan } from '$lib/activity/workflow';
  import { formatSpan } from '$lib/chat/format';
  import { modelName } from '$lib/chat/models';
  import {
    CardList,
    fullText,
    KeyValueRow,
    PanelBody,
    Pressable,
    StateMark,
    type MarkState,
  } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { kTokens1 } from '$lib/usage/tokens';
  import { cn } from '$lib/utils';
  import Markdown from '../markdown/Markdown.svelte';
  import StepRow from './StepRow.svelte';
  import { focusBackWhenOff, focusShown } from './focus.svelte';
  import StopButton from './StopButton.svelte';
  import TaskText from './TaskText.svelte';
  import ViewHead from './ViewHead.svelte';

  interface Props {
    node: AgentNode;
    view: AgentsView;
    session: LiveSession;
    cwd: string | null;
    onback: () => void;
    onopen: (key: string) => void;
  }

  let { node, view, session, cwd, onback, onopen }: Props = $props();
  const t = i18n.t;

  let working = $derived(node.state === 'working' || node.state === 'needsYou');
  let workflow = $derived(node.kind === 'workflow');
  const clock = ticking(() => working && node.startedAt !== null);

  const MARK: Readonly<Record<AgentNode['state'], MarkState>> = {
    working: 'working',
    needsYou: 'needsYou',
    done: 'done',
    failed: 'failed',
    stopped: 'stopped',
  };
  const PHASE_MARK: Readonly<Record<PhaseState, MarkState>> = {
    pending: 'available',
    running: 'working',
    done: 'done',
    failed: 'failed',
    stopped: 'stopped',
    unknown: 'none',
  };

  let standing = $derived(working ? nowText(nowLine(node, view), t) : endedText(node, t));
  let time = $derived(agentTime(node, clock.now));
  let plan = $derived(workflow ? workflowPlan(node.input ?? undefined) : null);
  let task = $derived(workflow ? (plan?.description ?? node.prompt) : node.prompt);
  let steps = $derived(stepsOf(node, cwd));
  /** Marks only once a progress or the run's end said how the phases stand. */
  let marked = $derived(node.phases.some((p) => p.state !== 'unknown'));
  let all = $state(false);
  let opened = $state<Readonly<Record<string, boolean>>>({});

  let stopError = $derived(node.taskId ? (session.parts.activity.stopErrors.get(node.taskId) ?? null) : null);
  let stops = $derived(working && node.taskId !== null && session.running);
  let body: HTMLElement | null = $state(null);
  focusBackWhenOff(
    () => stops,
    () => body?.querySelector('[data-agent-stop]'),
  );

  /** Stopping a parent also stops what it started: the deepest first. */
  function stop(): void {
    const ids = subtree(node).flatMap((n) => (n.taskId && !n.stopping ? [n.taskId] : []));
    void sessions.activity.stopMany(session, ids);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    onback();
  }
</script>

<PanelBody bind:ref={body} {onkeydown} data-agent-view={node.key}>
  <ViewHead title={agentTitle(node, t)} tip={node.agentType} {standing} {onback}>
    {#snippet mark()}<StateMark state={MARK[node.state]} />{/snippet}
  </ViewHead>

  <CardList label={t(workflow ? 'agents.card.workflow' : 'agents.card.agent')} data-agent-facts>
    {#if node.tokens !== null}<KeyValueRow name={t('agents.row.tokens')} value={kTokens1(node.tokens)} />{/if}
    {#if time !== null}<KeyValueRow name={t('agents.row.time')} value={formatSpan(time)} />{/if}
    {#if !workflow && node.model}
      <KeyValueRow name={t('agents.row.model')} value={modelName(node.model) ?? node.model} />
    {/if}
    <KeyValueRow
      name={t('agents.row.startedBy')}
      value={node.parent ? agentTitle(node.parent, t) : t('agents.row.thisChat')}
    />
  </CardList>

  {#if task}
    <CardList label={t('agents.card.task')}><TaskText text={task} /></CardList>
  {/if}

  {#if node.phases.length > 0}
    <CardList label={t('agents.card.phases')} data-agent-phases>
      {#each node.phases as phase (phase.key)}
        {@const facts = phaseFacts(phase, t)}
        <p class="flex min-h-9 min-w-0 items-center gap-3 px-[13px] text-row" data-agent-phase={phase.state}>
          {#if marked}
            <StateMark
              state={PHASE_MARK[phase.state]}
              label={phase.state === 'pending' ? t('agents.phase.pending') : undefined}
            />
          {/if}
          <span class={cn('min-w-0 flex-1 truncate', phase.state === 'pending' && 'text-muted')} use:fullText>
            {phase.title}
          </span>
          {#if facts}<span class="shrink-0 text-muted tabular-nums" use:fullText>{facts}</span>{/if}
        </p>
      {/each}
      {#if node.morePhases > 0}
        <p class="flex min-h-9 items-center px-[13px] text-row text-muted">
          {t('agents.phases.more', { count: node.morePhases })}
        </p>
      {/if}
    </CardList>
  {/if}

  {#if steps.length > 0 || (working && !workflow)}
    <CardList label={t('agents.card.steps')} data-agent-steps>
      {#if steps.length === 0}
        <p class="flex min-h-9 items-center px-[13px] text-row text-muted">{t('agents.steps.none')}</p>
      {:else}
        {#each all ? steps : steps.slice(0, STEPS_MAX) as step (step.key)}
          <StepRow
            {step}
            {cwd}
            open={opened[step.key] === true}
            ontoggle={() => (opened = { ...opened, [step.key]: opened[step.key] !== true })}
            onagent={onopen}
          />
        {/each}
        {#if !all && steps.length > STEPS_MAX}
          <Pressable
            inset
            class="flex min-h-9 w-full items-center px-[13px] text-left text-row text-muted over:bg-hover over:text-fg"
            onclick={(event) => {
              const card = event.currentTarget.closest('[data-agent-steps]');
              all = true;
              void focusShown(card, '[data-agent-step]', STEPS_MAX);
            }}
          >
            {t('ui.showAll')}
          </Pressable>
        {/if}
      {/if}
    </CardList>
  {/if}

  {#if !working && node.report}
    <CardList label={t('agents.card.report')} data-agent-report>
      <div class="px-3.5 py-[11px] text-row"><Markdown text={node.report} /></div>
    </CardList>
  {/if}

  {#if stops}
    <StopButton
      label={t(workflow ? 'agents.stop.workflow' : 'agents.stop.agent')}
      stopping={node.stopping}
      error={stopError}
      onstop={stop}
    />
  {/if}
</PanelBody>
