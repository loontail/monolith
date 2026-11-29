<script lang="ts">
  // One agent, or one workflow. An agent: its title and a faint line of its facts (its type, model,
  // tokens and time), Stop at the right of "All agents" while the CLI knows it running; what it was
  // asked, as the message it was given, with who gave it (this chat, or the agent that started it, a
  // link to it); then its own transcript as the chat draws work it opened (agents/feed.ts, the
  // chat's rows): its thoughts, calls and the agents it started on one line, its texts between
  // them, a step opening as in the chat, an agent's row opening that agent here; its newest 100 rows
  // and "Show earlier". While it works, what it does now ends it: the call that runs, else a live
  // line. Once it ended: its report as its answer, why it failed, or that it was stopped. An agent
  // the chat has no call of (a workflow's: the CLI does not send their calls) says so, and how many
  // tools it called. While it works the view follows its end, unless the user scrolled up from it.
  // A workflow: how it stands (the phases it is in, or where it ended) with its tokens, time and
  // agents under it and who started it; what it was asked when that is more than its title; its
  // phases on one line, the one at work open with its agents (PhaseRibbon), or its feed when it has
  // no phases; its report once it ended. Esc goes back to the list and never reaches the chat.
  import { ticking } from '$lib/agents/clock.svelte';
  import { agentFeed, FEED_MAX, feedRuns, onRail } from '$lib/agents/feed';
  import { agentTime, nowLine, subtree, type AgentNode, type AgentsView } from '$lib/agents/model';
  import { agentFactsLine, agentTitle, endedText, nowText, workflowFacts } from '$lib/agents/words';
  import { workflowPlan } from '$lib/activity/workflow';
  import { modelName } from '$lib/chat/models';
  import { stepStart, type Step } from '$lib/chat/steps';
  import { Button, Notice, PanelBody, StateMark } from '$lib/components/ui';
  import { CircleAlert } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import VisibleText from '../cards/VisibleText.svelte';
  import Markdown from '../markdown/Markdown.svelte';
  import AnswerText from '../chat/rows/AnswerText.svelte';
  import LiveLine from '../chat/rows/LiveLine.svelte';
  import StepRow from '../chat/rows/StepRow.svelte';
  import TurnLineRow from '../chat/rows/TurnLineRow.svelte';
  import WorkText from '../chat/rows/WorkText.svelte';
  import { AGENT_MARK } from './marks';
  import PhaseRibbon from './PhaseRibbon.svelte';
  import StartedBy from './StartedBy.svelte';
  import { focusBackWhenOff, focusShown } from './focus.svelte';
  import StopButton from './StopButton.svelte';
  import StopFailed from './StopFailed.svelte';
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
  /** The scroller, and what scrolls in it. */
  let body: HTMLElement | null = $state(null);
  let content: HTMLElement | null = $state(null);

  let working = $derived(node.state === 'working' || node.state === 'needsYou');
  let workflow = $derived(node.kind === 'workflow');
  const clock = ticking(() => working && node.startedAt !== null);

  let time = $derived(agentTime(node, clock.now));
  let plan = $derived(workflow ? workflowPlan(node.input ?? undefined) : null);
  /** What it was asked, unless that is its title again; a workflow's is its script's description. */
  let task = $derived.by(() => {
    const text = workflow ? (plan?.description ?? null) : node.prompt;
    const flat = (s: string) => s.replace(/\s+/gu, ' ').trim().toLowerCase();
    return text && flat(text) !== flat(node.title) ? text : null;
  });
  let facts = $derived(
    workflow ? workflowFacts(node, time, t) : agentFactsLine(node, time, (id) => modelName(id) ?? id, t),
  );

  // ---- Its feed: what it did, oldest first ----

  /** A workflow's phases stand for its feed; one without phases keeps it. */
  let feeds = $derived(!workflow || node.phases.length === 0);
  let feed = $derived(agentFeed(feeds ? (node.item?.children ?? []) : [], node.report));
  let all = $state(false);
  let earlier = $derived(all ? 0 : Math.max(0, feed.entries.length - FEED_MAX));
  let rows = $derived(onRail(earlier > 0 ? feed.entries.slice(earlier) : feed.entries));
  let opened = $state<Readonly<Record<string, boolean>>>({});
  /** The chat has no Agent call of it (a workflow's agent): the CLI sends none of what it does. */
  let unsent = $derived(!workflow && node.item?.kind !== 'subagent');

  /** When a step began, since the agent started: its tooltip says it. */
  function atOf(step: Step): number | null {
    const start = stepStart(step);
    return start === null || node.startedAt === null ? null : Math.max(0, start - node.startedAt);
  }

  /** What it does now, where none of its steps says it (a workflow's standing does): a live line at the end. */
  let liveWord = $derived.by(() => {
    if (!working || workflow || node.stopping || feedRuns(feed.entries)) return null;
    if (node.retrying) return t('agents.now.retrying');
    if (feed.entries.length === 0)
      return node.lastTool ? t('agents.now.use', { target: node.lastTool }) : t('agents.now.starting');
    return t('live.working');
  });

  async function showEarlier(): Promise<void> {
    all = true;
    await focusShown(body, '[data-agent-feed] button', 0);
  }

  // ---- Stop ----

  let stopError = $derived(node.taskId ? (session.parts.activity.stopErrors.get(node.taskId) ?? null) : null);
  let stops = $derived(working && node.taskId !== null && session.running);
  focusBackWhenOff(
    () => stops,
    () => body?.querySelector('[data-agent-stop]'),
  );

  /** Stopping a parent also stops what it started: the deepest first. */
  function stop(): void {
    const ids = subtree(node).flatMap((n) => (n.taskId && !n.stopping ? [n.taskId] : []));
    void sessions.activity.stopMany(session, ids);
  }

  // ---- Following its end while it works ----

  /** Within this many pixels of its end the view counts as at its end, and follows what comes. */
  const AT_END_PX = 24;
  let follow = true;
  function onscroll(): void {
    if (body) follow = body.scrollHeight - body.scrollTop - body.clientHeight <= AT_END_PX;
  }
  $effect(() => {
    const box = body;
    const el = content;
    if (!box || !el || !working || typeof ResizeObserver !== 'function') return;
    const stick = () => {
      if (follow) box.scrollTop = box.scrollHeight;
    };
    stick();
    const watch = new ResizeObserver(stick);
    watch.observe(el);
    return () => watch.disconnect();
  });

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    onback();
  }
