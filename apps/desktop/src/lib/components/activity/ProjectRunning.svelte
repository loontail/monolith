<script lang="ts">
  // A collapsed project's sum of its chats' background work (W3-01b; the project counts
  // slot): the chat rows' numbers added up, beside W2-07b's state counts. Names no account
  // and offers nothing (C5).
  import Layers from '@lucide/svelte/icons/layers';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectCountProps } from '../sidebar/slots';

  let { count }: ProjectCountProps = $props();
  const t = i18n.t;
  let label = $derived(t('activity.running.project', { count }));
</script>

<span class="flex items-center gap-1 text-muted-foreground" title={label} data-project-running={count}>
  <span class="flex items-center gap-0.5" aria-hidden="true">
    <Layers class="size-3" />{count}
  </span>
  <span class="sr-only">{label}</span>
</span>
