<script lang="ts">
  // A message another session or a channel put into the conversation: not the user's, and it says so.
  import type { InjectedItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';

  let { item }: { item: InjectedItem } = $props();
  const t = i18n.t;
  let from = $derived(t(item.origin === 'channel' ? 'user.fromChannel' : 'user.fromSession'));
</script>

<div
  class="border-l-2 border-line-strong pl-3"
  role="article"
  aria-label={from}
  tabindex="-1"
  data-message
  data-injected={item.origin}
>
  <p class="text-label text-muted">{from}</p>
  <p class="wrap-anywhere whitespace-pre-wrap select-text"><VisibleText text={item.text} /></p>
</div>
