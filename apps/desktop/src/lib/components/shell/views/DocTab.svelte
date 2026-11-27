<script lang="ts">
  // A read-only document of a chat, by its name (`doc:<chat>:<name>`): its plan
  // (docs/design/redesign/chat.md 2.18). A name this build does not know says it is gone.
  import { EmptyState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';
  import PlanDocument from '../../chat/plan/PlanDocument.svelte';
  import HeaderBar from '../HeaderBar.svelte';
  import { chatTitle, tabTitle, type TabViewProps } from '../registry';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  let chat = $derived(tab.chatId ? app.chat(tab.chatId) : undefined);
  let name = $derived(tab.id.split(':').at(-1));
</script>

{#if chat && name === 'plan'}
  <PlanDocument {tab} {visible} />
{:else}
  <div class="flex h-full min-h-0 flex-col">
    <HeaderBar>
      <span class="min-w-0 truncate font-semibold">{tabTitle(tab)}</span>
      <span class="min-w-0 shrink-[999] truncate text-muted">{chatTitle(chat)}</span>
    </HeaderBar>
    <EmptyState scale="page" text={t('shell.tab.docGone')} />
  </div>
{/if}
