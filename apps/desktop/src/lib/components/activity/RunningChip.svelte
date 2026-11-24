<script lang="ts">
  // A chat's background work as one small glyph and a number (W3-01b): on its sidebar row
  // (chat row slot `trailing`) and on its chat tab in the title bar (header badge slot; the
  // old header's "N running" chip). The number is the activity line's and the Activity tab's
  // count: the CLI's live set plus the pending jobs (brief §8.5). Layers while something
  // runs, an alarm clock when only jobs wait. Its words ("In the background: 2 agents ·
  // 1 command") are the tooltip and the label. Reads only; nothing here acts or names an
  // account (C5).
  import AlarmClock from '@lucide/svelte/icons/alarm-clock';
  import Layers from '@lucide/svelte/icons/layers';
  import type { Background } from '$lib/activity/aggregates';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { sessions } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { countsText } from './kinds';

  let {
    item,
    chat,
    background: given,
    class: className,
  }: {
    /** The sidebar row's chat (ChatRowProps). */
    item?: SessionListItem;
    /** The chat tab's chat (HeaderProps). */
    chat?: SessionListItem;
    /** The work to show, when the caller has it already (else the chat's, from the store). */
    background?: Background;
    class?: string;
  } = $props();
  const t = i18n.t;

  let id = $derived((item ?? chat)?.session.id ?? null);
  let work = $derived(given ?? (id ? sessions.activity.backgroundOf(id) : null));
  let label = $derived(work ? t('activity.running.label', { counts: countsText(work.counts, t) }) : '');
</script>

{#if work && work.total > 0}
  <span
    class={cn(
      'inline-flex h-4 shrink-0 items-center gap-0.5 text-[11px] leading-none text-muted-foreground tabular-nums',
      className,
    )}
    role="img"
    aria-label={label}
    title={label}
    data-running-chip={work.total}
    data-running={work.running}
    data-scheduled={work.scheduled}
  >
    {#if work.running > 0}
      <Layers class="size-3" aria-hidden="true" />
    {:else}
      <AlarmClock class="size-3" aria-hidden="true" />
    {/if}
    <span aria-hidden="true">{work.total}</span>
  </span>
{/if}
