<script lang="ts">
  // A read-only document of a chat, by its name (`doc:<chat>:<name>`): the plan. The chat's
  // events are read when the tab first shows, so a restored one finds its text.
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, sessions } from '$lib/stores';
  import PlanTab from '../../chat/panel/PlanTab.svelte';
  import type { TabViewProps } from '../registry';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  let chat = $derived(tab.chatId ? app.chat(tab.chatId) : undefined);
  let session = $derived(chat ? sessions.get(chat.session.id) : undefined);
  let name = $derived(tab.id.split(':').at(-1));

  $effect(() => {
    if (visible && chat) void sessions.open(chat.session.id);
  });
</script>

{#if chat && name === 'plan'}
  <section class="mx-auto flex h-full w-full max-w-[760px] flex-col" data-doc={name}>
    <PlanTab {session} cwd={null} />
  </section>
{:else}
  <p class="p-6 text-base text-muted" role="status">{t('shell.tab.docGone')}</p>
{/if}
