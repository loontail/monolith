<script lang="ts">
  // The status bar's running work (W3-11; W3-01b's app-wide count): every chat's background
  // tasks and pending jobs, shown only while there is some. The title bar's popover lists
  // them with Show in chat and Stop; this is the number only. It names no account (C5).
  import Layers from '@lucide/svelte/icons/layers';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import { countsText } from '../activity/kinds';

  const t = i18n.t;
  let total = $derived(sessions.activity.appWide.total);
</script>

{#if total.total > 0}
  <span
    class="flex h-[18px] items-center gap-1 px-1.5 whitespace-nowrap"
    data-status-running={total.total}
    title={t('attention.running.label', { counts: countsText(total.counts, t) })}
  >
    <Layers class="size-3 shrink-0" aria-hidden="true" />
    <span class="tabular-nums">{t('attention.running', { count: total.total })}</span>
  </span>
{/if}
