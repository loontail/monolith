<script lang="ts">
  // A shell's or watcher's output in its Activity row (W3-01a, D1 (a)): the expander the user
  // opened. Its first read was the click; while it shows (the panel is open on Activity and
  // the window is visible) it refreshes every 2 s through `session_task_output` with
  // `visible: true` (ADR 0009's view-open grant; the runtime tails the output file without
  // a write, else asks the CLI at most every 2 s). Closed, hidden or in another tab, it reads
  // nothing. The text is untrusted: plain text only.
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import { untrack } from 'svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions, ui } from '$lib/stores';
  import type { BackgroundTask } from '$lib/stores/activity.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

  let { session, task }: { session: LiveSession; task: BackgroundTask } = $props();
  const t = i18n.t;

  /** The refresh interval while the expander shows (get_task_output's rate, ADR 0009). */
  const REFRESH_MS = 2_000;

  let out = $derived(session.parts.activity.outputs.get(task.taskId) ?? null);
  let shown = $derived(ui.panelOpen && ui.panelTab === 'activity' && ui.chatId === session.id);
  let running = $derived(task.status === 'running');

  // While it shows: a read when it shows again (another tab, chat or section before) or
  // once after its task ended, then every 2 s while the task runs. Closed, hidden or
  // in another tab, nothing.
  $effect(() => {
    if (!shown) return;
    const read = () => {
      if (document.visibilityState === 'visible') void sessions.activity.refreshOutput(session, task.taskId);
    };
    const last = untrack(() => out);
    if (last && !last.loading && !last.final && (!running || Date.now() - last.at >= REFRESH_MS)) read();
    if (!running) return;
    const timer = setInterval(read, REFRESH_MS);
    return () => clearInterval(timer);
  });

  const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10_240 ? 1 : 0)} KB`);
  let text = $derived(out?.view?.text ?? '');
  let copied = $state(false);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      // No clipboard access.
    }
  }
</script>

<div class="mt-1 rounded-md border border-border bg-code" data-task-output={task.taskId}>
  {#if out?.error}
    <p class="px-2.5 py-2 text-[11.5px] text-state-error" role="alert">
      {t('activity.row.output.failed', { message: out.error.message })}
    </p>
  {:else if !out?.view}
    <p class="px-2.5 py-2 text-[11.5px] text-faint">{t('activity.row.output.loading')}</p>
  {:else if text.trim() === ''}
    <p class="px-2.5 py-2 text-[11.5px] text-faint">{t('activity.row.output.empty')}</p>
  {:else}
    <div class="relative">
      <pre
        class="max-h-56 overflow-auto px-2.5 py-2 font-mono text-[11.5px] leading-[1.5] break-words whitespace-pre-wrap text-body select-text">{text}</pre>
      <button
        type="button"
        class="absolute top-1 right-1 grid size-6 place-items-center rounded-md bg-code text-muted-foreground hover:bg-hover hover:text-foreground"
        aria-label={t('panel.plan.copy')}
        title={t('panel.plan.copy')}
        onclick={() => void copy()}
      >
        {#if copied}<Check class="size-3.5" />{:else}<Copy class="size-3.5" />{/if}
      </button>
    </div>
    {#if out.view.truncated}
      <p class="border-t border-border px-2.5 py-1 text-[11px] text-faint">
        {t('activity.row.output.truncated', {
          size: kb(new TextEncoder().encode(text).length),
          total: kb(out.view.totalBytes),
        })}
      </p>
    {/if}
  {/if}
</div>
