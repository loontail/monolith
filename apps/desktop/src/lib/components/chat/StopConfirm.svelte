<script lang="ts">
  // The confirm Esc and Stop open while background work runs (W2-10; orchestration P0 gap
  // 3): it lists what ends ("Stop also ends 2 background agents") and writes nothing until
  // the user picks Stop all (each listed task's Stop, then the Stop it stood for) or Cancel.
  // W3-01a: with `perTaskStopAffordance` the interrupt spares them, so Esc asks only a
  // process without it. The Activity tab's and the note's "Stop all" ask here too (`tasks`:
  // each listed task's Stop, nothing else), and the chat Stop also offers "End process".
  // `place` is where it renders: above the composer or in the Activity tab.
  import Activity from '@lucide/svelte/icons/activity';
  import AlarmClock from '@lucide/svelte/icons/alarm-clock';
  import Bot from '@lucide/svelte/icons/bot';
  import Cloud from '@lucide/svelte/icons/cloud';
  import Plug from '@lucide/svelte/icons/plug';
  import Square from '@lucide/svelte/icons/square';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import Workflow from '@lucide/svelte/icons/workflow';
  import { tick } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { formatClock } from '$lib/chat/format';
  import type { TaskKind } from '$lib/chat/events';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { StopAction } from '$lib/stores/activity.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

  let { session, place = 'chat' }: { session: LiveSession; place?: 'chat' | 'panel' } = $props();
  const t = i18n.t;

  /** Rows shown before "and N more". */
  const SHOWN = 5;

  let open = $derived(session.parts.activity.confirm);
  let confirm = $derived(open?.place === place ? open : null);
  let agents = $derived(confirm?.tasks.filter((x) => x.kind === 'agent').length ?? 0);
  let count = $derived(confirm?.tasks.length ?? 0);
  let title = $derived.by(() => {
    if (!confirm) return '';
    if (confirm.action === 'tasks')
      return count === 1
        ? t('activity.confirm.title.tasks.one')
        : t('activity.confirm.title.tasks', { count });
    // "background agents" when every task is one, else "background tasks".
    const total = count + confirm.jobs.length + (confirm.watchers > 0 ? 1 : 0);
    if (total === 0) return t('activity.confirm.title.end');
    if (agents > 0 && agents === total)
      return agents === 1
        ? t('activity.confirm.title.agents.one')
        : t('activity.confirm.title.agents', { count: agents });
    return total === 1 ? t('activity.confirm.title.one') : t('activity.confirm.title', { count: total });
  });
  const BODY: Record<StopAction, MessageKey> = {
    interrupt: 'activity.confirm.body.interrupt',
    stop: 'activity.confirm.body.stop',
    end: 'activity.confirm.body.end',
    tasks: 'activity.confirm.body.tasks',
  };
  const KIND: Record<TaskKind, MessageKey> = {
    agent: 'activity.kind.agent',
    shell: 'activity.kind.shell',
    workflow: 'activity.kind.workflow',
    monitor: 'activity.kind.monitor',
    mcp: 'activity.kind.mcp',
    remote: 'activity.kind.remote',
    other: 'activity.kind.other',
  };
  const ICON = {
    agent: Bot,
    shell: SquareTerminal,
    workflow: Workflow,
    monitor: Activity,
    mcp: Plug,
    remote: Cloud,
    other: Activity,
  } as const;

  type Row = { key: string; icon: typeof Bot; kind: string; title: string };
  let rows = $derived.by((): Row[] => {
    if (!confirm) return [];
    const out: Row[] = confirm.tasks.map((x) => ({
      key: `task:${x.taskId}`,
      icon: ICON[x.kind],
      kind: t(KIND[x.kind]),
      title: x.title || t('activity.untitled'),
    }));
    for (const job of confirm.jobs)
      out.push({
        key: `job:${job.id}`,
        icon: AlarmClock,
        kind: t(job.source === 'cron' ? 'activity.kind.cron' : 'activity.kind.wakeup'),
        title: job.humanSchedule ?? (job.nextFireAt ? formatClock(job.nextFireAt) : ''),
      });
    if (confirm.watchers > 0)
      out.push({
        key: 'watchers',
        icon: Activity,
        kind: t('activity.kind.monitor'),
        title: `× ${confirm.watchers}`,
      });
    return out;
  });

  let cancelButton: HTMLElement | null = $state(null);
  // The confirm takes the focus on its Cancel: Esc again cancels, Enter does not stop.
  $effect(() => {
    if (confirm && cancelButton) void tick().then(() => cancelButton?.focus());
  });

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    sessions.cancelStop(session.id);
  }
</script>

{#if confirm}
  <div
    class="mb-2 rounded-xl border border-state-error/35 bg-card px-4 py-3"
    role="alertdialog"
    aria-modal="false"
    aria-labelledby="stop-confirm-title-{place}"
    aria-describedby="stop-confirm-body-{place}"
    tabindex="-1"
    data-stop-confirm={confirm.action}
    {onkeydown}
  >
    <p id="stop-confirm-title-{place}" class="text-[13.5px] leading-5 font-medium text-foreground">{title}</p>
    <p id="stop-confirm-body-{place}" class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
      {t(BODY[confirm.action])}
    </p>
    <ul class="mt-2 flex flex-col gap-1">
      {#each rows.slice(0, SHOWN) as row (row.key)}
        <li class="flex h-6 min-w-0 items-center gap-2 text-[12.5px]">
          <row.icon class="size-3.5 shrink-0 text-muted-foreground" />
          <span class="shrink-0 text-body">{row.kind}</span>
          <span class="shrink-0 text-faint" aria-hidden="true">·</span>
          <span class="min-w-0 truncate text-muted-foreground">{row.title}</span>
        </li>
      {/each}
      {#if rows.length > SHOWN}
        <li class="text-[12px] text-faint">+{rows.length - SHOWN}</li>
      {/if}
    </ul>
    {#if confirm.action === 'stop' || confirm.action === 'end'}
      <p class="mt-2 text-[12px] text-faint">{t('activity.confirm.approvals')}</p>
    {/if}
    <div class="mt-3 flex justify-end gap-2">
      <Button
        size="sm"
        variant="ghost"
        bind:ref={cancelButton}
        disabled={confirm.busy}
        onclick={() => sessions.cancelStop(session.id)}
      >
        {t('activity.confirm.cancel')}
      </Button>
      {#if confirm.action === 'stop'}
        <!-- The process at once instead of after its input closed (STATUS follow-up). -->
        <Button
          size="sm"
          variant="outline"
          disabled={confirm.busy}
          title={t('activity.confirm.endNow.hint')}
          data-end-now
          onclick={() => void sessions.confirmStop(session.id, true)}
        >
          {t('activity.confirm.endNow')}
        </Button>
      {/if}
      <Button
        size="sm"
        variant="destructive"
        disabled={confirm.busy}
        onclick={() => void sessions.confirmStop(session.id)}
      >
        <Square />{t('activity.confirm.stopAll')}
      </Button>
    </div>
  </div>
{/if}
