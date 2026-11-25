<script lang="ts">
  // One task in the Activity tab (W3-01a, orchestration §7): its kind, name and live facts
  // ("Background · 3 tools · 9k · 0:31", a shell's "stops 14:52" from its time limit),
  // Stop (an agent's or workflow's asks first, naming the agents it started), Output for
  // shells and watchers, and Show in chat. Nested tasks sit under their parent with a guide
  // line. Every control is the user's click. W3-01c: a workflow's row lists the phases its
  // Workflow call planned (from the call's input; progress per phase is W6-03's).
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import CircleStop from '@lucide/svelte/icons/circle-stop';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Locate from '@lucide/svelte/icons/locate';
  import Square from '@lucide/svelte/icons/square';
  import { callTimeout, callTokens, formatElapsed, hasOutput, taskFacts } from '$lib/activity/model';
  import { workflowPlan } from '$lib/activity/workflow';
  import { formatClock, formatTokens } from '$lib/chat/format';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { BackgroundTask } from '$lib/stores/activity.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import { KIND_ICON, KIND_LABEL } from './kinds';
  import TaskOutput from './TaskOutput.svelte';

  let {
    session,
    task,
    level = 0,
    descendants = 0,
    now,
  }: {
    session: LiveSession;
    task: BackgroundTask;
    /** Its depth in the Running tree (a guide line per level). */
    level?: number;
    /** Running tasks it started (its Stop ends them too). */
    descendants?: number;
    now: number;
  } = $props();
  const t = i18n.t;

  let activity = $derived(session.parts.activity);
  let running = $derived(task.status === 'running');
  let Icon = $derived(KIND_ICON[task.kind]);
  // The call's block or row in the chat, for "Show in chat" and the agent's type.
  let call = $derived(task.toolUseId ? session.timeline.get(task.toolUseId) : undefined);
  let type = $derived(
    task.kind === 'workflow'
      ? task.workflowName
      : (task.subagentType ?? (call?.kind === 'subagent' ? call.agentType : null)),
  );
  let title = $derived(
    task.title || (call?.kind === 'subagent' ? call.description : '') || t('activity.untitled'),
  );
  let name = $derived([t(KIND_LABEL[task.kind]), type, title].filter(Boolean).join(' · '));
  let facts = $derived(
    taskFacts(task, now, {
      usage: activity.usageOf(task),
      total: callTokens(call),
      timeoutMs: callTimeout(call),
    }),
  );
  // What its end said: why it failed, else the CLI's line. An agent's answer shows in its block.
  let note = $derived(task.status === 'failed' && task.error ? task.error : task.report ? '' : task.summary);
  let stopping = $derived(activity.stopping.includes(task.taskId));
  let canStop = $derived(running && session.running);
  let outputOpen = $derived(activity.outputOpen.includes(task.taskId));
  let confirming = $derived(activity.rowConfirm === task.taskId);
  let guides = $derived([...Array(level).keys()]);
  // A workflow's planned phases, from its call's input (null: the input lists none).
  let phases = $derived(
    task.kind === 'workflow' && call?.kind === 'tool' && call.name === 'Workflow'
      ? workflowPlan(call.input)
      : null,
  );

  const STATUS: Record<Exclude<BackgroundTask['status'], 'running'>, MessageKey> = {
    completed: 'activity.status.completed',
    failed: 'activity.status.failed',
    stopped: 'activity.status.stopped',
    ended: 'activity.status.ended',
  };
  const CONFIRM: Partial<Record<BackgroundTask['kind'], MessageKey>> = {
    agent: 'activity.row.confirm.agent',
    workflow: 'activity.row.confirm.workflow',
    remote: 'activity.row.confirm.remote',
  };

  let details = $derived.by((): string[] => {
    const out: string[] = [];
    // A running task is in the background unless it says otherwise (the turn's own call).
    if (running) {
      if (stopping) out.push(t('activity.row.stopping'));
      if (!task.background) out.push(t('activity.row.foreground'));
    } else out.push(t(STATUS[task.status as Exclude<BackgroundTask['status'], 'running'>]));
    if (facts.tools !== null)
      out.push(t(facts.tools === 1 ? 'activity.tools.one' : 'activity.tools', { count: facts.tools }));
    if (facts.tokens !== null) out.push(t('activity.tokens', { tokens: formatTokens(facts.tokens) }));
    if (facts.elapsedMs >= 1000) out.push(formatElapsed(facts.elapsedMs));
    return out;
  });

  function stop(confirmed: boolean): void {
    if (!canStop || stopping) return;
    void sessions.activity.stopFromRow(session, task.taskId, confirmed);
  }

  function toggleOutput(): void {
    if (outputOpen) sessions.activity.closeOutput(session, task.taskId);
    else void sessions.activity.openOutput(session, task.taskId);
  }
</script>

<li
  class="relative"
  style:padding-left="{level * 12}px"
  data-task-row={task.taskId}
  data-kind={task.kind}
  data-status={task.status}
  data-level={level}
