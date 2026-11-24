<script lang="ts">
  // The title bar popover's list (W3-01b, RunningPopover): per chat, most recently active
  // first, the chat's line (a click opens it on its Activity tab), each task of its CLI's live
  // set as a tree with "Show in chat" and Stop, then its pending jobs (display only; "Ask to
  // cancel" stays in the Activity tab). Stop is W3-01a's `stopFromRow`: a command stops on
  // the click; an agent's, workflow's or cloud session's asks on its row first (the Activity
  // tab's question, the same store state), and only "Stop" there writes `stop_task`. Every
  // control is the user's click; nothing names or offers an account (C5).
  import Locate from '@lucide/svelte/icons/locate';
  import Square from '@lucide/svelte/icons/square';
  import {
    liveRows,
    showsBackground,
    type Background,
    type LiveRow,
    type RunningEntry,
  } from '$lib/activity/aggregates';
  import { formatElapsed, stopConfirms, taskFacts } from '$lib/activity/model';
  import { scheduleWords } from '$lib/activity/schedule';
  import type { ScheduledJob } from '$lib/chat/events';
  import { formatClock } from '$lib/chat/format';
  import { rowState } from '$lib/chats';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { app, layout, sessions, ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import StateIcon from '../StateIcon.svelte';
  import { KIND_ICON, KIND_LABEL, SCHEDULE_ICON } from './kinds';

  let {
    entries,
    total,
    now,
    onclose,
    onask,
  }: {
    entries: readonly RunningEntry[];
    total: Background;
    /** The clock the elapsed times read (the popover ticks it while open). */
    now: number;
    /** A click went to a chat: the popover closes. */
    onclose?: () => void;
    /** A row asks before its Stop (the popover drops the question when it closes). */
    onask?: (session: LiveSession) => void;
  } = $props();
  const t = i18n.t;

  let summary = $derived(
    entries.length === 1
      ? t('activity.running.summary.one', { count: total.total })
      : t('activity.running.summary', { count: total.total, chats: entries.length }),
  );

  const CONFIRM: Partial<Record<string, MessageKey>> = {
    agent: 'activity.row.confirm.agent',
    workflow: 'activity.row.confirm.workflow',
    remote: 'activity.row.confirm.remote',
  };

  function rowName(session: LiveSession, row: LiveRow): { kind: string; type: string | null; title: string } {
    const task = row.node.task;
    const call = task.toolUseId ? session.timeline.get(task.toolUseId) : undefined;
    const type =
      task.kind === 'workflow'
        ? task.workflowName
        : (task.subagentType ?? (call?.kind === 'subagent' ? call.agentType : null));
    const title = task.title || (call?.kind === 'subagent' ? call.description : '') || t('activity.untitled');
    return { kind: t(KIND_LABEL[task.kind]), type, title };
  }

  function jobName(job: ScheduledJob): string {
    return scheduleWords(job) ?? t(job.source === 'cron' ? 'activity.kind.cron' : 'activity.kind.wakeup');
  }

  function jobNext(job: ScheduledJob): string | null {
    if (job.nextFireAt === null) return null;
    return t(job.recurring ? 'activity.job.next' : 'activity.job.at', { time: formatClock(job.nextFireAt) });
  }

  /** The chat on its Activity tab: the click on a chat's line (a view change). */
  function showChat(chat: SessionListItem): void {
    layout.use(chat.session.projectId);
    ui.openChat(chat.session.id, chat.session.projectId);
    ui.panelTab = 'activity';
    ui.panelOpen = true;
    if (layout.panel.chatFolded) layout.patchPanel({ chatFolded: false });
    onclose?.();
  }

  /** "Show in chat" on a task: the chat opens and scrolls to the task's call (a view change). */
  function showTask(chat: SessionListItem, session: LiveSession, key: string): void {
    ui.openChat(chat.session.id, chat.session.projectId);
    sessions.activity.reveal(session, key);
    onclose?.();
  }

  /** Stop on a row, or "Stop" in its question (`confirmed`): W3-01a's row Stop, on the click. */
  function stop(session: LiveSession, row: LiveRow, confirmed: boolean): void {
    const task = row.node.task;
    if (!row.known || !session.running || session.parts.activity.stopping.includes(task.taskId)) return;
    if (stopConfirms(task.kind) && !confirmed) onask?.(session);
    void sessions.activity.stopFromRow(session, task.taskId, confirmed);
  }
</script>

<div class="flex items-baseline justify-between gap-2 px-3.5 pt-3 pb-1.5">
  <h2 class="text-[13px] font-semibold text-foreground">{t('activity.running.title')}</h2>
  <span class="text-[12px] text-muted-foreground tabular-nums" data-running-summary>{summary}</span>
</div>
<div class="max-h-96 overflow-y-auto px-1 pb-1">
  {#each entries as entry (entry.chat.session.id)}
    {@const session = entry.session}
    {@const activity = session.parts.activity}
    {@const title = entry.chat.session.title || t('activity.untitled')}
    {@const chatState = rowState(entry.chat, ui.unseen.has(entry.chat.session.id))}
    <section
      class="py-1"
      data-running-chat={entry.chat.session.id}
      data-running-total={entry.background.total}
    >
      <button
        type="button"
        class="flex w-full min-w-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-hover"
        aria-label={t('activity.running.openChat', { title })}
        title={t('activity.running.openChat', { title })}
        data-running-open
        onclick={() => showChat(entry.chat)}
      >
        <StateIcon state={chatState} background={showsBackground(chatState, entry.background)} />
        <span class="min-w-0 flex-1 truncate text-[12.5px] text-foreground">{title}</span>
        <span class="max-w-[40%] shrink-0 truncate text-[11.5px] text-faint">
          {app.project(entry.chat.session.projectId)?.name ?? ''}
        </span>
      </button>
      <ul class="flex flex-col">
        {#each liveRows(activity.liveTasks, activity.tasks) as row (row.node.task.taskId)}
          {@const task = row.node.task}
          {@const name = rowName(session, row)}
          {@const Icon = KIND_ICON[task.kind]}
          {@const full = [name.kind, name.type, name.title].filter(Boolean).join(' · ')}
          {@const stopping = activity.stopping.includes(task.taskId)}
          {@const canStop = row.known && session.running}
          {@const confirming = canStop && activity.rowConfirm === task.taskId}
          <li data-running-task={task.taskId} data-kind={task.kind} data-level={row.node.level}>
            <div
              class="flex h-7 min-w-0 items-center gap-1.5 pr-1 text-[12px]"
              style:padding-left="{30 + row.node.level * 12}px"
            >
              <Icon class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span
                class="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden whitespace-nowrap"
                title={full}
              >
                <span class="shrink-0 text-body">{name.kind}</span>
                {#if name.type}<span class="shrink-0 text-muted-foreground">{name.type}</span>{/if}
                <span
                  class={cn(
                    'min-w-0 truncate text-muted-foreground',
                    task.kind === 'shell' && 'font-mono text-[11.5px]',
                  )}
                >
                  {name.title}
                </span>
              </span>
              {#if stopping}
                <span class="shrink-0 text-[11px] text-muted-foreground" data-running-stopping>
                  {t('activity.row.stopping')}
                </span>
              {:else if row.known}
                {@const elapsed = taskFacts(task, now).elapsedMs}
                {#if elapsed >= 1000}
                  <span class="shrink-0 text-[11px] text-faint tabular-nums">{formatElapsed(elapsed)}</span>
                {/if}
              {/if}
              {#if row.known && task.toolUseId}
                {@const key = task.toolUseId}
                <button
                  type="button"
                  class="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-hover hover:text-foreground"
                  aria-label={t('activity.row.showInChat')}
                  title={t('activity.row.showInChat')}
                  data-running-show
                  onclick={() => showTask(entry.chat, session, key)}
                >
                  <Locate class="size-3.5" />
                </button>
              {/if}
              {#if canStop}
                <button
                  type="button"
                  class="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-hover hover:text-foreground disabled:opacity-40"
                  aria-label={t('activity.row.stop.hint', { name: full })}
                  title={stopping ? t('activity.row.stopping') : t('activity.row.stop.hint', { name: full })}
                  disabled={stopping}
                  data-running-stop
                  onclick={() => stop(session, row, false)}
                >
                  <Square class="size-3" />
                </button>
              {/if}
            </div>
            {#if confirming}
              <div
                class="mx-1 mb-1.5 ml-[30px] rounded-md border border-state-error/35 bg-card px-2.5 py-2"
                role="alertdialog"
                aria-label={t('activity.row.stop.hint', { name: full })}
                data-running-confirm
              >
                <p class="text-[12px] leading-4 text-body">
                  {t(CONFIRM[task.kind] ?? 'activity.row.confirm.agent')}
                </p>
                {#if row.node.descendants > 0}
                  <p class="mt-0.5 text-[11.5px] leading-4 text-muted-foreground">
                    {row.node.descendants === 1
                      ? t('activity.row.confirm.children.one')
                      : t('activity.row.confirm.children', { count: row.node.descendants })}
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
                    data-running-confirm-stop
                    onclick={() => stop(session, row, true)}
                  >
                    <Square class="size-3" />{t('activity.row.stop')}
                  </button>
                </div>
              </div>
            {/if}
          </li>
        {/each}
        {#each activity.schedule as job (job.id)}
          {@const next = jobNext(job)}
          <li
            class="flex h-7 min-w-0 items-center gap-1.5 pr-2 pl-[30px] text-[12px]"
            data-running-job={job.id}
          >
            <SCHEDULE_ICON class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0 truncate text-body">{jobName(job)}</span>
            {#if next}<span class="shrink-0 text-[11px] text-faint tabular-nums">{next}</span>{/if}
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</div>
