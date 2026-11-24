<script lang="ts">
  // The title bar's background work, app-wide (W3-01b; ux-patterns §2 item 7, ui-v2 §2.7;
  // title-bar badge slot): a glyph and the number of every chat's background tasks and
  // pending jobs, shown only while there is some. Its popover (RunningList) lists them per
  // chat with "Show in chat" and Stop, the same confirms as the Activity tab's. The numbers
  // are the chats' own (lib/activity/aggregates.ts), so they match their rows, their tabs and
  // their Activity tabs. Nothing here names or offers an account (C5).
  import Layers from '@lucide/svelte/icons/layers';
  import { runningEntries } from '$lib/activity/aggregates';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { countsText } from './kinds';
  import RunningList from './RunningList.svelte';

  const t = i18n.t;
  let open = $state(false);

  let work = $derived(sessions.activity.appWide);
  let total = $derived(work.total);
  let entries = $derived(
    runningEntries(
      work,
      (id) => app.chat(id),
      (id) => sessions.get(id),
    ),
  );
  let label = $derived(t('activity.running.trigger', { counts: countsText(total.counts, t) }));

  // Elapsed times tick while the popover is open (display only).
  let now = $state(Date.now());
  $effect(() => {
    if (!open) return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });

  // The last work ended while it was open: it closes, so new work never opens it by itself.
  $effect(() => {
    if (total.total === 0 && open) open = false;
  });

  /** The chats whose row question this popover opened: the questions go when it closes. */
  let asked = $state.raw<readonly LiveSession[]>([]);
  $effect(() => {
    if (open || asked.length === 0) return;
    for (const session of asked)
      if (session.parts.activity.rowConfirm !== null) sessions.activity.cancelRowStop(session);
    asked = [];
  });
</script>

{#if total.total > 0}
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        <button
          type="button"
          {...props}
          aria-label={label}
          title={label}
          class="mr-0.5 flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground tabular-nums transition-colors duration-150 hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground"
          data-running-trigger={total.total}
        >
          <Layers class="size-3.5 shrink-0" />
          <span aria-hidden="true">{total.total}</span>
        </button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content align="end" class="w-80" data-running-popover>
      <RunningList
        {entries}
        {total}
        {now}
        onclose={() => (open = false)}
        onask={(session) => {
          if (!asked.includes(session)) asked = [...asked, session];
        }}
      />
    </Popover.Content>
  </Popover.Root>
{/if}