>
  {#each guides as i (i)}
    <!-- Guide lines: one per level, at the parent's icon. -->
    <span class="absolute top-0 bottom-0 w-px bg-border" style:left="{i * 12 + 19}px" aria-hidden="true"
    ></span>
  {/each}
  <div class="flex min-h-8 min-w-0 items-center gap-2 pr-2 pl-3 text-[12.5px]">
    <span class="grid size-4 shrink-0 place-items-center" aria-hidden="true">
      {#if running}
        <LoaderCircle class="size-[14px] animate-spin text-muted-foreground" />
      {:else if task.status === 'failed'}
        <CircleX class="size-[14px] text-state-error" />
      {:else if task.status === 'stopped' || task.status === 'ended'}
        <CircleStop class="size-[14px] text-muted-foreground" />
      {:else}
        <CircleCheck class="size-[14px] text-state-done" />
      {/if}
    </span>
    <Icon class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    <span class="flex min-w-0 items-baseline gap-1.5 overflow-hidden whitespace-nowrap" title={name}>
      <span class="shrink-0 font-medium text-foreground">{t(KIND_LABEL[task.kind])}</span>
      {#if type}<span class="shrink-0 text-body">{type}</span>{/if}
      <span
        class={cn('min-w-0 truncate text-muted-foreground', task.kind === 'shell' && 'font-mono text-[12px]')}
      >
        {title}
      </span>
    </span>
    <span class="min-w-1 flex-1"></span>
    {#if canStop}
      <button
        type="button"
        class="flex h-6 shrink-0 items-center gap-1 rounded-md border border-border-strong px-1.5 text-[11.5px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground disabled:opacity-40"
        aria-label={t('activity.row.stop.hint', { name })}
        title={t('activity.row.stop.hint', { name })}
        disabled={stopping}
        data-task-stop
        onclick={() => stop(false)}
      >
        <Square class="size-3" />{t('activity.row.stop')}
      </button>
    {/if}
  </div>
  <div class="flex min-w-0 items-center gap-1.5 pr-2 pb-1.5 pl-[52px] text-[11.5px] leading-4 text-faint">
    <span class="flex min-w-0 items-center gap-x-1.5 overflow-hidden whitespace-nowrap">
      {#each details as detail, i (i)}
        {#if i > 0}<span aria-hidden="true">·</span>{/if}
        <span class={cn('tabular-nums', i === 0 && task.status === 'failed' && 'text-state-error')}>
          {detail}
        </span>
      {/each}
      {#if facts.stopsAt !== null}
        <span aria-hidden="true">·</span>
        <span class="tabular-nums" title={t('activity.row.stopsAt.hint')} data-stops-at>
          {t('activity.row.stopsAt', { time: formatClock(facts.stopsAt) })}
        </span>
      {/if}
      {#if running && task.lastTool}
        <span aria-hidden="true">·</span>
        <span class="min-w-0 truncate">{t('activity.row.lastTool', { tool: task.lastTool })}</span>
      {/if}
    </span>
    <span class="min-w-1 flex-1"></span>
    {#if hasOutput(task.kind)}
      <button
        type="button"
        class="flex shrink-0 items-center gap-0.5 rounded px-1 text-muted-foreground hover:bg-hover hover:text-foreground"
        aria-expanded={outputOpen}
        data-task-output-toggle
        onclick={toggleOutput}
      >
        <ChevronRight class={cn('size-3 transition-transform duration-150', outputOpen && 'rotate-90')} />
        {t('activity.row.output')}
      </button>
    {/if}
    {#if call}
      <button
        type="button"
        class="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-hover hover:text-foreground"
        aria-label={t('activity.row.showInChat')}
        title={t('activity.row.showInChat')}
        data-task-show
        onclick={() => sessions.activity.reveal(session, call.key)}
      >
        <Locate class="size-3.5" />
      </button>
    {/if}
  </div>
  {#if phases}
    <p
      class="truncate pr-3 pb-1.5 pl-[52px] text-[11.5px] leading-4 text-faint"
      title={t('activity.workflow.progressNote')}
      data-workflow-phases={phases.phases?.length ?? 0}
    >
      {#if phases.phases}
        {t('activity.workflow.phases')}:
        <span class="text-muted-foreground">{phases.phases.join(' → ')}</span>
        {#if phases.morePhases > 0}{t('activity.workflow.phases.more', { count: phases.morePhases })}{/if}
      {:else}
        {t('activity.workflow.phases.none')}
      {/if}
    </p>
  {/if}
  {#if note && !running}
    <p class="pr-3 pb-1.5 pl-[52px] text-[11.5px] leading-4 text-muted-foreground select-text">
      {note}
    </p>
  {/if}
  {#if confirming && canStop}
    <div
      class="mx-3 mb-2 ml-[52px] rounded-md border border-state-error/35 bg-card px-2.5 py-2"
      role="alertdialog"
      aria-label={t('activity.row.stop.hint', { name })}
      data-task-confirm
    >
      <p class="text-[12px] leading-4 text-body">{t(CONFIRM[task.kind] ?? 'activity.row.confirm.agent')}</p>
      {#if descendants > 0}
        <p class="mt-0.5 text-[11.5px] leading-4 text-muted-foreground">
          {descendants === 1
            ? t('activity.row.confirm.children.one')
            : t('activity.row.confirm.children', { count: descendants })}
        </p>
      {/if}
      <div class="mt-2 flex justify-end gap-1.5">
        <button
          type="button"
          class="h-6 rounded-md px-2 text-[11.5px] text-muted-foreground hover:bg-hover hover:text-foreground"
          onclick={() => sessions.activity.cancelRowStop(session)}
        >
          {t('activity.row.confirm.cancel')}
        </button>
        <button
          type="button"
          class="flex h-6 items-center gap-1 rounded-md bg-destructive px-2 text-[11.5px] text-white hover:opacity-90"
          data-task-confirm-stop
          onclick={() => stop(true)}
        >
          <Square class="size-3" />{t('activity.row.stop')}
        </button>
      </div>
    </div>
  {/if}
  {#if outputOpen}
    <div class="pr-3 pb-2 pl-[52px]">
      <TaskOutput {session} {task} />
    </div>
  {/if}
</li>