</script>

<PanelBody bind:ref={body} {onkeydown} {onscroll} data-agent-view={node.key}>
  <div bind:this={content} class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3.5">
    <ViewHead
      title={agentTitle(node, t)}
      mark={workflow ? workflowMark : undefined}
      standing={workflow ? (working ? nowText(nowLine(node, view), t) : endedText(node, t)) : undefined}
      {facts}
      {onback}
    >
      {#snippet action()}
        {#if stops}
          <StopButton
            label={t(workflow ? 'agents.stop.workflow' : 'agents.stop.agent')}
            stopping={node.stopping}
            onstop={stop}
          />
        {/if}
      {/snippet}
      {#snippet more()}
        <!-- A workflow, or an agent whose task does not show, says who started it here. -->
        {#if workflow || !task}<StartedBy parent={node.parent} as="line" indent={workflow} {onopen} />{/if}
        <StopFailed error={stopError} stopping={node.stopping} />
      {/snippet}
    </ViewHead>

    {#if task}<TaskText text={task} {from} />{/if}

    {#if node.phases.length > 0}
      <PhaseRibbon {node} now={clock.now} />
    {/if}

    {#if feeds && (rows.length > 0 || liveWord !== null || unsent)}
      <div class="grid min-w-0 grid-cols-[minmax(0,1fr)]" data-agent-feed>
        {#if earlier > 0}
          <Button
            variant="ghost"
            size="sm"
            class="-ml-2 mb-1 self-start"
            onclick={showEarlier}
            data-agent-earlier
          >
            {t('agents.feed.earlier')}
          </Button>
        {/if}
        {#each rows as row, i (row.key)}
          {@const onLine = liveWord !== null && i === rows.length - 1 ? false : row.last}
          {#if row.kind === 'step'}
            <StepRow
              step={row.step}
              at={atOf(row.step)}
              {cwd}
              first={row.first}
              last={onLine}
              open={opened[row.key] === true}
              onToggle={() => (opened = { ...opened, [row.key]: opened[row.key] !== true })}
              onAgent={onopen}
            />
          {:else}
            <WorkText item={row.item} first={row.first} last={onLine} />
          {/if}
        {/each}
        {#if liveWord !== null}
          <!-- What it does now ends its line, as its running call would. -->
          <div class="relative" data-agent-live>
            {#if rows.some((r) => r.kind === 'step')}
              <span
                class="pointer-events-none absolute top-0 left-[7.5px] h-0.5 w-px bg-line-strong"
                aria-hidden="true"
              ></span>
            {/if}
            <LiveLine
              {session}
              live={{ kind: 'working' }}
              {cwd}
              open={false}
              opens={false}
              movable={null}
              word={liveWord}
              onToggle={() => {}}
            />
          </div>
        {/if}
        {#if unsent}
          <p class="text-row text-muted" data-agent-unsent>{t('agents.feed.unsent')}</p>
        {/if}
      </div>
    {/if}

    {#if !working}
      {#if node.report && (node.state === 'done' || workflow)}
        <div class="text-row" data-agent-report>
          {#if feed.answer}<AnswerText item={feed.answer} />{:else}<Markdown text={node.report} />{/if}
        </div>
      {:else if node.state === 'failed' && !workflow}
        <Notice icon={CircleAlert} tone="error" data-agent-failed>
          <span class="select-text"><VisibleText text={node.error ?? t('agents.state.failed')} /></span>
        </Notice>
      {:else if node.state === 'stopped' && !workflow}
        <TurnLineRow line={{ kind: 'stopped' }} account="" model="" movedTo={null} />
      {/if}
    {/if}
  </div>
</PanelBody>

{#snippet workflowMark()}<StateMark state={AGENT_MARK[node.state]} />{/snippet}

{#snippet from()}
  {#if node.parent}
    {@const parent = node.parent}
    <span>{t('agents.task.fromAgent')}</span>
    <Button variant="link" size="sm" class="min-w-0" onclick={() => onopen(parent.key)} data-agent-parent>
      <span class="truncate">{agentTitle(parent, t)}</span>
    </Button>
  {:else}
    <span>{t('agents.task.fromChat')}</span>
  {/if}
{/snippet}
