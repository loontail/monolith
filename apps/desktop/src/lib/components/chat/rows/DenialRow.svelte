<script lang="ts">
  // A call Claude Code denied without asking (`system/permission_denied`) when the
  // conversation shows no row of the call: "Denied by auto mode: Bash · <reason>". A denied
  // call that has its row says the same on that row (ToolRow). Nothing here acts.
  import ShieldX from '@lucide/svelte/icons/shield-x';
  import type { DenialItem } from '$lib/chat/timeline.svelte';
  import { denialLabel } from '$lib/chat/tools';
  import { i18n } from '$lib/i18n/index.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';

  let { item }: { item: DenialItem } = $props();
  const t = i18n.t;
  let reason = $derived(item.denial.reason || item.denial.message);
</script>

<p
  class="flex h-8 min-w-0 items-center gap-2.5 text-[13px]"
  role="note"
  title={item.denial.message || t('tool.denied.title')}
  data-denial={item.denial.by}
>
  <ShieldX class="size-[15px] shrink-0 text-muted-foreground" aria-hidden="true" />
  <span class="flex min-w-0 items-baseline gap-1.5 overflow-hidden whitespace-nowrap">
    <span class="shrink-0 text-muted-foreground">{t(denialLabel(item.denial))}</span>
    <code class="shrink-0 font-mono text-[12.5px] text-body">{item.toolName}</code>
    {#if reason}
      <span class="min-w-0 truncate text-faint" data-denial-reason>· <VisibleText text={reason} /></span>
    {/if}
  </span>
</p>
