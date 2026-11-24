<script lang="ts">
  // After an interrupt that spared the background tasks (`perTaskStopAffordance`, L4,
  // W3-01a): "2 background agents keep running" with Show (the Activity tab), Stop all (its
  // confirm lists them; nothing is written until its own Stop all) and Dismiss. It goes once
  // they ended, the user sent again or dismissed it. It replaces W2-10's Esc confirm.
  import Layers from '@lucide/svelte/icons/layers';
  import Square from '@lucide/svelte/icons/square';
  import X from '@lucide/svelte/icons/x';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions, ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;

  let activity = $derived(session.parts.activity);
  let tasks = $derived(activity.backgroundRunning);
  let shown = $derived(activity.kept !== null && tasks.length > 0 && activity.confirm === null);
  let title = $derived.by(() => {
    const n = tasks.length;
    if (tasks.every((x) => x.kind === 'agent'))
      return n === 1 ? t('activity.kept.agents.one') : t('activity.kept.agents', { count: n });
    return n === 1 ? t('activity.kept.one') : t('activity.kept', { count: n });
  });

  function show(): void {
    ui.panelTab = 'activity';
    ui.panelOpen = true;
  }
</script>

{#if shown}
  <div
    class="mb-2 flex min-h-9 items-center gap-2 rounded-xl border border-border bg-card px-3 py-1.5 text-[12.5px]"
    role="status"
    data-kept-note
  >
    <Layers class="size-3.5 shrink-0 text-muted-foreground" />
    <span class="min-w-0 flex-1 text-body">{title}</span>
    <button
      type="button"
      class="h-6 shrink-0 rounded-md px-2 text-[12px] text-muted-foreground hover:bg-hover hover:text-foreground"
      onclick={show}
    >
      {t('activity.kept.show')}
    </button>
    <button
      type="button"
      class="flex h-6 shrink-0 items-center gap-1 rounded-md border border-border-strong px-2 text-[12px] text-muted-foreground hover:bg-hover hover:text-foreground"
      data-kept-stop-all
      onclick={() => sessions.stopAll(session.id, 'chat')}
    >
      <Square class="size-3" />{t('activity.kept.stopAll')}
    </button>
    <button
      type="button"
      class="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
      aria-label={t('activity.kept.dismiss')}
      title={t('activity.kept.dismiss')}
      onclick={() => sessions.activity.dismissKept(session)}
    >
      <X class="size-3.5" />
    </button>
  </div>
{/if}
