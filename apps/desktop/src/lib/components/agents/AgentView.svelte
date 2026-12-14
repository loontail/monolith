<script lang="ts">
  // One agent, or one workflow. An agent: its title and a faint line of its facts (its type, model,
  // tokens, tools and time; a spinner while it works, a check once it is done), Stop at the right of
  // "All agents" while the CLI knows it running; then its work as the chat draws a turn's opened work
  // (agents/feed.ts), newest first, on one line: each thought with an estimate of its words and when
  // it came, each call a step that opens in place, each text it said between them with Copy (no
  // Fork: its conversation does not go on from here), an agent's Open opening that agent here. While
  // it works the newest on the line is what it does now (the step that runs, else what it is at);
  // once it ended, its report stands above the line as its answer. Its newest 100 entries, then
  // "Show N older"; what it was asked is its oldest message, at the very end, with who gave it (this
  // chat, or the agent that started it, a link to it). Why it failed, or that it was stopped, stands
  // over its work. An agent the chat has no call of (a workflow's: the
  // CLI does not send their calls) says so. A workflow: how it stands (the phases it is in, or where
  // it ended) with its tokens, time and agents under it and who started it; what it was asked when
  // that is more than its title; its phases on one line, the one at work open with its agents
  // (PhaseRibbon), or its feed when it has no phases; its report once it ended. Esc goes back to the
  // list and never reaches the chat.
  import { ticking } from '$lib/agents/clock.svelte';
  import { agentFeed, FEED_MAX, feedRuns } from '$lib/agents/feed';
  import { agentTime, nowLine, subtree, type AgentNode, type AgentsView } from '$lib/agents/model';
  import { agentFactsLine, agentTitle, endedText, nowText, workflowFacts } from '$lib/agents/words';
  import { workflowPlan } from '$lib/activity/workflow';
  import { modelName } from '$lib/chat/models';
  import {
    Button,
    CutText,
    Notice,
    PanelBody,
    scrollEdge,
    Spinner,
    StateMark,
  } from '@monolith/design-system';
  import { ChevronDown, CircleAlert, CircleCheck } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import VisibleText from '../cards/VisibleText.svelte';
  import Markdown from '../markdown/Markdown.svelte';
  import AnswerMessage from '../chat/rows/AnswerMessage.svelte';
  import CallStep from '../chat/rows/CallStep.svelte';
  import MessageFoot from '../chat/rows/MessageFoot.svelte';
  import StepLine from '../chat/rows/StepLine.svelte';
  import TextStep from '../chat/rows/TextStep.svelte';
  import ThoughtStep from '../chat/rows/ThoughtStep.svelte';
  import TurnLineRow from '../chat/rows/TurnLineRow.svelte';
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
  /** The scroller. */
  let body: HTMLElement | null = $state(null);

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

  // ---- Its work: what it did, newest first ----

  /** A workflow's phases stand for its work; one without phases keeps it. */
  let feeds = $derived(!workflow || node.phases.length === 0);
  let feed = $derived(agentFeed(feeds ? (node.item?.children ?? []) : [], node.report));
  let all = $state(false);
  /** Entries older than the newest ones shown, until "Show N older". */
  let older = $derived(all ? 0 : Math.max(0, feed.entries.length - FEED_MAX));
  let rows = $derived((older > 0 ? feed.entries.slice(older) : feed.entries).toReversed());
  /** Steps opened in place, and those whose body is shown whole. */
  let opened = $state<Readonly<Record<string, boolean>>>({});
  let shown = $state<Readonly<Record<string, boolean>>>({});
  /** The chat has no Agent call of it (a workflow's agent): the CLI sends none of what it does. */
  let unsent = $derived(!workflow && node.item?.kind !== 'subagent');
  /** Its report as its answer, where none of its texts was it. */
  let reportOnly = $derived(
    !working && !workflow && node.state === 'done' && node.report !== null && feed.answer === null,
  );
  let agentStart = $derived(node.startedAt);

  /** What it does now, where no step on its line says it (a workflow's standing does): newest on the line. */
  let liveWord = $derived.by(() => {
    if (!working || workflow || node.stopping || feedRuns(feed.entries)) return null;
    if (node.retrying) return t('agents.now.retrying');
    if (feed.entries.length === 0)
      return node.lastTool ? t('agents.now.use', { target: node.lastTool }) : t('agents.now.starting');
    return t('live.working');
  });
  /** What stands on the line before its entries. */
  let ahead = $derived(liveWord === null ? 0 : 1);
  let onLine = $derived(rows.length + ahead);

  /** The older entries come under the ones shown, and the keys go to the first of them. */
  async function showOlder(): Promise<void> {
    const at = rows.length;
    all = true;
    await focusShown(body, '[data-agent-line] > [data-feed-message]', at);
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

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    onback();
  }
</script>

