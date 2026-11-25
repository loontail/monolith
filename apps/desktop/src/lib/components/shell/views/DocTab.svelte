<script lang="ts">
  // A read-only document of a chat, by its name (`doc:<chat>:<name>`): the plan. The chat's
  // events are read when the tab first shows, so a restored one finds its text.
  import { EmptyState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { plainTitle } from '$lib/layout/title';
  import { app, sessions } from '$lib/stores';
  import PlanTab from '../../chat/panel/PlanTab.svelte';
  import HeaderBar from '../HeaderBar.svelte';
  import { chatTitle, tabTitle, type TabViewProps } from '../registry';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  let chat = $derived(tab.chatId ? app.chat(tab.chatId) : undefined);
  let session = $derived(chat ? sessions.get(chat.session.id) : undefined);
  let name = $derived(tab.id.split(':').at(-1));

  $effect(() => {
    if (visible && chat) void sessions.open(chat.session.id);
  });
</script>

<div class="flex h-full min-h-0 flex-col">
  <HeaderBar>
    <span class="min-w-0 truncate font-semibold">{tabTitle(tab)}</span>
    <span class="min-w-0 shrink-[999] truncate text-muted">{plainTitle(chatTitle(chat))}</span>
  </HeaderBar>
  {#if chat && name === 'plan'}
    <section class="mx-auto flex min-h-0 w-full max-w-[760px] flex-1 flex-col" data-doc={name}>
      <PlanTab {session} cwd={null} />
    </section>
  {:else}
    <EmptyState scale="page" text={t('shell.tab.docGone')} />
  {/if}
</div>
