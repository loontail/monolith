<script lang="ts">
  // A bypass chat in the sidebar (W3-03; chat row slot `trailing`): the compact Bypass mark,
  // so the row never looks like an ordinary chat. Reads only.
  import { isBypassChat } from '$lib/bypass/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import { liveBypass } from '$lib/stores/bypass.svelte';
  import type { ChatRowProps } from '../sidebar/slots';
  import BypassBadge from './BypassBadge.svelte';

  let { item }: ChatRowProps = $props();
  const t = i18n.t;
  let on = $derived(isBypassChat(item, liveBypass(sessions.get(item.session.id))));
</script>

{#if on}<BypassBadge compact label={t('bypass.badge.chat', { title: item.session.title })} />{/if}