<!-- New messages come on top: what is read below them stays where it is (the scroll anchors to it). -->
<PanelBody bind:ref={body} {onkeydown} {@attach scrollEdge} data-agent-view={node.key}>
  <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3.5">
    <ViewHead
      title={agentTitle(node, t)}
      mark={workflow ? workflowMark : undefined}
      standing={workflow ? (working ? nowText(nowLine(node, view), t) : endedText(node, t)) : undefined}
      facts={workflow ? facts : agentFacts}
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

    {#if workflow && task}<TaskText text={task} {from} />{/if}

    {#if node.phases.length > 0}
      <PhaseRibbon {node} now={clock.now} />
    {/if}

    {#if !working && !workflow && node.state === 'failed'}
      <Notice icon={CircleAlert} tone="error" data-agent-failed>
        <span class="select-text"><VisibleText text={node.error ?? t('agents.state.failed')} /></span>
      </Notice>
    {:else if !working && !workflow && node.state === 'stopped'}
      <TurnLineRow line={{ kind: 'stopped' }} account="" model="" movedTo={null} />
    {/if}

    {#if feeds && (rows.length > 0 || liveWord !== null || unsent || reportOnly || feed.answer || (!workflow && task))}
      <div class="mt-1 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-section text-row" data-agent-feed>
        {#if reportOnly && node.report}
          {@const report = node.report}
          <div class="group/message min-w-0" data-message-group data-agent-report>
            <div tabindex="-1" data-message><Markdown text={report} /></div>
            <MessageFoot meta="" copy={() => report} copyLabel={t('work.copyAnswer')} always />
          </div>
        {:else if feed.answer}
          <div class="min-w-0" data-agent-report>
            <AnswerMessage item={feed.answer} last={!working} {agentStart} />
          </div>
        {/if}
        {#if onLine > 0}
          <!-- Its work on one line, newest on top. -->
          <div class="grid min-w-0 grid-cols-[minmax(0,1fr)]" data-agent-line>
            {#if liveWord !== null}
              <StepLine first last={onLine === 1}>
                <p class="flex min-h-row min-w-0 items-center gap-icon text-row text-muted" data-agent-live>
                  <span class="grid size-4 shrink-0 place-items-center"><Spinner /></span>
                  <CutText text={liveWord} class="shimmer" />
                </p>
              </StepLine>
            {/if}
            {#each rows as row, i (row.key)}
              {@const first = i + ahead === 0}
              {@const last = i + ahead === onLine - 1}
              <div class="min-w-0" tabindex="-1" data-feed-message={row.kind}>
                {#if row.kind === 'thought'}
                  <ThoughtStep item={row.item} {first} {last} {agentStart} />
                {:else if row.kind === 'text'}
                  <TextStep item={row.item} {first} {last} {agentStart} />
                {:else}
                  <CallStep
                    step={row.step}
                    {first}
                    {last}
                    {cwd}
                    open={opened[row.key] === true}
                    whole={shown[row.key] === true}
                    onToggle={() => (opened = { ...opened, [row.key]: opened[row.key] !== true })}
                    onWhole={() => (shown = { ...shown, [row.key]: shown[row.key] !== true })}
                    {session}
                    onAgent={onopen}
                  />
                {/if}
              </div>
            {/each}
          </div>
        {/if}
        {#if older > 0}
          <div class="flex justify-center">
            <Button variant="ghost" size="sm" onclick={showOlder} data-agent-older>
              {#snippet leading()}<ChevronDown size={14} class="shrink-0" />{/snippet}
              {t(older === 1 ? 'agents.feed.older.one' : 'agents.feed.older', { count: older })}
            </Button>
          </div>
        {/if}
        {#if unsent}
          <p class="text-row text-muted" data-agent-unsent>{t('agents.feed.unsent')}</p>
        {/if}
        {#if !workflow && task}
          <!-- What it was asked is its oldest message: at the end, on the right as the user's own. -->
          <div class="flex min-w-0 flex-col items-end" data-feed-message="task">
            <div class="max-w-[92%] min-w-0"><TaskText text={task} {from} /></div>
          </div>
        {/if}
      </div>
    {/if}

    {#if !working && workflow && node.report}
      <div class="text-row" data-agent-report><Markdown text={node.report} /></div>
    {/if}
  </div>
</PanelBody>

{#snippet workflowMark()}<StateMark state={AGENT_MARK[node.state]} />{/snippet}

{#snippet agentFacts()}
  <span class="inline-flex min-w-0 items-center gap-1.5">
    {#if working}<Spinner size={9} />{:else if node.state === 'done'}<CircleCheck
        size={14}
        class="shrink-0 text-ok"
      />{/if}
    <CutText text={facts} />
  </span>
{/snippet}

{#snippet from()}
  {#if node.parent}
    {@const parent = node.parent}
    <span>{t('agents.task.fromAgent')}</span>
    <Button variant="link" size="sm" class="min-w-0" onclick={() => onopen(parent.key)} data-agent-parent>
      <CutText text={agentTitle(parent, t)} />
    </Button>
  {:else}
    <span>{t('agents.task.fromChat')}</span>
  {/if}
{/snippet}
